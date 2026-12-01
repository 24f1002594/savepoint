# SavePoint — Master Plan

**SNH'26 · SpectoV National Hackathon · Web Development track · Challenge SNH-WD-01 (StateSync Web)**

*Tagline: Assessments that never lose your place.* Last updated: 1 Dec 2026. Keep this file in the repo under `docs/` and tick the boxes as we go.

## At a glance

- **Product:** SavePoint, a hiring assessment platform built on an engine that restores a person's exact working state on any device after any interruption.
- **Roles:** Candidate and Recruiter. Solo build, five days.
- **Engine:** per-field versioned operations, IndexedDB outbox, server-owned time, per-field conflict policy, takeover epochs, auditable event timeline.
- **Stack:** React + TypeScript + Vite, Node + Express + Socket.IO, PostgreSQL (Prisma), Tailwind + shadcn/ui, Geist.
- **Rubric weights:** Technical 25 · Innovation 20 · Impact 20 · UX 15 · Scalability 10 · Presentation 10.
- **Dates:** submit the evening of 5 Dec (hard deadline 6 Dec); evaluation 7-13 Dec; winners 14 Dec.
- **Still open:** exact cutoff time, Project ID, hosting provider, FAQ answers.

## Contents


**Part A — Project Plan**

- [A1. Snapshot](#a1-snapshot)
- [A2. Judging framework (from the Official Rules)](#a2-judging-framework-from-the-official-rules)
- [A3. Why SNH-WD-01](#a3-why-snh-wd-01)
- [A4. Concept](#a4-concept)
- [A5. Rules sheet (design decisions)](#a5-rules-sheet-design-decisions)
- [A6. Engine design](#a6-engine-design)
- [A7. Feature scope](#a7-feature-scope)
- [A8. Tech stack](#a8-tech-stack)
- [A9. Data model](#a9-data-model)
- [A10. Repository structure](#a10-repository-structure)
- [A11. Roadmap (assume ~10–12 hours/day)](#a11-roadmap-assume-1012-hoursday)
- [A12. Demo and deliverables](#a12-demo-and-deliverables)
- [A13. Risks](#a13-risks)
- [A14. Likely judge questions](#a14-likely-judge-questions)
- [A15. Decisions log](#a15-decisions-log)

**Part B — UI/UX and Frontend Design System**

- [B1. Principles](#b1-principles)
- [B2. Where each reference applies](#b2-where-each-reference-applies)
- [B3. Design tokens](#b3-design-tokens)
- [B4. The state system (signature UI element)](#b4-the-state-system-signature-ui-element)
- [B5. Screens](#b5-screens)
- [B6. Components](#b6-components)
- [B7. States and feedback](#b7-states-and-feedback)
- [B8. Responsive behaviour](#b8-responsive-behaviour)
- [B9. Accessibility (targets)](#b9-accessibility-targets)
- [B10. Theming](#b10-theming)
- [B11. Frontend implementation notes](#b11-frontend-implementation-notes)
- [B12. Do not](#b12-do-not)
- [B13. Build order (solo, five days)](#b13-build-order-solo-five-days)
- [B14. Design QA checklist](#b14-design-qa-checklist)

---

# Part A — Project Plan

## A1. Snapshot

| Item | Value |
|---|---|
| Participant | Solo (individual entry only) |
| Skills | Advanced React, Node.js/Express, PostgreSQL, Git/GitHub |
| Track / challenge | Web Development / SNH-WD-01 StateSync Web |
| Host application | Hiring assessment platform (candidate + recruiter) |
| Build phase | 1–6 Dec 2026 |
| Submission deadline | 6 Dec 2026 (**target: submit evening of 5 Dec**) |
| Evaluation | 7–13 Dec 2026 |
| Winners announced | 14 Dec 2026 |
| Prizes | ₹2L / ₹1L / ₹50K, plus ₹10K to each of the top 10 in every track; 6-month paid internship for winners and top performers |

### Goal
Build a **fully working, deployed, well-explained** cross-device web app that reconstructs a user's exact working state, and score as high as possible on the published rubric.

---

## A2. Judging framework (from the Official Rules)

| Criterion | Weight | Where we earn it |
|---|---|---|
| Technical Implementation | 25% | Real versioned sync, outbox, policy-based conflict handling, unit tests, a two-device e2e test, modular repo |
| Innovation & Originality | 20% | Whole-state reconstruction, per-field conflict policy, server-owned time, permission/deadline revalidation on resume, audit timeline |
| Problem Solving & Impact | 20% | Timed-test continuity story (dead battery, dropped signal, crashed tab) backed by our own measured numbers |
| User Experience | 15% | Calm, consistent UI; clear resume / offline / takeover states; keyboard and screen-reader support |
| Scalability & Feasibility | 10% | Stateless API, delta operations, indexes, described path to scale sockets |
| Presentation & Demonstration | 10% | 5-scene demo video, organizer-format deck, README an evaluator can run in 2 minutes |

### Rules that shape the work
- Working implementation expected; an idea without a functional build "may receive limited consideration".
- Evaluation may include submission review, technical evaluation, demo and presentation, so the **code and live app may be inspected**.
- Submission may require: GitHub repo, live demo, demo video, documentation, architecture/workflow, tech stack, AI/model/dataset details where applicable.
- **Disclose significant third-party technologies.** AI-assisted development is allowed, but we must be able to **explain our implementation**.
- Originality: no plagiarism, no reuse of earlier work without disclosure and meaningful modification. **Start a fresh repo today.**
- After 6 Dec, changes may not be permitted. We are responsible for working links and evaluator access.

### Open items to verify
- [ ] Exact submission cutoff time on 6 Dec (ask support@spectov.in)
- [ ] Project ID: where it is issued (check confirmation emails, spam, or support)
- [ ] Read the FAQ answers on the home page (collapsed, could not be read)
- [ ] Confirm the submission form has no extra fields beyond those listed in section A12

---

## A3. Why SNH-WD-01

| Challenge | Verdict |
|---|---|
| **WD-01 StateSync** | **Chosen.** Required outputs are checkable and demo-able; no external AI API risk; fits a solo five-day build |
| WD-02 WebMorph | Looks impressive but needs intent detection plus a rich dashboard; risk of looking gimmicky |
| WD-03 DataShadow | Strong impact and uniqueness, but the value is invisible in a demo unless heavily visualized |
| WD-04 WebPulse | Feasible, but "prediction" over a self-simulated network invites credibility questions |
| WD-05 WebIntentOS | Highest ceiling, highest risk (LLM reliability, large scope, likely crowded) |

The challenge's expected output list (state capture, synchronization, conflict resolution, cross-device recovery, offline/online transition, restoration of unfinished workflows) is our feature checklist.

---

## A4. Concept

A **hiring assessment platform** whose engine restores a person's *exact* working state on any device, after any interruption, with server-owned time and an auditable record of everything that happened.

Why assessments: the stakes are obvious (losing your place at question 7 with 20 minutes left), and the challenge's own state list maps almost one-to-one:

| Challenge state item | In our product |
|---|---|
| UI position | Current question, scroll position |
| Unsaved work | Half-typed short answer |
| Workflow stage | Instructions → test → review → submit |
| Selected components | Flagged questions |
| Temporary calculations | Time remaining, progress |
| Permissions | Test window open? Which device is the active session? |
| Partially completed actions | Unsubmitted attempt |
| Navigation state | Question navigator, active tab |

### Roles
- **Candidate:** sees assigned tests, confirms details, takes a timed test, reviews, submits.
- **Recruiter:** builds and publishes tests, extends or ends a test, reviews attempts and their event timeline.

### Positioning (be honest)
We are **not** building proctoring or anti-cheat. Our claim: *state continuity for timed assessments, with server-owned time and an auditable record of every offline period, takeover and late answer.*

---

## A5. Rules sheet (design decisions)

| Topic | Decision |
|---|---|
| Who owns time | The server. At attempt start: `deadline = min(start + duration, test window end)`. Clients show a countdown using a measured clock offset, so a wrong device clock changes nothing |
| Active device | One active device per attempt. Resuming elsewhere asks for confirmation; each takeover increments `session_epoch` |
| Offline work | Allowed up to an **offline budget** (default 10 min, set per test). Offline answers are queued and tagged with offline duration |
| Late / over-budget answers | Never silently dropped: stored, **flagged**, excluded from the default score, shown to the recruiter |
| Grace period | Default 30 s after deadline for in-flight network delay |
| Test extended or ended by recruiter | In-flight attempts receive the updated deadline. If ended, answers saved before the cutoff count; the candidate sees an explanation on resume |
| After submit | Attempt is frozen; later operations are rejected and logged |
| Answer key | Never leaves the server; scoring is server-side |
| Two tabs on one device | Detect with BroadcastChannel; show "already open in another tab" |

### Conflict policy (declared per field in one shared registry)

| Policy | Applies to | Behavior |
|---|---|---|
| `user-resolves` | Candidate details (name, college, branch), recruiter test-builder drafts | Three-way merge screen: original, this device, other device |
| `active-device-wins` | Attempt answers and flags | Answer from the current session epoch wins; the other is kept in history; candidate gets a plain explanation |
| `server-authoritative` | Deadline, attempt status, score | Server value always wins |

---

## A6. Engine design

### Two kinds of state
1. **Entity data:** stored per field, each with a server-assigned version.
2. **Session context (per device):** workflow, step/question, scroll, focused field and cursor, open panels, unsent drafts, temporary calculations.

### Edit lifecycle
1. User edits; change is written to **IndexedDB** immediately (debounced ~300 ms) for crash recovery.
2. An operation is queued in the **outbox**: `{ opId, entity, field, value, baseVersion, deviceId, epoch, offlineMs }`.
3. When online, the outbox flushes. The server applies an op only if the field's current version equals `baseVersion`; `opId` makes retries idempotent.
4. Accepted ops are pushed via **Socket.IO** to the user's other devices.
5. Conflicts are handled by the field's policy (section A5).

### Snapshots and resume
- Snapshots saved locally on question change, field blur, idle, and page-hide; synced when possible (latest per device).
- Resume card on home shows the newest snapshot from a *different* device.
- "Resume" restores route, drafts, scroll, focus; then **revalidates with the server**: attempt status, deadline, test status, epoch. Possible results: `ok`, `deadline_changed`, `attempt_closed`, `superseded`, `test_unavailable`.
- Safari may evict IndexedDB; the latest snapshot is also kept on the server.

### Offline
- Service worker (`vite-plugin-pwa`) caches the app shell; IndexedDB holds data.
- Short-lived access token held in memory; offline, the app works from local data and the server re-validates everything on sync.

### State Inspector
A drawer showing live: current step, pending ops, device, epoch, last sync, clock offset. Makes the engine visible in the video.

---

## A7. Feature scope

**Candidate**
- [x] Assessments list, details confirmation
- [x] Attempt screen: question navigator, flag-for-review, MCQ + short text, countdown, autosave/offline status
- [x] Review and submit, result summary
- [x] Resume card on home, takeover confirmation

**Recruiter**
- [x] Test builder (4 steps: Details, Questions, Schedule, Publish), resumable across devices
- [x] Publish, extend, end test
- [x] Attempts list with scores
- [x] Attempt detail with event timeline (started, offline periods, takeovers, flagged late answers, submitted)

**Both**
- [x] State Inspector, sync/offline banner
- [x] Seed data: 3 tests × ~10 questions, one demo account per role

**Out of scope:** proctoring or camera monitoring, code-execution questions, file uploads, analytics, email notifications, QR handoff, chat.

---

## A8. Tech stack

| Layer | Choice |
|---|---|
| Frontend | React + TypeScript + Vite, React Router, Zustand, Tailwind, react-hook-form + zod |
| Offline | IndexedDB via `idb`, service worker via `vite-plugin-pwa` |
| Backend | Node.js + Express + Socket.IO |
| Database | PostgreSQL (Neon) with Prisma |
| Auth | JWT + bcrypt, role middleware (`candidate`, `recruiter`) |
| Testing | Vitest (shared policy and merge logic), Playwright (two browser contexts, offline mode) |
| Hosting | One Node service (API + sockets + built frontend) plus Neon. **Check current free-tier sleep behavior; a sleeping backend during 7–13 Dec would hurt.** |

Libraries/services to disclose in the README and deck: all of the above plus any hosting provider.

---

## A9. Data model

- `users` (role), `devices`
- `tests`: title, duration, window start/end, status, `offline_budget_sec`, `grace_sec`
- `questions`: type, prompt, options, correct option (server only), marks
- `attempts`: candidate, test, status, `started_at`, `deadline_at`, `active_device_id`, `session_epoch`, score
- `entity_fields`: `(entity_type, entity_id, field_key, value JSONB, version, updated_by_device, updated_at)` — answers, flags, candidate details, builder drafts
- `attempt_events`: started, offline start/end, takeover, late answer flagged, extended, ended, submitted
- `ops_log`: every applied or conflicting operation
- `conflicts`: base, server and client values, resolution
- `session_snapshots`: user, device, workflow, step, `ui_state` JSON, `transient` JSON

Add indexes on `(entity_type, entity_id)`, `attempts(candidate_id, test_id)`, `ops_log(op_id)`, and `session_snapshots(user_id, device_id)`.

---

## A10. Repository structure

```
savepoint/
  client/   src/{app, features/{auth,assessments,attempt,recruiter}, engine/{store,outbox,snapshots,sync,resume,clock}, components, sw}
  server/   src/{modules/{auth,tests,attempts,entities,snapshots,conflicts}, sync, db, middleware, seed}
  shared/   field registry (policies), merge/policy logic, types
  e2e/      Playwright two-device test
  docs/     SavePoint_Master_Plan.md, rules.md, architecture diagram, screenshots
  README.md
```

`shared/` keeps client and server from disagreeing about conflict rules.

---

## A11. Roadmap (assume ~10–12 hours/day)

### Day 1 — Tue 1 Dec: foundation and online path
- [x] Confirm rules sheet; write one-page `docs/rules.md` (~1 h)
- [x] Fresh GitHub repo, monorepo skeleton, tooling
- [x] Design tokens, fonts, theme switch, base components, State Pill skeleton (first ~90 min; see Part B, B13)
- [x] Prisma schema, migrations, seed data
- [x] Auth with two roles
- [ ] **Deploy the empty skeleton; verify WebSockets on the host**
- [x] Versioned field API
- [x] Candidate flow online-only: start attempt, server deadline, answers saved, server-side scoring

**Done when:** a candidate completes a seeded test on the live URL and the server computes the score.

### Day 2 — Wed 2 Dec: offline-first client
- [x] IndexedDB store, outbox, service worker
- [x] Local snapshots (question, flags, partial answer, cursor), crash recovery
- [x] Offline countdown with clock offset, heartbeat, offline-budget tracking
- [x] Unit tests for shared policy logic

**Done when:** offline mid-test, close the tab, reopen: question, flags and typed text are back; reconnect flushes the outbox.

### Day 3 — Thu 3 Dec: multi-device
- [x] Socket.IO push, snapshot sync, resume card
- [x] Takeover with session epochs; stale-session policy on reconnect
- [x] Candidate-details three-way merge screen
- [x] Event log

**Done when:** phone-to-PC takeover works and the old device's offline answers reconcile with an explanation.

### Day 4 — Fri 4 Dec: recruiter side and polish
- [x] Test builder (resumable), publish, extend/end
- [x] Attempts list and detail with event timeline
- [x] Revalidation on resume
- [x] State Inspector, UX and accessibility polish on the five priority screens (Part B, B13)
- [x] **Feature freeze (evening)**

**Done when:** all five demo scenes run on the deployed app.

### Day 5 — Sat 5 Dec: proof, packaging, submit
- [x] Playwright two-device test
- [x] Measure and record performance numbers
- [x] Verify seeded demo accounts, test in an incognito window
- [ ] Record demo video (under 5 min) — *script ready in `docs/demo-script.md`*
- [x] Deck outline, README, architecture diagram
- [ ] Submit the form

### Day 6 — Sun 6 Dec: buffer only
- [ ] Re-verify all links in incognito. No new features.

### Cut order if behind
1. 4-step builder becomes one page
2. Recruiter event timeline becomes a plain list
3. State Inspector polish
4. Playwright e2e

**Never cut:** server-owned time, offline mode, resume with takeover, flagged late answers, deployment, README.

---

## A12. Demo and deliverables

### Five demo scenes (~40 s each)
1. **Signal drops mid-test** (Q7, 3 flagged, half a short answer typed): offline banner, timer continues, typing continues.
2. **Battery dies, resume on another device:** resume card shows question, flags and server-authoritative remaining time; old device locked.
3. **Old device returns with offline answers:** policy resolves, explanation shown, recruiter sees it in the timeline.
4. **Recruiter extends or ends the test:** on resume the candidate sees the new deadline or the end, saved answers preserved.
5. **Crash recovery and numbers:** close tab mid-answer, reopen; show restore time, State Inspector, timeline.

### Video structure (max 5 min)
Problem story (0:30) → architecture (0:30) → five scenes (3:00) → numbers (0:40) → differentiators and close (0:20).

### Performance numbers to collect (measure, then report what we measured)
Time to restore after resume, op sync latency, snapshot size, offline-to-online reconciliation time, recovery rate over repeated crash tests.

### Submission form fields
Registration ID · Project ID · Full name · Email · Mobile (10-digit Indian) · Problem statement · Proposed solution · Technologies used · PPT (Google Drive link, anyone with link can view) · GitHub/source repository link · Demo video link (max 5 min).

### Deck outline (organizer format)
1. **Basic information:** full name, track, Project ID, project title
2. **Problem and context:** problem, target users, why it matters, mapped challenge
3. **Solution overview:** architecture/workflow diagram, key technologies, what was built during the hackathon
4. **Web Development guidance:** Frontend → Backend → Database workflow, key functionalities; checklist: frontend, backend, database, APIs/third-party, authentication and authorization, hosting, architecture, performance considerations, key libraries
5. **Impact and demo summary:** expected value, differentiators, demo flow (what the jury should notice)

### Final checklist
- [ ] Public repo with commits from 1 Dec onward; README with setup, architecture, demo credentials, third-party disclosure
- [ ] Live URL stays up through 13 Dec; seeded accounts for both roles
- [ ] Video public and under 5 minutes
- [ ] Deck link viewable by anyone with the link
- [ ] Every link tested in an incognito window
- [ ] Deployment frozen after submission

---

## A13. Risks

| Risk | Mitigation |
|---|---|
| Scope creep (solo, 5 days) | Cut order in section A11; feature freeze Day 4 evening |
| Client clocks / timers | Never use client time for decisions; test with a deliberately wrong device clock |
| Takeover races | Server decides by epoch; add a test |
| Service worker caching bugs | Version the cache; test in incognito often |
| WebSockets on host | Verify on Day 1 deploy |
| Free-tier backend sleeping | Pick a non-sleeping option or keep-alive; verify before submission |
| Browser storage eviction (Safari) | Keep latest snapshot on server |
| Answer-key leakage | Check the Network tab; scoring server-side only |
| Timer accessibility | Announce countdown at sensible intervals, not every second |
| Unable to explain code | Keep engine small and readable; learn the reasoning as we build |

---

## A14. Likely judge questions

- **Can't someone go offline to gain time?** Deadline is fixed by the server; offline work is capped by a budget; anything over budget or past deadline is flagged, excluded from the default score and visible to the recruiter. We do not claim anti-cheat.
- **How is this different from form autosave?** We restore the whole working context (position, flags, drafts, temporary state), arbitrate between devices with explicit policies, own time on the server, and record an audit trail.
- **Why not a CRDT such as Yjs?** Our data is structured fields, not collaborative rich text. Per-field versioning is simpler, explainable and enough; CRDTs would add complexity without a benefit here.
- **How does it scale?** Stateless API, delta operations instead of full copies, indexed tables, pruned snapshots; sockets scale out with a message broker between instances (described as a design, not a tested claim).
- **What if the clock is wrong or tampered with?** Decisions use server time and a measured offset; client time only drives the display.
- **Security?** JWT with role checks, input validation, answer key server-only, rate limiting on auth.
- **What did you build during the hackathon?** Everything, from an empty repo on 1 Dec; commit history shows it.
- **What did AI tools do?** State clearly what was used and that every module can be explained.
- **What next?** Packaging the engine as a reusable library, accessibility audit, load testing.

---

## A15. Decisions log

| Decision | Status |
|---|---|
| Challenge: WD-01 StateSync | Decided |
| Host app: hiring assessment platform | Decided |
| Roles: candidate + recruiter | Decided |
| Sync: per-field versioning, no Yjs | Decided |
| Project name | Decided: SavePoint |
| UI direction | Decided: Apple-style sophistication + Pinterest-style cards + Linear-style dashboard simplicity (Part B) |
| Hosting provider | **Open** (decide by Day 1 afternoon after checking sleep behavior) |
| Rules sheet defaults (offline budget 10 min, grace 30 s) | Open until confirmed today |

---

# Part B — UI/UX and Frontend Design System

**Direction:** Apple's restraint and typography, Pinterest's card-based organization, Linear's dashboard clarity. Function first: the candidate's test screen is a quiet, distraction-free workspace.

## B1. Principles

1. **Calm over clever.** Premium comes from restraint: one accent colour, strict spacing, consistent type, no decoration that doesn't carry meaning.
2. **State is always visible.** The user should never wonder: is my work saved, am I online, how much time is left?
3. **Quiet during the test.** On the attempt screen the only things that move are the timer's low-time warning and the save indicator.
4. **Every screen has four states:** loading, empty, error, success. Build them with the screen, not afterwards.
5. **Inspired, not copied.** Use the principles of Apple, Pinterest and Linear. Never copy their assets, wording, logos or exact visuals.

## B2. Where each reference applies

| Surface | Reference | What we borrow |
|---|---|---|
| Sign-in / first impression | Apple | Large type, whitespace, one clear action, a live demo of the state pill |
| Candidate home | Apple + Pinterest | Big greeting, the Resume card as a hero element, an assessment card grid |
| Assessment cards | Pinterest | Tinted cover, rounded corners, soft shadow, hover lift, scannable grid |
| **Attempt screen** | **None (exam mode)** | Single centred column, large targets, no decoration, no motion |
| Conflict merge screen | Apple | Three clear columns, plain language, one decision per row |
| Recruiter area | Linear | Left sidebar, dense tables, keyboard-friendly, compact controls, timeline |
| Results | Apple | One large number, generous whitespace |

**Pinterest pushback:** masonry exists for images of uneven height. Our cards are uniform text cards, so use a clean equal-height responsive grid. It scans faster, which is what an assessment list needs.

## B3. Design tokens

All colours are CSS variables, switched by `data-theme="light|dark"`. Verify every text/background pair with a contrast checker (target WCAG AA: 4.5:1 body, 3:1 large text and UI).

### Colour — light
| Token | Value | Use |
|---|---|---|
| `--bg` | `#FAFAF9` | Page |
| `--surface` | `#FFFFFF` | Cards, dialogs |
| `--surface-2` | `#F4F4F2` | Inputs, sunken areas |
| `--border` | `#E7E5E4` | Hairlines |
| `--border-strong` | `#D6D3D1` | Inputs, hover |
| `--text` | `#1C1917` | Primary text |
| `--text-2` | `#57534E` | Secondary |
| `--text-3` | `#78716C` | Captions, placeholders |
| `--accent` | `#3B5BDB` | Primary actions, focus |
| `--accent-hover` | `#2F4AC0` | |
| `--accent-soft` | `#EEF2FF` | Selected, subtle highlights |

### Colour — dark
| Token | Value |
|---|---|
| `--bg` | `#0B0B0C` |
| `--surface` | `#141416` |
| `--surface-2` | `#1B1B1E` |
| `--border` | `#2A2A2E` |
| `--text` | `#F5F5F4` |
| `--text-2` | `#A8A29E` |
| `--text-3` | `#8B8680` |
| `--accent` | `#7C93F5` |
| `--accent-soft` | `#1E2447` |

In dark mode use borders rather than shadows for depth.

### State colours (never colour alone: always icon + text)
| State | Light fg / bg | Dark fg | Meaning |
|---|---|---|---|
| Saved / online | `#15803D` / `#ECFDF3` | `#4ADE80` | Everything is safe |
| Syncing / saving | accent | accent | Work in progress |
| Offline | `#B45309` / `#FFF7E6` | `#FBBF24` | Working locally; calm, not alarming |
| Needs attention (conflict) | `#6D28D9` / `#F5F3FF` | `#A78BFA` | A decision is needed |
| Error | `#B42318` / `#FEF3F2` | `#F87171` | Something failed |

### Typography
- **Geist Sans** + **Geist Mono** (self-hosted, e.g. via Fontsource; verify the package name at install). Fallback: **Inter Variable**.
- Weights 400 / 500 / 600 only. Use `font-variant-numeric: tabular-nums` for the timer and all counts.
- Tight tracking on large text (about -0.03em on display, -0.02em on headings).

| Role | Size / line | Weight |
|---|---|---|
| Display (sign-in, home greeting, result) | 56 / 60 (40 / 44 on mobile) | 600 |
| H1 | 36 / 40 | 600 |
| H2 | 28 / 34 | 600 |
| H3 | 20 / 28 | 600 |
| Body | 16 / 26 | 400 |
| Small | 14 / 20 | 400–500 |
| Caption | 12 / 16 | 500 |
| Timer | 20 / 24 mono | 500 |
| Question prompt (attempt) | 20 / 30 | 500 |

### Spacing, radius, elevation
- Spacing scale on a 4 px base: 4, 8, 12, 16, 24, 32, 48, 64, 96.
- Page max width 1200; attempt column max width 720.
- Radius: 8 controls, 14 cards, 20 dialogs/hero, 999 pills.
- Shadows (light only): `sm 0 1px 2px rgb(0 0 0/.04)`, `md 0 4px 16px -4px rgb(0 0 0/.08)`, `lg 0 16px 48px -12px rgb(0 0 0/.16)`.

### Motion
- Durations 120 / 200 / 320 ms; easing `cubic-bezier(.2,.8,.2,1)`.
- Allowed: card hover lift (translateY -2px + shadow), page fade (200 ms), dialog/sheet entrance, toast, state pill transition, a small check animation when saved.
- **Disabled on the attempt screen** apart from the timer warning and save tick.
- Respect `prefers-reduced-motion`. Smooth scroll only on the sign-in page; never hijack scrolling.

## B4. The state system (signature UI element)

A **State Pill** sits in the header on every authenticated screen. A click opens a popover with details.

| State | Pill text | Popover details |
|---|---|---|
| Saved | `✓ Saved · 2s ago` | Last sync time |
| Saving | `Saving…` | |
| Syncing | `Syncing 3 changes` | Queue size |
| Offline | `Offline · working locally` | Changes queued, **offline allowance remaining** (thin progress bar), last sync |
| Reconnecting | `Reconnecting…` | |
| Needs attention | `1 needs review` | Link to the merge screen |
| Error | `Can't save · Retry` | Reason, retry button |

Rules:
- During an attempt, going offline also shows a **slim banner under the header** (not a modal): "You're offline. Your answers are saved on this device."
- Announce changes to screen readers via a polite live region (debounced, never every second).
- Over-budget offline time is shown calmly and clearly: "Offline allowance used. New answers will be flagged for review."

## B5. Screens

### Sign-in (split layout)
Left: large headline, one line of copy, and a small live demo of the State Pill cycling through states. Right: sign-in form with role-aware demo-account buttons ("Try as candidate", "Try as recruiter") for evaluators. This replaces a full marketing site.

### Candidate shell
Top bar only (no sidebar): logo, theme toggle, State Pill, avatar menu (includes a "Show State Inspector" toggle). Header uses a subtle backdrop blur.

### Candidate home
1. Display-size greeting.
2. **Resume card** (only when there is resumable state): full-width hero card with test title, "Question 7 of 15 · 3 flagged · 4 unsaved changes", server-authoritative time left, device it came from, primary button "Resume here".
3. Filter chips: All, Available, In progress, Completed.
4. **Assessment grid:** cards with a flat tinted cover and a large glyph/monogram (no stock photos, no gradients), title, role, duration, question count, window, status chip, one action. Grid 1 / 2 / 3 / 4 columns at <640 / ≥640 / ≥1024 / ≥1440.
5. Empty state: tinted circle icon, one line, one action.

### Pre-test (details and rules)
Single centred column. Confirm details (the `user-resolves` fields), plain-language rule summary ("Progress is saved automatically. You can keep working offline for up to 10 minutes."), consent checkbox, Start.

### Attempt screen (exam mode)
- **Header:** test title (truncated) · centred **timer** · State Pill · navigator toggle. Nothing else.
- **Body:** one centred column (max 720). "Question 7 of 15" caption, prompt at 20/30, options as full-width **radio cards** (min height 56 px, whole card clickable), or an auto-growing textarea for short answers.
- **Footer bar:** Previous · Flag for review · Next (sticky at the bottom on mobile).
- **Navigator:** right panel on desktop, bottom sheet below `lg`. Numbered squares: current, answered, flagged, unanswered, distinguished by shape/icon as well as colour.
- **Timer states:** normal; under 5 min amber with an icon; under 1 min red with an icon. Screen-reader announcements at 10, 5 and 1 minute only.
- **Keyboard:** `1`–`4` select an option, `←`/`→` previous/next, `F` flag, `N` navigator, `?` shortcuts. All shortcuts are disabled while typing in a text field.
- No toasts during the attempt except critical ones (submit failed, takeover happened).

### Review and submit
Summary line ("2 unanswered · 3 flagged"), grid of question statuses (click to jump), Submit with a confirmation dialog stating what will happen.

### Result
One large score number, a calm summary, short-answer review note. No confetti.

### Takeover and revalidation dialogs
Plain language, one primary action, always say what was saved. Example: "Test ended by the recruiter at 10:42. Your 6 saved answers were submitted."

### Conflict merge screen
Three columns on desktop (Original · This device · Other device) with changes highlighted; stacked cards on mobile. One "Use this" button per field, and a short plain-language explanation at the top. For `active-device-wins` conflicts, show a read-only explanation instead of a choice.

### Recruiter area (Linear-like)
- Collapsible left sidebar: Tests, Attempts.
- Compact table (sortable, filter bar, sticky header, row hover, keyboard navigation). Status chips and a flags column (late answers, takeovers, offline time).
- **Test builder:** 4-step stepper; form on the left, live candidate-view preview on the right.
- **Attempt detail:** summary header plus a vertical **event timeline** (icon per event: started, offline, takeover, late answer flagged, extended, ended, submitted).

### State Inspector (demo and debug)
A right-side drawer in Geist Mono showing current step, pending ops, device, epoch, last sync, clock offset. Hidden by default; toggled from the avatar menu and the shortcut `Ctrl + .`.

## B6. Components

Built from **Radix UI primitives** via **shadcn/ui** (copied into the repo, styled with our tokens), plus **Tailwind**. Use **Lucide** icons at one stroke width (1.75) and one set of sizes (16 / 20 / 24).

Button (primary, secondary, ghost, destructive; sm/md/lg) · Card · Badge/Chip · Input, Textarea, Select · RadioCard · Checkbox · Switch · Dialog · Sheet (drawer/bottom sheet) · Popover · Tooltip · Tabs · Toast (Sonner) · Skeleton · Progress · Stepper · Table · Timeline · Avatar · Dropdown menu.

Custom: **StatePill**, **TimerDisplay**, **ResumeCard**, **QuestionNavigator**, **MergeRow**, **InspectorDrawer**.

## B7. States and feedback

| State | Pattern |
|---|---|
| Loading | Skeletons that match the final layout; no full-page spinners |
| Empty | Tinted icon circle, one line of text, one action |
| Error | Inline message with retry; an error boundary page for crashes |
| Success | Small check animation, brief toast outside the attempt |
| Validation | Inline under the field, plain language, via zod |
| Disabled | Reduced contrast plus an explanation on hover/focus where it isn't obvious |

## B8. Responsive behaviour

Breakpoints: 640 / 768 / 1024 / 1280 / 1440.
- Mobile: single column, sticky bottom action bar in the attempt, navigator as a bottom sheet, touch targets at least 44 px.
- Tablet (including portrait): attempt screen fully supported; navigator as a sheet.
- Desktop: navigator docked on the right; recruiter sidebar expanded.
- Test at 360, 768 and 1280 widths, plus 200% browser zoom.

## B9. Accessibility (targets)

- WCAG AA contrast in both themes.
- Visible `:focus-visible` ring (2 px accent, 2 px offset) on every interactive element; a skip-to-content link; semantic landmarks.
- Everything operable by keyboard; Radix dialogs trap and restore focus.
- Labels on all inputs; navigator buttons announced as "Question 3, answered, flagged".
- The timer has `role="timer"` without constant announcements; milestone announcements use a polite live region.
- No information by colour alone; reduced-motion support.

## B10. Theming

- CSS variables, `data-theme` on `<html>`, defaulting to the system preference; the toggle persists in `localStorage` wrapped in try/catch.
- A tiny inline script in `index.html` sets the theme before first paint to avoid a flash.
- Both themes must work on every screen; **hand-polish** the attempt screen, home, merge screen, State Pill and sign-in first.

## B11. Frontend implementation notes

- Tokens in CSS variables mapped into the Tailwind config; no hard-coded colours in components.
- CSS transitions first. Add a motion library only if a layout animation truly needs it (at most two or three places).
- Self-host fonts with `font-display: swap`; preload the primary weight.
- Route-level code splitting; the recruiter area is lazy-loaded so the candidate bundle stays small.
- No stock photos or heavy images: speed is part of looking premium.
- Document the primitives in a small `/docs/design` page or screenshots in the README; Storybook is out of scope.

## B12. Do not

- Gradient blobs, glassmorphism everywhere (a blurred header is enough), or more than one accent colour.
- Emoji as icons, carousels, scroll-jacking, or modals for information that can be inline.
- Shadows in dark mode, or decorative animation on the attempt screen.
- Copying Apple, Pinterest or Linear assets, copy or logos.
- Generic admin-template look: avoid default component-library styling with no tokens applied.

## B13. Build order (solo, five days)

| When | Design work |
|---|---|
| Day 1, first ~90 min | Tokens, fonts, theme switch, base components via shadcn, State Pill skeleton, app shell |
| Days 1–3 | Build each screen with real components and all four states as you go |
| Day 4 | Refinement pass on the priority screens: attempt, home and cards, merge screen, State Pill, sign-in |
| Day 5 | Screenshots, demo accounts, a final look at both themes and three widths |

Premium comes from consistency, not volume. Spend polish time on the five priority screens and keep everything else clean and token-driven.

## B14. Design QA checklist

- [x] Both themes checked on every screen
- [x] Widths 360, 768, 1280 and 200% zoom checked
- [x] Every screen has loading, empty, error and success states
- [x] State Pill shows all seven states correctly (use the Inspector to force them)
- [x] Keyboard-only run through the full attempt flow
- [x] Screen reader pass on attempt, navigator and merge screen
- [x] Timer warnings and announcements verified
- [x] Contrast verified with a checker
- [x] No console errors, no layout shift on load
- [x] Screenshots captured for the deck
