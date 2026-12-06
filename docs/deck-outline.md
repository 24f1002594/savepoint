# SavePoint — Presentation Deck Content (Organizer Format)

Use these 5 structured sections directly when building your Google Slides / PowerPoint deck.

---

## Slide 1 · Basic Information
- **Project Title:** SavePoint — *Assessments that never lose your place.*
- **Track & Challenge:** Web Development · `SNH-WD-01 (StateSync Web)`
- **Participant Name:** Ravi Kumar K
- **Registration / Project ID:** `SNH-7P6PKZ8J` (Issued 28 Nov 2026)
- **Live Demo URL (session tunnel) & Repo:** `https://already-perception-parish-mineral.trycloudflare.com` (`/demo` simulator · local `http://localhost:4000` · demo accounts in `README.md`)

---

## Slide 2 · Problem & Context
- **Problem:** Across timed workflows (assessments, multi-step builders, intake forms), signal drops, drained batteries, and accidental tab closes erase unsaved edits, lose UI position/context, and force users to restart or guess if work saved.
- **Why Existing Autosave Fails:** Generic form autosave uses naive last-write-wins overwrites, drops offline edits silently, ignores cross-device ownership collisions, and trusts tampered or skewed client clocks.
- **One Engine, Three Host Workflows:** SavePoint applies **one StateSync engine** across **(1) Candidate Timed Assessments** (`/attempt/:id`), **(2) Candidate Pre-Test Details Form** (`/pretest/:testId`), and **(3) Recruiter 4-Step Test Builder** (`/recruiter/builder`).
- **Mapped WD-01 Challenge (`8 State Types → SavePoint Concrete Mechanisms`):**
  1. **UI position:** Current question index / builder step, `viewStyle` (`paged`/`list`), `scrollY`, focused input + cursor selection (`session_snapshots.uiState`).
  2. **Unsaved work:** Offline `SHORT_TEXT`, `INTEGER`, choice, and `question.<uid>` builder drafts buffered in IndexedDB + outbox.
  3. **Workflow stage:** `pre_test` -> `IN_PROGRESS` (question/review) -> `SUBMITTED`/`EXPIRED`, and builder steps `1–4`.
  4. **Selected components:** Navigator drawer open state, active tab (`question`/`review`), flagged questions, home filter tab.
  5. **Temporary calculations:** Live word count (`minWords`/`maxWords`), client clock offset (`clockOffsetMs`), running `offlineUsedMs` allowance gauge.
  6. **Navigation state:** Active route, step index, resume card cross-device continuation CTA (`resume-card`).
  7. **Permissions:** Role (`CANDIDATE`/`RECRUITER`) + exclusive attempt session epoch lock (`activeDeviceId`, `sessionEpoch`, `BroadcastChannel` tab guard).
  8. **Partially completed actions:** Persistent offline outbox batches (chunked 25 ops/request), queued offline attempt submission (`pendingAttemptSubmits`), pending 3-way conflicts.

---

## Slide 3 · Solution Overview & Architecture
- **Core Idea:** Separate **per-field versioned entity state** (`entity_fields`) from **per-device session context** (`session_snapshots`), coordinated by a shared conflict-policy registry (`shared/`).
- **Workflow / Architecture (`docs/architecture.md`):**
  1. Edits update Zustand + IndexedDB immediately (`~300 ms` debounce for text, immediate for MCQ/flags) and queue an idempotent operation (`opId`, `baseVersion`, `deviceId`, `epoch`, `offlineMs`) in the persistent outbox.
  2. Online flush (`POST /api/ops/batch`) evaluates conflict policy & timing/offline budget on the server and pushes updates via Socket.IO (`op:applied`).
  3. Cross-device resume restores UI position, drafts, scroll, focus, and flags from snapshot, then revalidates with the server (`ok`, `deadline_changed`, `attempt_closed`, `superseded`, `test_unavailable`).
