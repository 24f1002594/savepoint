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
- **Problem:** In timed online hiring assessments, signal drops, drained batteries, and accidental tab closes erase unsaved short answers, lose question/scroll/flag context, and force candidates to restart or guess if work saved.
- **Why Existing Autosave Fails:** Generic form autosave uses naive last-write-wins overwrites, drops offline edits silently, ignores cross-device ownership collisions, and trusts tampered or skewed client clocks.
- **Target Users:**
  - **Candidates** taking high-stakes timed assessments across unstable networks or multiple devices.
  - **Recruiters** authoring assessments, managing live deadlines, and auditing irregular/offline activity.
- **Mapped Challenge (`SNH-WD-01 StateSync Web`):** One-to-one mapping across UI position, unsaved drafts, workflow stage, selected flags, temporary remaining-time calculations, permissions/active-device ownership, unsubmitted attempts, and navigation state.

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
- **Hosting & Scalability:** Single-process Node + Socket.IO (`0.63 KB` snapshots) with single-transaction deadlock-ordered PostgreSQL advisory locks (`render.yaml` Blueprint ready for Render + PostgreSQL); horizontal multi-node Socket.IO (`@socket.io/redis-adapter`) documented as post-hackathon scale-out path.
- **Performance & Testing:**
  - `3 ms – 8 ms` in-app snapshot restore; `87 – 117 ms` (median `100 ms`) local / `103 ms` live tunnel cold offline reload restore.
  - `100% (5/5)` repeated offline crash recovery rate.
  - `7 ms – 16 ms` delta operation sync & offline reconciliation; `49 ms` live-tunnel reconnect + revalidation.
  - `9/9` shared unit tests, `7/7` server invariant tests, `2/2` client outbox concurrency tests (`18/18`), plus `9/9` Playwright E2E/QA tests across `7` specs passing (`33.2s`, `0` console errors).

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
