# SavePoint

**Assessments that never lose your place.**  
SNH'26 · SpectoV National Hackathon · Web Development Track · Challenge `SNH-WD-01 (StateSync Web)`

SavePoint is a hiring assessment platform built on a deterministic **StateSync Engine** that restores a person's exact working state—current question, scroll position, focused input and cursor selection, flags, half-typed drafts, and server-authoritative remaining time—across devices, offline periods, and browser crashes.

---

## Key Capabilities

- **Whole-State Reconstruction:** Separates per-field versioned entity state (`entity_fields`) from per-device UI context (`session_snapshots`: route, question index, scroll, focus/cursor, navigator state, drafts).
- **Offline-First Outbox & Crash Recovery:** Edits persist immediately to IndexedDB (`idb`) and queue in a persistent outbox (`opId`, `baseVersion`, `deviceId`, `epoch`, `offlineMs`). A `vite-plugin-pwa` service worker caches the app shell so closing and reopening a tab offline restores the exact assessment state.
- **Server-Owned Time & Offline Budget:** Attempt deadlines are computed server-side (`min(started_at + duration, window_end)`). Clients measure clock offset via `/api/time` for display only. Offline work beyond the per-test budget or grace window is stored, flagged (`LATE_ANSWER_FLAGGED`), excluded from default automated scoring, and surfaced to the recruiter.
- **Cross-Device Resume & Takeover Epochs:** One active device owns an attempt at a time. Resuming elsewhere prompts takeover confirmation, increments `session_epoch`, locks the previous device via Socket.IO (`attempt:superseded`), and prevents duplicate tabs on the same device via `BroadcastChannel`.
- **Per-Field Conflict Policy Registry (`shared/`):**
  - `user-resolves` (candidate details, recruiter test-builder drafts) → 3-way merge screen (`Original · This device · Other device`).
  - `active-device-wins` (attempt answers & flags) → current `session_epoch` takes precedence; stale offline edits are preserved in `conflicts` + `ops_log` with a plain-language explanation.
  - `server-authoritative` (`deadline_at`, `status`, `score`) → server always wins.
- **Recruiter Suite & Audit Timeline:** Lazy-loaded Linear-inspired dashboard with a resumable 4-step test builder, live **Extend** and **End Test** controls, attempts table, and a vertical **Audit Event Timeline** (`STARTED`, `OFFLINE_END`, `TAKEOVER`, `LATE_ANSWER_FLAGGED`, `EXTENDED`, `ENDED`, `SUBMITTED`).
- **Live State Inspector (`Ctrl + .`):** Geist Mono drawer showing live workflow, step, device ID, `session_epoch`, pending outbox queue, measured clock offset, offline allowance, and sync metrics.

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

# 3. Push schema & seed demo data (3 assessments x 10 questions + demo accounts)
npm run db:migrate --workspace=server -- --name init || npx prisma db push --schema=server/prisma/schema.prisma
npm run db:seed

# 4. Run in development (shared watch + Express/Socket.IO server + Vite client)
npm run dev
```
- Client dev server: `http://localhost:5173`
- API + Socket.IO server: `http://localhost:4000`

### Production Single-Service Build
```bash
npm run build
npm run start
```
Serves the built PWA frontend, REST API, and Socket.IO from a single Node process on `PORT` (default `4000`).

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
| In-app snapshot restore (`lastRestoreMs`) | `3 ms – 11 ms` |
| Cold offline reload restore (5 runs: `205, 156, 177, 128, 132 ms`) | `156 ms` median (`115–205 ms`) |
| Delta operation sync latency (`POST /api/ops/batch`) | `6 ms – 8 ms` (online) / `15 ms – 25 ms` (reconcile) |
| Offline-to-online outbox reconciliation + revalidation | `25 ms` flush / `36–41 ms` full reconnect revalidate |
| Session snapshot payload size | `0.55 KB – 0.58 KB` |
| Design QA (Light/Dark WCAG AA, 360/768/1280/200% zoom, console errors) | `0` overflow, `0` console errors |

### UI & Design System Showcase
Visit `/docs/design` in the running app to inspect live tokens, typography, all 7 `StatePill` states, and primitives. Screenshots from the automated QA run are stored in `docs/screenshots/`:
- [Sign-in (Light)](docs/screenshots/01-signin-light.png) · [Sign-in (Dark)](docs/screenshots/02-signin-dark.png)
- [Candidate Home & Resume Card](docs/screenshots/03-candidate-home-resume.png)
- [Attempt Exam Mode (Offline Banner)](docs/screenshots/04-attempt-exam-offline.png)
- [Three-Way Conflict Merge](docs/screenshots/05-three-way-merge.png)
- [Recruiter Assessments](docs/screenshots/06-recruiter-tests.png) · [Audit Event Timeline](docs/screenshots/07-recruiter-timeline.png)
- [State Inspector Drawer](docs/screenshots/08-state-inspector.png) · [Design System Page](docs/screenshots/09-design-system.png)

---

## Third-Party Technologies & Disclosure

- **Frontend:** React 19, TypeScript, Vite, React Router, Zustand, Tailwind CSS, Radix UI primitives, Lucide icons, Sonner, React Hook Form, Zod, `idb`, `vite-plugin-pwa` (Workbox), `@fontsource/geist-sans`, `@fontsource/geist-mono`.
- **Backend & Database:** Node.js, Express 5, Socket.IO, Prisma ORM, PostgreSQL, `jsonwebtoken`, `bcryptjs`, `cors`, `helmet`, `express-rate-limit`.
- **Testing:** Vitest, Playwright.
- **Development Disclosure:** Built from an empty repository starting 1 Dec 2026 with AI-assisted coding and architecture tooling; every module in `shared/`, `server/`, `client/`, and `e2e/` was reviewed, tested, and verified end-to-end.
