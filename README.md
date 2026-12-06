# SavePoint

**One deterministic StateSync engine powering three cross-device offline workflows.**  
SNH'26 · SpectoV National Hackathon · Web Development Track · Challenge `SNH-WD-01 (StateSync Web)` · Project ID `SNH-7P6PKZ8J`

SavePoint solves dropped connections, device switches, and browser crashes across stateful web workflows by pairing per-field versioned PostgreSQL/IndexedDB sync with per-device session snapshots. It powers **one StateSync engine across three host workflows**: **(1)** timed candidate assessments (`/attempt/:id`), **(2)** candidate intake/pre-test forms (`/pretest/:testId`), and **(3)** the 4-step recruiter test builder (`/recruiter/builder`).

- **Source Repository:** `https://github.com/24f1002594/savepoint`
- **Live Demo URL (session tunnel):** `https://already-perception-parish-mineral.trycloudflare.com` (Render blueprint in [render.yaml](render.yaml) · local `http://localhost:4000`; note: if hosted on a free tier, first cold load may take 30 to 60 seconds)
- **Built-In Two-Device Judge Simulator:** `/demo` (or tap **"Open two-device demo"** on `/signin`)

### Judge Quick Path (2 Minutes)
1. Open `/signin` and click **"Open two-device demo"** (`/demo`) — or open two browser windows side by side.
2. On **Device A (Laptop)**, click **"Try as candidate"** (`candidate@savepoint.dev`), start *"Frontend Systems & State Architecture"*, jump to Question 7, and click **Drop Offline**.
3. While offline, flag questions and type a partial response — tap **Inspector** (`Ctrl + .`) anytime to inspect live outbox ops and offline allowance.
4. On **Device B (Tablet)**, sign in via **"Try as candidate"**, click **Resume here** on the hero Resume Card (`Restored:` state types + active epoch/role permissions), and confirm takeover (`epoch 2`).
5. Reconnect **Device A** to observe stale-epoch reconciliation summary (`reconcile-summary-banner`) + switch to **"Try as recruiter"** (`/recruiter/tests`) to view the **Audit Event Timeline** (`STARTED`, `OFFLINE_END`, `TAKEOVER`).

---

## Key Capabilities

- **Whole-State Reconstruction:** Separates per-field versioned entity state (`entity_fields`) from per-(device, workflow, entity) UI context (`session_snapshots`: route, question index, paged/list view style, throttled scroll position, focus/cursor, navigator state, drafts) with `keepalive` capture on tab switch/close.
- **Offline-First Outbox, Crash Recovery & Offline Submit Queueing:** Edits persist immediately to IndexedDB (`idb`) and queue in a persistent outbox (`opId`, `baseVersion`, `deviceId`, `epoch`, `offlineMs`). A `vite-plugin-pwa` service worker precaches the app shell and caches `/api/media` WebP diagrams (`CacheFirst`), offline test submissions queue reliably for auto-finalization on reconnect, and recruiter assessments/attempts remain readable offline.
- **Multiple Attempts & Comprehensive 4-Type Assessments:** Assessments configure per-test `maxAttempts` (`1–10`, schema default `1`, `3` on seeded demo tests) and isolate per-attempt state, attempt badges, and preserved history; expected answers & explanations remain withheld from candidates while the test is `PUBLISHED` and unlock only when `ENDED`. Supports Single Choice, Multi Choice (checkboxes), Integer, and Word-Limited Short Text questions alongside 3-tier WebP (`480w`/`960w`/`1440w`) technical diagrams.
- **Server-Owned Time & Offline Budget:** Attempt deadlines are computed server-side (`min(started_at + duration, window_end)`). Clients measure clock offset via `/api/time` for display only. Batch reconnects charge `max(serverMeasuredOfflineMs, sumClientOfflineMs)` once per `(attemptId, deviceId)` batch and track cumulative running outage per op (`offlineTotalAtOpMs`) so within-budget answers and subsequent online edits (`offlineMs === 0`) stay unflagged while offline post-budget answers are flagged (`LATE_ANSWER_FLAGGED`, `offline_budget_exceeded`).
- **Resilient Chunked Outbox & Savepoint Isolation:** Outbox flushes chunk at 25 ops/request until drained (isolating only permanent `4xx` poison payloads after 3 strikes while retaining ops on transient `5xx`/`408`/`429`/network errors with friendly non-technical status messages), prevent deleting in-flight ops during coalescing, surface server `REJECTED` reasons visibly (`rejectedOps` + navigator/banner error), and isolate each op server-side via Postgres `SAVEPOINT` inside a single 30 s advisory-locked transaction (rolling back only deterministic data errors and retrying transient DB errors cleanly).
- **Cross-Device Resume & Takeover Epochs:** One active device owns an attempt at a time. Resuming elsewhere prompts takeover confirmation, increments `session_epoch`, locks the previous device via Socket.IO (`attempt:superseded`) with a takeover safety cooldown, and prevents duplicate tabs on the same device via `BroadcastChannel`. Candidate home filters and granular builder questions (`question.<uid>`) sync cleanly across devices.
- **Hardened Security Posture:** HTTP-only revocable & rotating refresh tokens (`RefreshSession` with 4 s `ROTATED` grace), signed `savepoint_media` authorization cookies (`401`/`403`), non-wildcard dynamic CSP `connectSrc`, production CORS restriction (`NODE_ENV=production`), `/api/ready` live DB probe, and `ENABLE_DEMO_AUTH` toggle.
- **Per-Field Conflict Policy Registry (`shared/`):**
  - `user-resolves` (candidate details, recruiter test-builder drafts) → 3-way merge screen (`Original · This device · Other device`, including granular `question.<uid>` sub-merge).
  - `active-device-wins` (attempt answers & flags) → current `session_epoch` takes precedence; stale offline edits record in `conflicts` + `ops_log` and display a post-reconnect reconciliation summary banner.
  - `server-authoritative` (`deadline_at`, `status`, `score`) → server always wins.
