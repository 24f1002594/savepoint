import { toast } from 'sonner';
import type {
  ConflictRecordDTO,
  EntityType,
  OpBatchResult,
} from '@savepoint/shared';
import { ApiError, apiFetch, isEffectivelyOnline } from '@/engine/api';
import {
  entityCompositeKey,
  getDB,
  idbDeleteOutbox,
  idbDeleteSnapshot,
  idbGetEntityFields,
  idbGetMeta,
  idbGetOutbox,
  idbPutEntityField,
  idbPutOutbox,
  idbSetMeta,
  type OutboxEntry,
} from '@/engine/store/idb';
import { useEngineStore } from '@/engine/store/useEngineStore';

const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pendingDrafts = new Map<
  string,
  {
    entityType: EntityType;
    entityId: string;
    fieldKey: string;
    value: unknown;
    epoch: number;
  }
>();

const MAX_OPS_PER_BATCH = 25;

let lastOfflineWatermarkMs: number | null = null;
let currentOutageOfflineMs = 0;
let flushingPromise: Promise<void> | null = null;
let reflushRequested = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
const inFlightOpIds = new Set<string>();
let failedHeadOpId: string | null = null;
let consecutiveBatchFailures = 0;
let forceNextBatch503Once = false;

export function armNextBatch503Once() {
  forceNextBatch503Once = true;
}

export function resetOfflineWatermark() {
  lastOfflineWatermarkMs = null;
  currentOutageOfflineMs = 0;
}

export function resetOutboxFailureTracking() {
  failedHeadOpId = null;
  consecutiveBatchFailures = 0;
  forceNextBatch503Once = false;
  inFlightOpIds.clear();
}

export async function refreshOutboxState(): Promise<OutboxEntry[]> {
  try {
    const all = await idbGetOutbox();
    const items = all.filter((entry) => !entry.quarantined);
    useEngineStore.getState().setOutboxItems(items);
    return items;
  } catch {
    return [];
  }
}

export async function hydrateEntitiesFromServer(
  entityType: EntityType,
  entityId: string,
  serverFields: Array<{
    fieldKey: string;
    value: unknown;
    version: number;
    isFlagged?: boolean;
    flagReason?: string | null;
  }>
): Promise<Record<string, { value: unknown; version: number; flagged?: boolean }>> {
  const localOutbox = await idbGetOutbox();
  const pendingKeys = new Set(
    localOutbox
      .filter((o) => o.entityType === entityType && o.entityId === entityId)
      .map((o) => o.fieldKey)
  );

  for (const f of serverFields) {
    // Do not overwrite un-synced local outbox edits
    if (!pendingKeys.has(f.fieldKey)) {
      await idbPutEntityField({
        key: entityCompositeKey(entityType, entityId, f.fieldKey),
        entityType,
        entityId,
        fieldKey: f.fieldKey,
        value: f.value,
        version: f.version,
        flagged: f.isFlagged,
        flagReason: f.flagReason ?? undefined,
        updatedAt: Date.now(),
      });
    }
  }

  const allLocal = await idbGetEntityFields(entityType, entityId);
  const map: Record<string, { value: unknown; version: number; flagged?: boolean }> =
    {};
  for (const item of allLocal) {
    map[item.fieldKey] = {
      value: item.value,
      version: item.version,
      flagged: item.flagged,
    };
  }
  return map;
}

