# SavePoint — Rules Sheet (Engine & Assessment Design Decisions)

Last updated: 1 Dec 2026

This document defines the non-negotiable behavioral and data-integrity rules enforced by the SavePoint StateSync Engine across `shared/`, `server/`, and `client/`.

## 1. Time Authority
- **Server owns time.** Client clocks are never used for deadline, cutoff, or validity decisions.
- At attempt start:
  `deadline_at = min(started_at + test.duration_sec, test.window_end)`
- Clients compute a measured `clockOffsetMs = serverNow - (t0 + rtt / 2)` via `GET /api/time` for display countdowns only.

## 2. Active Device & Session Epochs
- **One active device per attempt.**
- Starting an attempt initializes `session_epoch = 1` and binds `active_device_id`.
- Resuming an in-progress attempt on a different device requires explicit **takeover confirmation**.
- Confirming takeover increments `session_epoch` atomically on the server, updates `active_device_id`, logs a `TAKEOVER` event in `attempt_events`, and notifies the previous device (`attempt:superseded`) over Socket.IO.
- **Two tabs on the same device:** Detected locally via `BroadcastChannel`; the duplicate tab is blocked with *"Already open in another tab"*.

## 3. Offline Budget & Grace Period
- **Default offline budget:** `600` seconds (10 minutes), configurable per test (`tests.offline_budget_sec`).
- **Default grace period:** `30` seconds after `deadline_at` (`tests.grace_sec`) for in-flight network delivery.
- Offline edits are written immediately to IndexedDB (~300 ms debounce), queued in the persistent outbox, and tagged with `offlineMs`.
- **Late / over-budget operations:** Never silently dropped. They are stored in `entity_fields` / `ops_log`, **flagged** (`LATE_ANSWER_FLAGGED`), excluded from the default automated score, and surfaced clearly to the recruiter in the attempt timeline and table.

## 4. Test Lifecycle & Submission
- **Recruiter extends test:** Active attempts receive the updated `deadline_at` over Socket.IO (`test:extended`) and upon resume revalidation; an `EXTENDED` event is recorded.
- **Recruiter ends test:** Active attempts freeze (`ENDED_BY_RECRUITER`); answers saved prior to cutoff are preserved and scored; candidates see a plain-language explanation on resume/live socket.
- **After submission:** Attempt status becomes `SUBMITTED` and is frozen. Any subsequent operations are rejected (`REJECTED` in `ops_log`) and logged.
- **Answer key protection:** `questions.correct_option` never leaves the server. Scoring runs strictly server-side.

## 5. Per-Field Conflict Policies (Shared Registry)
| Policy | Applies To | Resolution Behavior |
|---|---|---|
| `user-resolves` | Candidate details (`name`, `college`, `branch`), Recruiter test-builder drafts | Three-way merge UI (`Original`, `This device`, `Other device`). Candidate/recruiter explicitly chooses per field. |
| `active-device-wins` | Attempt answers (`attempt_answer.*`) and flags (`attempt_flag.*`) | Value from the current `session_epoch` wins. Stale-epoch value is preserved in `ops_log` + `conflicts` and explained in plain language. |
| `server-authoritative` | `deadline_at`, `attempt.status`, `attempt.score`, `test.status`, `test.window_end` | Server value always wins. |

## 6. Resume Revalidation Outcomes
When resuming from a local or cross-device snapshot, the client restores UI context (`route`, `step`, `scroll`, `focus`, `drafts`) and immediately revalidates with `POST /api/attempts/:id/revalidate`:
- `ok`
- `deadline_changed`
- `attempt_closed`
- `superseded`
- `test_unavailable`
