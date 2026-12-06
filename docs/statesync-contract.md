# SavePoint — StateSync Engine Contract

`SavePoint` separates **per-field entity synchronization** (`shared/` + `outbox.ts` + `ops.routes.ts`) from **per-device UI context restoration** (`snapshots.ts` + `snapshots.routes.ts`). Any host workflow plugged into the engine follows the contract below.

---

## 1. What a Host Workflow Must Supply

| Requirement | Concrete Shape |
|---|---|
| **Entity Type & Field Keys** | Register deterministic keys in `shared/src/registry.ts` (e.g., `candidate_details.<field>`, `attempt:answer.<qId>`, `attempt:flag.<qId>`, `test_draft.question.<uid>`). |
| **Conflict Policy per Key** | Assign each field key pattern to `user-resolves` (3-way merge), `active-device-wins` (epoch priority), or `server-authoritative`. |
| **Snapshot Producer / Consumer** | Define workflow route/step/UI context fields (`step`, `scrollY`, `focusedField`, `cursorStart`, `cursorEnd`, `activeTab`, `viewStyle`, `filter`) for `saveSnapshot()` and hydration via `resolveLatestSnapshot()`. |
| **Server Revalidation Endpoint** | Validate resumed snapshots against server truth (`ok`, `deadline_changed`, `superseded`, `attempt_closed`, `test_unavailable`) before unlocking mutating controls. |
| **Validation & Ownership Hook** | Implement `validateFieldOp` and entity-level authorization inside the `SAVEPOINT`-isolated batch transaction in `ops.routes.ts`. |

---

## 2. What the StateSync Engine Guarantees

1. **Idempotent Delivery (`opId`):** Replaying any `SyncOp` with an already-committed `opId` returns `DUPLICATE` with the original `appliedVersion` and performs zero duplicate state mutations.
2. **Monotonic Field Versions:** Every committed write atomically increments `entity_fields.version` under sorted `pg_advisory_xact_lock` keys, eliminating concurrent deadlocks.
3. **Policy-Driven Conflict Determinism:** Stale epochs never overwrite `active-device-wins` fields touched in the current `session_epoch`; untouched stale fields auto-merge safely; `user-resolves` collisions preserve original/local/remote values for explicit resolution.
4. **Resilient Batch & Poison-Pill Isolation:** Clients flush in 25-op chunks; server ops run inside per-op Postgres `SAVEPOINT` boundaries; non-transient single-op faults return `REJECTED` without blocking subsequent ops; transient `5xx`/`408`/`429` preserve IndexedDB queues (quarantining only persistent `>= 6` single-op failures without deletion).
5. **Server Authority Over Time & Secrets:** Deadlines (`min(startedAt + duration, windowEnd)`), offline budgets (`offlineBudgetSec`), grading keys, and audit logs (`ops_log`, `attempt_events`) stay strictly server-owned.