- **Recruiter Suite & Audit Timeline:** Lazy-loaded Linear-inspired dashboard with a resumable 4-step test builder, live **Extend** and **End Test** controls, attempts table, and a vertical **Audit Event Timeline** (`STARTED`, `OFFLINE_END`, `TAKEOVER`, `LATE_ANSWER_FLAGGED`, `EXTENDED`, `ENDED`, `SUBMITTED`).
- **Live State Inspector (`Ctrl + .` or Header Button) & Judge Simulator (`/demo`):** Enabled by default (`VITE_ENABLE_INSPECTOR=false` disables) with mobile/tablet tap buttons and a side-by-side **Two-Device Split-Screen Simulator** (`/demo`) driven by live iframe telemetry.

---

## Challenge State Types Mapping (`SNH-WD-01`)

| State Type (Brief Requirement) | Concrete SavePoint Mechanism |
|---|---|
| **UI position** | Question index / builder step, `viewStyle` (`paged`/`list`), `scrollY`, focused input & cursor selection (`session_snapshots.uiState`) |
| **Unsaved work** | Offline `SHORT_TEXT`, `INTEGER`, choice, and `question.<uid>` builder drafts persisted immediately to IndexedDB + outbox |
| **Workflow stage** | `pre_test` -> `IN_PROGRESS` (`question`/`review`) -> `SUBMITTED`/`EXPIRED`, plus builder steps `1–4` |
| **Selected components** | Navigator sheet open state, active tab, flagged questions, active home filter preference |
| **Temporary calculations** | Live word count (`minWords`/`maxWords`), client clock offset (`clockOffsetMs`), running `offlineUsedMs` allowance |
| **Navigation state** | Active route, step index, hero **Resume Card** with explicit restored-state checklist & cross-device CTA |
| **Permissions** | Role (`CANDIDATE`/`RECRUITER`) + exclusive attempt epoch lock (`activeDeviceId`, `sessionEpoch`, `BroadcastChannel` guard) |
| **Partially completed actions** | Chunked offline outbox queue (25/batch), `pendingAttemptSubmits` offline submit queue, unresolved 3-way merge conflicts |

---

## 2-Minute Local Setup

### Prerequisites
- Node.js 20+ and npm 10+
- PostgreSQL (local or Neon connection string)

### Steps
```bash
# 1. Install all workspace dependencies
npm install

# 2. Configure environment variables
cp .env.example .env
# Edit DATABASE_URL in .env if using Neon or a custom PostgreSQL instance

# 3. Push schema & seed demo data (3 assessments: 16 + 15 + 15 questions with WebP diagrams + demo accounts)
npm run db:migrate --workspace=server -- --name init || npx prisma db push --schema=server/prisma/schema.prisma
npm run db:seed

# 4. Run in development (shared watch + Express/Socket.IO server + Vite client)
npm run dev
```
- Client dev server: `http://localhost:5173`
- API + Socket.IO server: `http://localhost:4000`

### Production Single-Service Build & Render Blueprint
```bash
npm run build
npm run start
```
Serves the built PWA frontend, REST API, and Socket.IO from a single Node process on `PORT` (default `4000`), with `render.yaml` ready for persistent single-service deployment on Render + PostgreSQL (`RENDER_EXTERNAL_URL` allowed automatically).

---

## Demo Accounts

One-click **"Try as candidate"** and **"Try as recruiter"** buttons are also available directly on `/signin`:

| Role | Email | Password |
|---|---|---|
| Candidate | `candidate@savepoint.dev` | `savepoint123` |
| Recruiter | `recruiter@savepoint.dev` | `savepoint123` |

---

## Repository Structure

```text
savepoint/
  shared/   Per-field policy registry, types, Zod schemas, 3-way merge & deadline logic
  server/   Express + Socket.IO + Prisma/PostgreSQL API, server-only scoring, seed script
  client/   React + TypeScript + Vite + Zustand + Tailwind + Radix UI + IndexedDB/PWA
  e2e/      Playwright two-device, offline crash recovery, and QA verification suite
  docs/     Master plan, engine rules sheet (rules.md), architecture diagram (architecture.md)
```

See [docs/architecture.md](docs/architecture.md), [docs/rules.md](docs/rules.md), [docs/statesync-contract.md](docs/statesync-contract.md), and [docs/loadtest.md](docs/loadtest.md) for detailed design, contract, and concurrency benchmark specifications.

