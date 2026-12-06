# SavePoint — System Architecture

## High-Level Flow

```mermaid
flowchart LR
  subgraph Client["Client (React + Vite + PWA)"]
    UI["UI Layer (Exam Mode / Home / Recruiter)"]
    Z["Zustand Store"]
    IDB["IndexedDB (entities, outbox, snapshots, meta)"]
    SW["Service Worker (App Shell)"]
    CLK["Clock Offset Tracker"]
    UI --> Z
    Z <--> IDB
    SW -. caches .-> UI
    CLK --> UI
  end

  subgraph Server["Single Node Service (Express + Socket.IO)"]
    API["REST API (/api/*)"]
    SIO["Socket.IO Push"]
    POL["Shared Policy Registry (shared/)"]
    SCORE["Server-Only Grading & Deadlines"]
    API --> POL
    API --> SCORE
    API --> SIO
  end

  subgraph DB["PostgreSQL (Neon / Prisma)"]
    EF["entity_fields (per-field versions)"]
    OL["ops_log (idempotent opId)"]
    SS["session_snapshots"]
    AT["attempts & attempt_events"]
    CF["conflicts"]
  end

  IDB -->|"POST /api/ops/batch"| API
  SIO -->|"op:applied, attempt:superseded, test:extended, test:ended"| Z
  API --> DB
```

## Operation Lifecycle & Conflict Policies

1. **Local durability first:** User edits update Zustand immediately and write to IndexedDB (`~300 ms` debounce for text, immediate for MCQ/flags) for crash recovery.
2. **Idempotent outbox:** Each operation is queued with `{ opId, entityType, entityId, fieldKey, value, baseVersion, deviceId, epoch, offlineMs }`.
3. **Policy evaluation (`shared/src/registry.ts`):**
   - `candidate_details.*`, `test_draft.*` → `user-resolves` (three-way merge UI).
   - `attempt.answer.*`, `attempt.flag.*` → `active-device-wins` (current `session_epoch` takes precedence; stale-epoch ops preserved in `conflicts` + `ops_log`).
   - `attempt.deadline_at`, `attempt.status`, `attempt.score` → `server-authoritative`.
4. **Single-process architecture & post-hackathon scale-out path:** The app currently runs as a single Node/Express + Socket.IO service with in-memory presence/rate-limit state against Neon PostgreSQL. Because REST endpoints, JWT auth, and PostgreSQL advisory locks (`pg_advisory_xact_lock`) are already DB-backed/stateless, horizontal scale-out across multiple Node instances post-hackathon requires attaching `@socket.io/redis-adapter` for `user:<id>` and `attempt:<id>` rooms plus a shared Redis rate-limit/presence store.