async function commitToOutbox(params: {
  entityType: EntityType;
  entityId: string;
  fieldKey: string;
  value: unknown;
  epoch: number;
}) {
  const store = useEngineStore.getState();
  const compositeKey = entityCompositeKey(
    params.entityType,
    params.entityId,
    params.fieldKey
  );
  const db = await getDB();
  const existing = await db.get('entities', compositeKey);
  const baseVersion = existing?.version ?? 0;

  await idbPutEntityField({
    key: compositeKey,
    entityType: params.entityType,
    entityId: params.entityId,
    fieldKey: params.fieldKey,
    value: params.value,
    version: baseVersion,
    updatedAt: Date.now(),
  });

  // Compute incremental offline delta and running outage total up to this op
  let offlineMs = 0;
  if (!store.online) {
    const now = Date.now();
    const anchor =
      lastOfflineWatermarkMs ?? store.offlineStartedAtMs ?? now;
    offlineMs = Math.max(0, now - anchor);
    lastOfflineWatermarkMs = now;
    currentOutageOfflineMs += offlineMs;
    store.setOfflineTracking({
      offlineUsedMs: store.offlineUsedMs + offlineMs,
    });
  } else {
    lastOfflineWatermarkMs = null;
    currentOutageOfflineMs = 0;
  }

  const existingQueue = await idbGetOutbox();
  // Never coalesce or delete an op that is currently transmitting in an active HTTP request (R12)
  const existingSameField = existingQueue.find(
    (item) =>
      !inFlightOpIds.has(item.opId) &&
      item.entityType === params.entityType &&
      item.entityId === params.entityId &&
      item.fieldKey === params.fieldKey
  );

  // Coalesce repeated offline edits to the same field while preserving the original baseVersion
  // so a single user offline does not self-conflict against their own earlier queued op.
  const entryBaseVersion = existingSameField ? existingSameField.baseVersion : baseVersion;
  const combinedOfflineMs = existingSameField
    ? existingSameField.offlineMs + offlineMs
    : offlineMs;

  if (existingSameField) {
    await idbDeleteOutbox(existingSameField.opId);
  }

  const entry: OutboxEntry = {
    opId: `op_${crypto.randomUUID()}`,
    entityType: params.entityType,
    entityId: params.entityId,
    fieldKey: params.fieldKey,
    value: params.value,
    baseVersion: entryBaseVersion,
    deviceId: store.deviceId,
    epoch: params.epoch,
    offlineMs: combinedOfflineMs,
    offlineTotalAtOpMs: !store.online ? currentOutageOfflineMs : 0,
    clientTs: Date.now(),
    createdAt: Date.now(),
    retryCount: 0,
  };

  await idbPutOutbox(entry);
  await refreshOutboxState();

  if (store.online) {
    void flushOutbox();
  } else {
    store.setSyncState('offline');
  }
}

export function enqueueFieldChange(
  params: {
    entityType: EntityType;
    entityId: string;
    fieldKey: string;
    value: unknown;
    epoch: number;
  },
  immediate = false
) {
  const compositeKey = entityCompositeKey(
    params.entityType,
    params.entityId,
    params.fieldKey
  );
  useEngineStore.getState().setSyncState(
    useEngineStore.getState().online ? 'saving' : 'offline'
  );

  // Persist local crash-recovery copy immediately in IDB
  void getDB().then(async (db) => {
    const existing = await db.get('entities', compositeKey);
    await db.put('entities', {
      key: compositeKey,
      entityType: params.entityType,
      entityId: params.entityId,
      fieldKey: params.fieldKey,
      value: params.value,
      version: existing?.version ?? 0,
      updatedAt: Date.now(),
    });
  });

  const existingTimer = debounceTimers.get(compositeKey);
  if (existingTimer) {
    clearTimeout(existingTimer);
    debounceTimers.delete(compositeKey);
  }

  if (immediate) {
    pendingDrafts.delete(compositeKey);
    void commitToOutbox(params);
    return;
  }

  pendingDrafts.set(compositeKey, params);
  const timer = setTimeout(() => {
    debounceTimers.delete(compositeKey);
    pendingDrafts.delete(compositeKey);
    void commitToOutbox(params);
  }, 300);

  debounceTimers.set(compositeKey, timer);
}

export async function flushPendingDebounces(): Promise<void> {
  const items = Array.from(pendingDrafts.entries());
  for (const [key, draft] of items) {
    const timer = debounceTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      debounceTimers.delete(key);
    }
    pendingDrafts.delete(key);
    await commitToOutbox(draft);
  }
}