---

## Verification & Measured Benchmarks

### Automated Test Commands
```bash
npm test           # Vitest unit tests (shared policy/merge + server engine invariants)
npm run test:e2e   # Playwright two-device E2E + 3-way merge + 5x crash benchmark + QA
```

### Measured Performance (Observed in Playwright Two-Device E2E & 5x Crash Suite)
| Metric | Measured Result |
|---|---|
| Repeated offline crash recovery rate (5 forced tab-close runs) | `5 / 5 (100%)` |
| In-app snapshot restore (`lastRestoreMs`, Inspector) | `3 ms – 11 ms` |
| Cold offline reload restore (5 runs: `85, 83, 91, 85, 88 ms`; live tunnel: `107 ms`) | `85 ms` median local / `107 ms` live tunnel |
| Delta operation sync latency (`POST /api/ops/batch`, Inspector) | `8 ms` (Device B) / `17 ms` (Device A reconcile) |
| Offline-to-online outbox reconciliation + revalidation (live tunnel E2E) | `17 ms` flush / `51 ms` full reconnect revalidate |
| Session snapshot payload size | `0.64 KB` |
| Automated unit & E2E verification (`vitest` + `playwright`) | `11/11` shared (incl. 300-sequence property test) + `7/7` server + `6/6` client (`24/24`); `9/9` E2E specs (`36.1s`) |
| 100-candidate concurrency load test (`scripts/loadtest.mjs`, local PG) | `3,000` 25-op batches (`75,000` ops) in `61.94s` · `48.4 req/s` (`1,210.8 ops/s`) · `p95 = 59.8 ms` · `0.00%` error |
| Responsive & Design QA (`/signin`..`/recruiter`, `360px`/`768px`/`1280px`, Light/Dark) | `0px` horizontal overflow, `0` console errors, full keyboard navigation |
| Lighthouse audit (`/signin`, production build) | `100` Performance · `100` Accessibility · `100` Best Practices · `100` SEO ([screenshot](docs/screenshots/lighthouse.png)) |

### Production Hardening Status
- **Per-user sync rate limiting & poison-pill isolation:** Done (`apiWriteRateLimiter` keyed per `userId`, Postgres `SAVEPOINT` single-op rejection, client 6-strike IDB quarantine).
- **Readiness probe & Render deployment blueprint:** Done (`/api/ready` checks PostgreSQL connectivity; `render.yaml` healthcheck configured).
- **Database connection pooling (`PgBouncer` / Neon pooler):** Planned (configured via pooled `DATABASE_URL` in production).
- **Multi-node WebSockets (`@socket.io/redis-adapter`) & shared Redis rate-limit store:** Planned for horizontal multi-instance scaling.
- **Automated Postgres backups, structured JSON logging & Sentry error tracking:** Planned for production ops rollout.

### UI & Design System Showcase
Visit `/docs/design` in the running app to inspect live tokens, typography, all 7 `StatePill` states, and primitives. Screenshots from the automated QA run are stored in `docs/screenshots/`:
- [Sign-in (Light)](docs/screenshots/01-signin-light.png) · [Sign-in (Dark)](docs/screenshots/02-signin-dark.png)
- [Candidate Home & Resume Card](docs/screenshots/03-candidate-home-resume.png)
- [Attempt Exam Mode (Paged)](docs/screenshots/04-attempt-exam-paged.png) · [Attempt Exam Mode (List)](docs/screenshots/04b-attempt-exam-list.png) · [Offline Banner](docs/screenshots/04-attempt-exam-offline.png)
- [Three-Way Conflict Merge](docs/screenshots/05-three-way-merge.png)
- [Recruiter Assessments](docs/screenshots/06-recruiter-tests.png) · [Audit Event Timeline](docs/screenshots/07-recruiter-timeline.png)
- [State Inspector Drawer](docs/screenshots/08-state-inspector.png) · [Design System Page](docs/screenshots/09-design-system.png)
- [Verified Test & Load Output](docs/screenshots/test-output.png) · [Lighthouse 100/100/100/100 Audit](docs/screenshots/lighthouse.png)

---

## Third-Party Technologies & Disclosure

- **Frontend:** React 19, TypeScript, Vite, React Router, Zustand, Tailwind CSS, Radix UI primitives, Lucide icons, Sonner, React Hook Form, Zod, `idb`, `vite-plugin-pwa` (Workbox), `@fontsource/geist-sans`, `@fontsource/geist-mono`.
- **Backend & Database:** Node.js, Express 5, Socket.IO, Prisma ORM, PostgreSQL, `jsonwebtoken`, `bcryptjs`, `cors`, `helmet`, `express-rate-limit`.
- **Testing:** Vitest, Playwright.
- **License:** [MIT License](LICENSE) (`© 2026 Ravi Kumar K`).
- **Development Disclosure:** Built starting 1 Dec 2026 with AI-assisted coding and architecture tooling; every module in `shared/`, `server/`, `client/`, and `e2e/` was reviewed, tested, and verified end-to-end by the author.