- **Built During Hackathon (1 Dec 2026 onward):** Complete monorepo (`shared/`, `server/`, `client/`, `e2e/`), StateSync engine, Prisma PostgreSQL schema, Candidate & Recruiter apps, State Inspector, Vitest + Playwright two-device E2E tests.

---

## Slide 4 · Web Development Technical Checklist
- **Workflow:** `Frontend (React + IndexedDB + PWA)` → `Backend (Express + Socket.IO + Shared Policy)` → `Database (PostgreSQL + Prisma)`
- **Frontend:** React 19, TypeScript, Vite, React Router, Zustand, Tailwind CSS + Radix UI/shadcn primitives, Geist Sans & Mono, `idb`, `vite-plugin-pwa`, lazy-loaded recruiter suite.
- **Backend:** Node.js + Express 5 + Socket.IO; stateless REST API; single Node service serving API, sockets, and built static PWA; server-only MCQ grading (answer key never leaves server).
- **Database:** PostgreSQL (Neon-ready) with Prisma ORM; 12 models (`User`, `Device`, `Test`, `Question`, `MediaAsset`, `Attempt`, `EntityField`, `AttemptEvent`, `OpsLog`, `Conflict`, `RefreshSession`, `SessionSnapshot`) + targeted indexes.
- **APIs & Third-Party Disclosure:** Self-contained REST + Socket.IO; zero external LLM/paid API dependencies; third-party OSS libraries disclosed in `README.md`.
- **Auth & Authorization:** JWT in memory + rotating `HttpOnly` refresh cookie (`RefreshSession`), signed `savepoint_media` cookies, `bcrypt` password hashing, `CANDIDATE` / `RECRUITER` role middleware, `express-rate-limit` on auth/writes.
- **Hosting & Scalability:** Single-process Node + Socket.IO (`0.64 KB` snapshots) with single-transaction deadlock-ordered PostgreSQL advisory locks (`SAVEPOINT`-isolated ops, `render.yaml` Blueprint ready for Render + PostgreSQL); horizontal multi-node Socket.IO (`@socket.io/redis-adapter`) documented as post-hackathon scale-out path.
- **Performance & Testing:**
  - `3 ms – 11 ms` in-app snapshot restore; `83 – 91 ms` (median `85 ms`) local / `107 ms` live tunnel cold offline reload restore.
  - `100% (5/5)` repeated offline crash recovery rate.
  - `8 ms – 17 ms` delta operation sync & offline reconciliation; `51 ms` live-tunnel reconnect + revalidation.
  - `10/10` shared unit tests, `7/7` server invariant tests, `5/5` client outbox concurrency tests (`22/22`), `9/9` Playwright E2E specs (`36.5s`, `0` console errors, `0` overflow at `360px`/`768px`/`1280px`), and Lighthouse `100/100/100/100` (Perf/A11y/Best Practices/SEO).
- **Links:** GitHub Repo (`https://github.com/24f1002594/savepoint`), Playwright screenshots (`docs/screenshots/*.png`), Render Blueprint (`render.yaml`).

---

## Slide 5 · Impact & Demo Summary
- **Differentiators:**
  - Whole-context restoration (not just field values—also question, scroll, focus/cursor, flags).
  - Explicit per-field policies (`user-resolves` 3-way merge vs `active-device-wins` epochs vs `server-authoritative` deadlines/scores).
  - Honest positioning: server-owned time + capped offline budget (`10 min`) + flagged late/over-budget answers visible in the Recruiter **Audit Event Timeline**.
- **What Judges Should Notice in the 5-Scene Demo:**
  1. Offline continuity & remaining offline allowance bar (`StatePill`).
  2. Seamless phone-to-PC **Resume Card** & explicit takeover epoch lock.
  3. Stale device returning online reconciles cleanly and records `TAKEOVER` + `OFFLINE_END` in the timeline.
  4. Recruiter live `+15m` extend & immediate end test preserving saved answers.
  5. Tab close offline → instant crash recovery + live **State Inspector (`Ctrl + .`)**.