export async function refreshConflicts(): Promise<ConflictRecordDTO[]> {
  try {
    if (!isEffectivelyOnline()) {
      const cached = (await idbGetMeta<ConflictRecordDTO[]>('cachedConflicts')) ?? [];
      useEngineStore.getState().setConflicts(cached);
      return cached;
    }
    const data = await apiFetch<{
      conflicts: ConflictRecordDTO[];
      pendingCount: number;
    }>('/api/conflicts');
    await idbSetMeta('cachedConflicts', data.conflicts);
    useEngineStore.getState().setConflicts(data.conflicts);
    return data.conflicts;
  } catch {
    const cached = (await idbGetMeta<ConflictRecordDTO[]>('cachedConflicts')) ?? [];
    useEngineStore.getState().setConflicts(cached);
    return cached;
  }
}

const PENDING_SUBMITS_META_KEY = 'pendingAttemptSubmits';

interface PendingSubmitRecord {
  attemptId: string;
  deviceId: string;
  queuedAt: number;
}

export async function getPendingSubmits(): Promise<PendingSubmitRecord[]> {
  try {
    return (await idbGetMeta<PendingSubmitRecord[]>(PENDING_SUBMITS_META_KEY)) ?? [];
  } catch {
    return [];
  }
}

export async function hasPendingAttemptSubmit(attemptId: string): Promise<boolean> {
  const list = await getPendingSubmits();
  return list.some((s) => s.attemptId === attemptId);
}

export async function queueAttemptSubmit(
  attemptId: string,
  deviceId: string
): Promise<void> {
  const list = await getPendingSubmits();
  if (!list.some((s) => s.attemptId === attemptId)) {
    list.push({ attemptId, deviceId, queuedAt: Date.now() });
    await idbSetMeta(PENDING_SUBMITS_META_KEY, list);
  }
}

async function clearPendingSubmit(attemptId: string): Promise<void> {
  const list = await getPendingSubmits();
  const filtered = list.filter((s) => s.attemptId !== attemptId);
  await idbSetMeta(PENDING_SUBMITS_META_KEY, filtered);
}

async function processPendingSubmits(): Promise<void> {
  const pending = await getPendingSubmits();
  if (pending.length === 0) return;

  for (const item of pending) {
    try {
      await apiFetch(`/api/attempts/${item.attemptId}/submit`, {
        method: 'POST',
        body: JSON.stringify({ deviceId: item.deviceId }),
      });
      await clearPendingSubmit(item.attemptId);
      await idbDeleteSnapshot(`attempt:${item.attemptId}`);
      try {
        await apiFetch(`/api/snapshots?entityId=${encodeURIComponent(item.attemptId)}`, {
          method: 'DELETE',
        });
      } catch {
        // Non-fatal
      }
      toast.success('Queued offline assessment submitted cleanly');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('savepoint:attempt-submitted', {
            detail: { attemptId: item.attemptId },
          })
        );
      }
    } catch (err) {
      // Stop processing if network dropped again; keep remaining intents intact
      if (!isEffectivelyOnline()) break;
      // If server explicitly rejects because attempt was already closed/submitted, clear intent
      if (
        err instanceof Error &&
        /(submitted|closed|ended|not found)/i.test(err.message)
      ) {
        await clearPendingSubmit(item.attemptId);
      }
    }
  }
}

