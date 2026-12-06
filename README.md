# SavePoint

**Assessments that never lose your place.**  
SNH'26 · SpectoV National Hackathon · Web Development Track · Challenge `SNH-WD-01 (StateSync Web)`

- **Live Tunnel URL (current session):** `https://already-perception-parish-mineral.trycloudflare.com` (also runnable locally at `http://localhost:4000`; see `docs/demo-script.md` and Demo Accounts below)
- **Built-In Interactive Judge Simulator:** `/demo` (side-by-side Laptop A vs Tablet B split-screen simulator)

SavePoint is a hiring assessment platform built on a deterministic **StateSync Engine** that restores a person's exact working state—current question, scroll position, focused input and cursor selection, flags, half-typed drafts, and server-authoritative remaining time—across devices, offline periods, and browser crashes.

---

## Key Capabilities

- **Whole-State Reconstruction:** Separates per-field versioned entity state (`entity_fields`) from per-(device, workflow, entity) UI context (`session_snapshots`: route, question index, paged/list view style, throttled scroll position, focus/cursor, navigator state, drafts) with `keepalive` capture on tab switch/close.
- **Offline-First Outbox, Crash Recovery & Offline Submit Queueing:** Edits persist immediately to IndexedDB (`idb`) and queue in a persistent outbox (`opId`, `baseVersion`, `deviceId`, `epoch`, `offlineMs`). A `vite-plugin-pwa` service worker precaches the app shell and caches `/api/media` WebP diagrams (`CacheFirst`), offline test submissions queue reliably for auto-finalization on reconnect, and recruiter assessments/attempts remain readable offline.
- **Multiple Attempts & Comprehensive 4-Type Assessments:** Assessments configure per-test `maxAttempts` (`1–10`, schema default `1`, `3` on seeded demo tests) and isolate per-attempt state, attempt badges, and preserved history; expected answers & explanations remain withheld from candidates while the test is `PUBLISHED` and unlock only when `ENDED`. Supports Single Choice, Multi Choice (checkboxes), Integer, and Word-Limited Short Text questions alongside 3-tier WebP (`480w`/`960w`/`1440w`) technical diagrams.
- **Server-Owned Time & Offline Budget:** Attempt deadlines are computed server-side (`min(started_at + duration, window_end)`). Clients measure clock offset via `/api/time` for display only. Batch reconnects compare `max(serverMeasuredOfflineMs, sumClientOfflineMs)` once per `(attemptId, deviceId)` batch rather than double-charging individual ops; offline work beyond the per-test budget or grace window is stored, flagged (`LATE_ANSWER_FLAGGED`), excluded from default automated scoring, and surfaced to the recruiter.
- **Cross-Device Resume & Takeover Epochs:** One active device owns an attempt at a time. Resuming elsewhere prompts takeover confirmation, increments `session_epoch`, locks the previous device via Socket.IO (`attempt:superseded`), and prevents duplicate tabs on the same device via `BroadcastChannel`. Candidate home filters and granular builder questions (`question.<uid>`) sync cleanly across devices.
- **Hardened Security Posture:** HTTP-only revocable & rotating refresh tokens (`RefreshSession`), signed `savepoint_media` authorization cookies (`401` unauthenticated / `403` unauthorized draft media), strict Helmet CSP without `'unsafe-inline'` scripts, and non-privileged public signup.
- **Per-Field Conflict Policy Registry (`shared/`):**
  - `user-resolves` (candidate details, recruiter test-builder drafts) → 3-way merge screen (`Original · This device · Other device`).
  - `active-device-wins` (attempt answers & flags) → current `session_epoch` takes precedence; stale offline edits are preserved in `conflicts` + `ops_log` with a plain-language explanation.
  - `server-authoritative` (`deadline_at`, `status`, `score`) → server always wins.
- **Recruiter Suite & Audit Timeline:** Lazy-loaded Linear-inspired dashboard with a resumable 4-step test builder, live **Extend** and **End Test** controls, attempts table, and a vertical **Audit Event Timeline** (`STARTED`, `OFFLINE_END`, `TAKEOVER`, `LATE_ANSWER_FLAGGED`, `EXTENDED`, `ENDED`, `SUBMITTED`).
- **Live State Inspector (`Ctrl + .`) & Judge Simulator (`/demo`):** Geist Mono drawer showing live workflow, step, device ID, `session_epoch`, pending outbox queue, measured clock offset, offline allowance, and sync metrics, plus a built-in side-by-side **Two-Device Split-Screen Simulator** (`/demo`) with isolated virtual devices and offline switches.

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

See [docs/architecture.md](docs/architecture.md) and [docs/rules.md](docs/rules.md) for detailed design specifications.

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
| In-app snapshot restore (`lastRestoreMs`, Inspector) | `3 ms – 8 ms` |
| Cold offline reload restore (5 runs: `87, 100, 107, 95, 117 ms`; live tunnel: `103 ms`) | `100 ms` median local / `103 ms` live tunnel |
| Delta operation sync latency (`POST /api/ops/batch`, Inspector) | `7 ms` (Device B) / `16 ms` (Device A reconcile) |
| Offline-to-online outbox reconciliation + revalidation (live tunnel E2E) | `16 ms` flush / `49 ms` full reconnect revalidate |
| Session snapshot payload size | `0.63 KB` |
| Automated unit & E2E verification (`vitest` + `playwright`) | `9/9` shared + `7/7` server + `2/2` client (`18/18`); `9/9` E2E tests across `7` specs (`33.2s`, `0` console errors) |
| Design QA (Light/Dark WCAG AA, 360/768/1280/200% zoom, console errors) | `0` overflow, `0` console errors |

### UI & Design System Showcase
Visit `/docs/design` in the running app to inspect live tokens, typography, all 7 `StatePill` states, and primitives. Screenshots from the automated QA run are stored in `docs/screenshots/`:
- [Sign-in (Light)](docs/screenshots/01-signin-light.png) · [Sign-in (Dark)](docs/screenshots/02-signin-dark.png)
- [Candidate Home & Resume Card](docs/screenshots/03-candidate-home-resume.png)
- [Attempt Exam Mode (Paged)](docs/screenshots/04-attempt-exam-paged.png) · [Attempt Exam Mode (List)](docs/screenshots/04b-attempt-exam-list.png) · [Offline Banner](docs/screenshots/04-attempt-exam-offline.png)
- [Three-Way Conflict Merge](docs/screenshots/05-three-way-merge.png)
- [Recruiter Assessments](docs/screenshots/06-recruiter-tests.png) · [Audit Event Timeline](docs/screenshots/07-recruiter-timeline.png)
- [State Inspector Drawer](docs/screenshots/08-state-inspector.png) · [Design System Page](docs/screenshots/09-design-system.png)

---

## Third-Party Technologies & Disclosure

- **Frontend:** React 19, TypeScript, Vite, React Router, Zustand, Tailwind CSS, Radix UI primitives, Lucide icons, Sonner, React Hook Form, Zod, `idb`, `vite-plugin-pwa` (Workbox), `@fontsource/geist-sans`, `@fontsource/geist-mono`.
- **Backend & Database:** Node.js, Express 5, Socket.IO, Prisma ORM, PostgreSQL, `jsonwebtoken`, `bcryptjs`, `cors`, `helmet`, `express-rate-limit`.
- **Testing:** Vitest, Playwright.
- **Development Disclosure:** Built from an empty repository starting 1 Dec 2026 with AI-assisted coding and architecture tooling; every module in `shared/`, `server/`, `client/`, and `e2e/` was reviewed, tested, and verified end-to-end.