export async function flushOutbox(): Promise<void> {
  if (flushingPromise) {
    reflushRequested = true;
    return flushingPromise;
  }

  flushingPromise = (async () => {
    do {
      reflushRequested = false;

      while (true) {
        const store = useEngineStore.getState();
        if (!store.online) {
          store.setSyncState('offline');
          return;
        }

        const queue = await refreshOutboxState();
        if (queue.length === 0) {
          failedHeadOpId = null;
          consecutiveBatchFailures = 0;
          await processPendingSubmits();
          const hasRejections =
            Object.keys(useEngineStore.getState().rejectedOps).length > 0;
          store.setSyncState(
            hasRejections
              ? 'error'
              : store.pendingConflictsCount > 0
                ? 'needs_attention'
                : 'saved'
          );
          break;
        }

        if (retryTimer) {
          clearTimeout(retryTimer);
          retryTimer = null;
        }

        store.setSyncState('syncing');
        const singleOpMode = consecutiveBatchFailures >= 3;
        const chunk = queue.slice(0, singleOpMode ? 1 : MAX_OPS_PER_BATCH);
        const headId = chunk[0]?.opId ?? null;

        for (const op of chunk) inFlightOpIds.add(op.opId);
        const startedAt = performance.now();

        try {
          const payloadOps = chunk.map(
            ({ createdAt: _c, retryCount: _r, quarantined: _q, ...syncOp }) => syncOp
          );

          const batchPath = forceNextBatch503Once
            ? '/api/ops/batch?__demoForce503=1'
            : '/api/ops/batch';
          forceNextBatch503Once = false;

          const response = await apiFetch<{
            results: OpBatchResult[];
            serverTime: string;
          }>(batchPath, {
            method: 'POST',
            body: JSON.stringify({ ops: payloadOps }),
          });

          const elapsedMs = Math.round(performance.now() - startedAt);
          store.setMetric('lastOpLatencyMs', elapsedMs);
          if (chunk.some((q) => q.offlineMs > 0)) {
            store.setMetric('lastReconcileMs', elapsedMs);
          }

          failedHeadOpId = null;
          consecutiveBatchFailures = 0;

          const db = await getDB();
          let sawConflict = false;
          let mergedCount = 0;
          let autoMergedStaleCount = 0;
          let supersededCount = 0;
          let userConflictsCount = 0;
          const reconciledEntityIds = new Set<string>();
          const wasOfflineBatch = chunk.some((q) => q.offlineMs > 0);
          const appliedVersionsByField = new Map<string, number>();

          for (const res of response.results) {
            const queuedOp = chunk.find((q) => q.opId === res.opId);
            if (!queuedOp) continue;

            const key = entityCompositeKey(
              res.entityType,
              res.entityId,
              res.fieldKey
            );

            if (res.status === 'APPLIED' || res.status === 'DUPLICATE') {
              useEngineStore.getState().clearRejectedOp(res.fieldKey);
              appliedVersionsByField.set(key, res.appliedVersion);
              if (res.status === 'APPLIED' && res.entityType === 'attempt') {
                mergedCount += 1;
                reconciledEntityIds.add(res.entityId);
                if (res.reason?.toLowerCase().includes('earlier session')) {
                  autoMergedStaleCount += 1;
                }
              }
              const existing = await db.get('entities', key);
              await db.put('entities', {
                key,
                entityType: res.entityType,
                entityId: res.entityId,
                fieldKey: res.fieldKey,
                value: existing?.value ?? queuedOp.value,
                version: res.appliedVersion,
                flagged: res.flagged,
                flagReason: res.reason,
                updatedAt: Date.now(),
              });
              await idbDeleteOutbox(res.opId);
            } else if (res.status === 'CONFLICT') {
              sawConflict = true;
              reconciledEntityIds.add(res.entityId);
              if (res.policy === 'active-device-wins') {
                supersededCount += 1;
                await db.put('entities', {
                  key,
                  entityType: res.entityType,
                  entityId: res.entityId,
                  fieldKey: res.fieldKey,
                  value: res.serverValue,
                  version: res.appliedVersion,
                  updatedAt: Date.now(),
                });
              } else if (res.policy === 'user-resolves') {
                userConflictsCount += 1;
              }
              await idbDeleteOutbox(res.opId);
            } else if (res.status === 'REJECTED') {
              const reason = res.reason ?? 'Rejected by server.';
              useEngineStore
                .getState()
                .setRejectedOp(res.fieldKey, res.entityId, reason);
              if (typeof window !== 'undefined') {
                toast.error(`Answer not saved: ${reason}`);
              }
              await idbDeleteOutbox(res.opId);
            }
          }

          // Advance baseVersion on any newer post-flight outbox entries for fields just committed
          if (appliedVersionsByField.size > 0) {
            const latestQueue = await idbGetOutbox();
            for (const pending of latestQueue) {
              const key = entityCompositeKey(
                pending.entityType,
                pending.entityId,
                pending.fieldKey
              );
              const committedVer = appliedVersionsByField.get(key);
              if (committedVer !== undefined && pending.baseVersion < committedVer) {
                await idbPutOutbox({ ...pending, baseVersion: committedVer });
              }
            }
          }

          const shouldShowReconcileSummary =
            supersededCount > 0 ||
            autoMergedStaleCount > 0 ||
            userConflictsCount > 0 ||
            (wasOfflineBatch && mergedCount > 0);

          if (shouldShowReconcileSummary && typeof window !== 'undefined') {
            const parts: string[] = [];
            if (
              mergedCount > 0 &&
              (wasOfflineBatch || autoMergedStaleCount > 0 || supersededCount > 0)
            ) {
              parts.push(
                `${mergedCount} offline ${mergedCount === 1 ? 'answer' : 'answers'} ${autoMergedStaleCount > 0 ? 'merged' : 'synced'}`
              );
            }
            if (supersededCount > 0) {
              parts.push(
                `${supersededCount} replaced by a newer answer from the active session`
              );
            }
            if (userConflictsCount > 0) {
              parts.push(
                `${userConflictsCount} ${userConflictsCount === 1 ? 'conflict needs' : 'conflicts need'} review`
              );
            }
            const summary = parts.join(' · ') || 'Offline edits reconciled cleanly';
            toast.info(summary);
            window.dispatchEvent(
              new CustomEvent('savepoint:reconcile-summary', {
                detail: {
                  summary,
                  entityIds: Array.from(reconciledEntityIds),
                  hasConflicts: supersededCount > 0 || userConflictsCount > 0,
                },
              })
            );
          }

          await refreshOutboxState();
          if (sawConflict) {
            await refreshConflicts();
          }

          const latestState = useEngineStore.getState();
          latestState.setLastSyncAt(Date.now());
          // Continue chunk loop if more ops remain in IDB
        } catch (err) {
          for (const op of chunk) inFlightOpIds.delete(op.opId);
          reflushRequested = false;

          if (!navigator.onLine) {
            store.setOnline(false);
            store.setSyncState('offline');
            return;
          }

          const httpStatus = err instanceof ApiError ? err.status : 0;
          const isPermanentClientError =
            httpStatus >= 400 &&
            httpStatus < 500 &&
            httpStatus !== 401 &&
            httpStatus !== 408 &&
            httpStatus !== 429;

          const friendlyMsg = isPermanentClientError
            ? (err instanceof ApiError ? err.message : 'Change could not be accepted by the server.')
            : 'Something went wrong while syncing. Your changes stay saved locally and will retry.';

          consecutiveBatchFailures =
            failedHeadOpId === headId ? consecutiveBatchFailures + 1 : 1;
          failedHeadOpId = headId;

          const isPermanentIsolation =
            singleOpMode &&
            chunk.length === 1 &&
            consecutiveBatchFailures >= 4 &&
            isPermanentClientError;
          const isFiveXxQuarantine =
            singleOpMode &&
            chunk.length === 1 &&
            consecutiveBatchFailures >= 6 &&
            !isPermanentClientError;

          // Isolate permanent 4xx poison ops after 3+1 tries, or quarantine single-op 5xx poison pills after 6 tries without deleting them
          if (isPermanentIsolation || isFiveXxQuarantine) {
            const badOp = chunk[0];
            useEngineStore
              .getState()
              .setRejectedOp(badOp.fieldKey, badOp.entityId, friendlyMsg);
            if (typeof window !== 'undefined') {
              toast.error(`Answer not saved: ${friendlyMsg}`);
            }
            if (isFiveXxQuarantine) {
              await idbPutOutbox({
                ...badOp,
                retryCount: consecutiveBatchFailures,
                quarantined: true,
              });
            } else {
              await idbDeleteOutbox(badOp.opId);
            }
            await refreshOutboxState();
            failedHeadOpId = null;
            consecutiveBatchFailures = 0;
            continue;
          }

          store.setSyncState('error', friendlyMsg);
          const backoffMs = Math.min(15_000, 4000 * consecutiveBatchFailures);
          retryTimer = setTimeout(() => {
            void flushOutbox();
          }, backoffMs);
          return;
        } finally {
          for (const op of chunk) inFlightOpIds.delete(op.opId);
        }
      }
    } while (reflushRequested && useEngineStore.getState().online);
  })().finally(() => {
    flushingPromise = null;
  });

  return flushingPromise;
}
