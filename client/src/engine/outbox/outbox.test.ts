import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntityType, OpBatchResult, SyncOp } from '@savepoint/shared';

interface StoredField {
  key: string;
  entityType: EntityType;
  entityId: string;
  fieldKey: string;
  value: unknown;
  version: number;
  flagged?: boolean;
  flagReason?: string;
  updatedAt: number;
}

interface MockOutboxEntry extends SyncOp {
  createdAt: number;
  retryCount: number;
  quarantined?: boolean;
}

const entitiesStore = new Map<string, StoredField>();
const outboxStore = new Map<string, MockOutboxEntry>();
const metaStore = new Map<string, unknown>();

const apiFetchMock = vi.fn();

vi.stubGlobal('navigator', { onLine: true });

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('@/engine/clock/clock', () => ({
  getDeviceId: () => 'dev-outbox-test',
  getDeviceLabel: () => 'Unit Test Browser',
}));

class MockApiError extends Error {
  status: number;
  data?: unknown;
  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

vi.mock('@/engine/api', () => ({
  ApiError: MockApiError,
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
  isEffectivelyOnline: () => true,
}));

vi.mock('@/engine/store/idb', () => ({
  entityCompositeKey: (entityType: EntityType, entityId: string, fieldKey: string) =>
    `${entityType}:${entityId}:${fieldKey}`,
  getDB: async () => ({
    get: async (_storeName: string, key: string) => entitiesStore.get(key),
    put: async (_storeName: string, val: StoredField) => {
      entitiesStore.set(val.key, val);
      return val.key;
    },
  }),
  idbPutEntityField: async (entry: StoredField) => {
    entitiesStore.set(entry.key, entry);
  },
  idbGetEntityFields: async (entityType: EntityType, entityId: string) =>
    Array.from(entitiesStore.values()).filter(
      (f) => f.entityType === entityType && f.entityId === entityId
    ),
  idbPutOutbox: async (entry: MockOutboxEntry) => {
    outboxStore.set(entry.opId, entry);
  },
  idbGetOutbox: async () =>
    Array.from(outboxStore.values()).sort((a, b) => a.createdAt - b.createdAt),
  idbDeleteOutbox: async (opId: string) => {
    outboxStore.delete(opId);
  },
  idbDeleteSnapshot: async () => {},
  idbGetMeta: async <T>(key: string) => metaStore.get(key) as T | undefined,
  idbSetMeta: async (key: string, val: unknown) => {
    metaStore.set(key, val);
  },
}));

describe('Client Outbox Engine', () => {
  beforeEach(async () => {
    entitiesStore.clear();
    outboxStore.clear();
    metaStore.clear();
    apiFetchMock.mockReset();
    const { useEngineStore } = await import('@/engine/store/useEngineStore');
    const { resetOfflineWatermark, resetOutboxFailureTracking } = await import('./outbox');
    resetOfflineWatermark();
    resetOutboxFailureTracking();
    useEngineStore.setState({
      online: true,
      syncState: 'saved',
      outboxItems: [],
      offlineStartedAtMs: null,
      offlineUsedMs: 0,
      pendingConflictsCount: 0,
      conflicts: [],
      rejectedOps: {},
    });
  });

  it('coalesces repeated offline edits to the same field while preserving baseVersion', async () => {
    const { useEngineStore } = await import('@/engine/store/useEngineStore');
    const { enqueueFieldChange, refreshOutboxState } = await import('./outbox');

    // Seed initial synced version = 3
    entitiesStore.set('candidate_details:u1:college', {
      key: 'candidate_details:u1:college',
      entityType: 'candidate_details',
      entityId: 'u1',
      fieldKey: 'college',
      value: 'NIT Trichy',
      version: 3,
      updatedAt: Date.now(),
    });

    useEngineStore.getState().setOnline(false);

    enqueueFieldChange(
      {
        entityType: 'candidate_details',
        entityId: 'u1',
        fieldKey: 'college',
        value: 'IIT Madras',
        epoch: 1,
      },
      true
    );
    await new Promise((r) => setTimeout(r, 15));

    enqueueFieldChange(
      {
        entityType: 'candidate_details',
        entityId: 'u1',
        fieldKey: 'college',
        value: 'IIT Bombay',
        epoch: 1,
      },
      true
    );
    await new Promise((r) => setTimeout(r, 15));

    const queue = await refreshOutboxState();
    expect(queue).toHaveLength(1);
    expect(queue[0].baseVersion).toBe(3);
    expect(queue[0].value).toBe('IIT Bombay');
    expect(entitiesStore.get('candidate_details:u1:college')?.value).toBe('IIT Bombay');
  });

  it('automatically re-flushes ops queued while an earlier flush is still in flight', async () => {
    const { useEngineStore } = await import('@/engine/store/useEngineStore');
    const { enqueueFieldChange, flushOutbox, refreshOutboxState } = await import('./outbox');

    let resolveFirstBatch!: (val: { results: OpBatchResult[]; serverTime: string }) => void;
    let callCount = 0;

    apiFetchMock.mockImplementation((url: string, opts?: RequestInit) => {
      if (url !== '/api/ops/batch') {
        return Promise.resolve({});
      }
      callCount += 1;
      const body = JSON.parse(String(opts?.body ?? '{}')) as { ops: SyncOp[] };
      if (callCount === 1) {
        return new Promise((resolve) => {
          resolveFirstBatch = resolve;
        });
      }
      return Promise.resolve({
        results: body.ops.map((op) => ({
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          fieldKey: op.fieldKey,
          status: 'APPLIED' as const,
          appliedVersion: op.baseVersion + 1,
        })),
        serverTime: new Date().toISOString(),
      });
    });

    // Put first op in queue and start flush
    enqueueFieldChange(
      {
        entityType: 'attempt',
        entityId: 'att-1',
        fieldKey: 'answer.q1',
        value: 'Option A',
        epoch: 1,
      },
      true
    );
    await new Promise((r) => setTimeout(r, 10));

    // While first /api/ops/batch request is still pending, enqueue a second op
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    enqueueFieldChange(
      {
        entityType: 'attempt',
        entityId: 'att-1',
        fieldKey: 'answer.q2',
        value: 'Option B',
        epoch: 1,
      },
      true
    );
    await new Promise((r) => setTimeout(r, 10));

    // Resolve the first batch -> do-while loop must automatically flush q2 immediately
    const firstOp = Array.from(outboxStore.values()).find((o) => o.fieldKey === 'answer.q1')!;
    resolveFirstBatch({
      results: [
        {
          opId: firstOp.opId,
          entityType: 'attempt',
          entityId: 'att-1',
          fieldKey: 'answer.q1',
          status: 'APPLIED',
          appliedVersion: 1,
        },
      ],
      serverTime: new Date().toISOString(),
    });

    await flushOutbox();
    await new Promise((r) => setTimeout(r, 15));

    const remaining = await refreshOutboxState();
    expect(callCount).toBe(2);
    expect(remaining).toHaveLength(0);
    expect(useEngineStore.getState().syncState).toBe('saved');
  });

  it('tracks REJECTED ops in store without showing saved, and clears rejection on subsequent APPLIED edit', async () => {
    const { useEngineStore } = await import('@/engine/store/useEngineStore');
    const { enqueueFieldChange, flushOutbox } = await import('./outbox');

    let rejectNext = true;
    apiFetchMock.mockImplementation((url: string, opts?: RequestInit) => {
      if (url !== '/api/ops/batch') return Promise.resolve({});
      const body = JSON.parse(String(opts?.body ?? '{}')) as { ops: SyncOp[] };
      return Promise.resolve({
        results: body.ops.map((op) =>
          rejectNext
            ? {
                opId: op.opId,
                entityType: op.entityType,
                entityId: op.entityId,
                fieldKey: op.fieldKey,
                status: 'REJECTED' as const,
                appliedVersion: 0,
                reason: 'Answer exceeds maximum 120 word limit.',
              }
            : {
                opId: op.opId,
                entityType: op.entityType,
                entityId: op.entityId,
                fieldKey: op.fieldKey,
                status: 'APPLIED' as const,
                appliedVersion: 1,
              }
        ),
        serverTime: new Date().toISOString(),
      });
    });

    enqueueFieldChange(
      {
        entityType: 'attempt',
        entityId: 'att-r2',
        fieldKey: 'answer.q7',
        value: 'Over-limit draft',
        epoch: 1,
      },
      true
    );
    await new Promise((r) => setTimeout(r, 15));
    await flushOutbox();

    expect(useEngineStore.getState().rejectedOps['answer.q7']?.reason).toContain('120 word');
    expect(useEngineStore.getState().syncState).toBe('error');

    rejectNext = false;
    enqueueFieldChange(
      {
        entityType: 'attempt',
        entityId: 'att-r2',
        fieldKey: 'answer.q7',
        value: 'Concise valid draft',
        epoch: 1,
      },
      true
    );
    await new Promise((r) => setTimeout(r, 15));
    await flushOutbox();

    expect(useEngineStore.getState().rejectedOps['answer.q7']).toBeUndefined();
    expect(useEngineStore.getState().syncState).toBe('saved');
  });

  it('chunks 60 queued ops into 3 sequential batches of 25, 25, 10 and isolates a failing op after 3 failures', async () => {
    const { useEngineStore } = await import('@/engine/store/useEngineStore');
    const { enqueueFieldChange, flushOutbox, refreshOutboxState } = await import('./outbox');

    const batchSizes: number[] = [];
    apiFetchMock.mockImplementation((url: string, opts?: RequestInit) => {
      if (url !== '/api/ops/batch') return Promise.resolve({});
      const body = JSON.parse(String(opts?.body ?? '{}')) as { ops: SyncOp[] };
      batchSizes.push(body.ops.length);
      return Promise.resolve({
        results: body.ops.map((op) => ({
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          fieldKey: op.fieldKey,
          status: 'APPLIED' as const,
          appliedVersion: op.baseVersion + 1,
        })),
        serverTime: new Date().toISOString(),
      });
    });

    useEngineStore.getState().setOnline(false);
    for (let i = 1; i <= 60; i += 1) {
      enqueueFieldChange(
        {
          entityType: 'attempt',
          entityId: 'att-batch',
          fieldKey: `answer.q${i}`,
          value: `Val ${i}`,
          epoch: 1,
        },
        true
      );
    }
    await new Promise((r) => setTimeout(r, 40));
    expect(await refreshOutboxState()).toHaveLength(60);

    useEngineStore.getState().setOnline(true);
    await flushOutbox();

    expect(batchSizes).toEqual([25, 25, 10]);
    expect(await refreshOutboxState()).toHaveLength(0);
    expect(useEngineStore.getState().syncState).toBe('saved');

    // First test transient 503 server/DB errors across 4 consecutive retries: NEVER deletes queued ops
    let serverDown = true;
    apiFetchMock.mockImplementation((url: string, opts?: RequestInit) => {
      if (url !== '/api/ops/batch') return Promise.resolve({});
      if (serverDown) {
        return Promise.reject(
          new MockApiError(503, 'Something went wrong. Please try again.')
        );
      }
      const body = JSON.parse(String(opts?.body ?? '{}')) as { ops: SyncOp[] };
      return Promise.resolve({
        results: body.ops.map((op) => ({
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          fieldKey: op.fieldKey,
          status: 'APPLIED' as const,
          appliedVersion: op.baseVersion + 1,
        })),
        serverTime: new Date().toISOString(),
      });
    });

    useEngineStore.getState().setOnline(false);
    enqueueFieldChange(
      { entityType: 'attempt', entityId: 'att-503', fieldKey: 'answer.q1', value: 'Saved offline', epoch: 1 },
      true
    );
    await new Promise((r) => setTimeout(r, 15));

    useEngineStore.getState().setOnline(true);
    await flushOutbox();
    await flushOutbox();
    await flushOutbox();
    await flushOutbox();
    await flushOutbox();

    // Must still remain in outbox after 5 transient 503 errors with friendly non-technical message
    expect(await refreshOutboxState()).toHaveLength(1);
    expect(useEngineStore.getState().lastError).toBe(
      'Something went wrong while syncing. Your changes stay saved locally and will retry.'
    );

    // Server recovers -> op flushes cleanly with zero data loss
    serverDown = false;
    await flushOutbox();
    expect(await refreshOutboxState()).toHaveLength(0);
    expect(entitiesStore.get('attempt:att-503:answer.q1')?.value).toBe('Saved offline');

    // Now test permanent 4xx single-op isolation fallback
    apiFetchMock.mockImplementation((url: string, opts?: RequestInit) => {
      if (url !== '/api/ops/batch') return Promise.resolve({});
      const body = JSON.parse(String(opts?.body ?? '{}')) as { ops: SyncOp[] };
      if (body.ops.some((op) => op.fieldKey === 'answer.poison')) {
        return Promise.reject(new MockApiError(400, 'Invalid question answer payload.'));
      }
      return Promise.resolve({
        results: body.ops.map((op) => ({
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          fieldKey: op.fieldKey,
          status: 'APPLIED' as const,
          appliedVersion: op.baseVersion + 1,
        })),
        serverTime: new Date().toISOString(),
      });
    });

    useEngineStore.getState().setOnline(false);
    enqueueFieldChange(
      { entityType: 'attempt', entityId: 'att-iso', fieldKey: 'answer.poison', value: 'bad', epoch: 1 },
      true
    );
    await new Promise((r) => setTimeout(r, 10));
    enqueueFieldChange(
      { entityType: 'attempt', entityId: 'att-iso', fieldKey: 'answer.healthy', value: 'good', epoch: 1 },
      true
    );
    await new Promise((r) => setTimeout(r, 15));

    useEngineStore.getState().setOnline(true);
    // Fail 1, 2, 3 -> switches to single-op mode, 4th call isolates permanent 400 poison op & flushes healthy op cleanly
    await flushOutbox();
    await flushOutbox();
    await flushOutbox();
    await flushOutbox();

    expect(await refreshOutboxState()).toHaveLength(0);
    expect(useEngineStore.getState().rejectedOps['answer.poison']).toBeDefined();
    expect(entitiesStore.get('attempt:att-iso:answer.healthy')?.version).toBe(1);
  });

  it('does not delete an in-flight op during same-field coalescing and advances post-flight baseVersion', async () => {
    const { enqueueFieldChange, flushOutbox, refreshOutboxState } = await import('./outbox');

    let releaseFirst!: (v: { results: OpBatchResult[]; serverTime: string }) => void;
    const sentOps: SyncOp[][] = [];

    apiFetchMock.mockImplementation((url: string, opts?: RequestInit) => {
      if (url !== '/api/ops/batch') return Promise.resolve({});
      const body = JSON.parse(String(opts?.body ?? '{}')) as { ops: SyncOp[] };
      sentOps.push(body.ops);
      if (sentOps.length === 1) {
        return new Promise((resolve) => {
          releaseFirst = resolve;
        });
      }
      return Promise.resolve({
        results: body.ops.map((op) => ({
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          fieldKey: op.fieldKey,
          status: 'APPLIED' as const,
          appliedVersion: op.baseVersion + 1,
        })),
        serverTime: new Date().toISOString(),
      });
    });

    enqueueFieldChange(
      { entityType: 'candidate_details', entityId: 'u-r12', fieldKey: 'college', value: 'First', epoch: 1 },
      true
    );
    await new Promise((r) => setTimeout(r, 15));
    expect(sentOps).toHaveLength(1);
    const firstOp = sentOps[0][0];

    // Edit SAME field while firstOp is still in flight -> must NOT delete firstOp
    enqueueFieldChange(
      { entityType: 'candidate_details', entityId: 'u-r12', fieldKey: 'college', value: 'Second', epoch: 1 },
      true
    );
    await new Promise((r) => setTimeout(r, 15));
    expect(outboxStore.has(firstOp.opId)).toBe(true);
    expect(outboxStore.size).toBe(2);

    releaseFirst({
      results: [
        {
          opId: firstOp.opId,
          entityType: 'candidate_details',
          entityId: 'u-r12',
          fieldKey: 'college',
          status: 'APPLIED',
          appliedVersion: 1,
        },
      ],
      serverTime: new Date().toISOString(),
    });

    await flushOutbox();
    await new Promise((r) => setTimeout(r, 20));

    expect(sentOps).toHaveLength(2);
    // Second op must have been bumped to baseVersion = 1 (from firstOp's APPLIED version)
    expect(sentOps[1][0].baseVersion).toBe(1);
    expect(sentOps[1][0].value).toBe('Second');
    expect(await refreshOutboxState()).toHaveLength(0);
  });

  it('quarantines a single-op chunk in IndexedDB after 6 consecutive 500s without deleting it and flushes the next queued op', async () => {
    const { useEngineStore } = await import('@/engine/store/useEngineStore');
    const { enqueueFieldChange, flushOutbox, refreshOutboxState } = await import('./outbox');

    apiFetchMock.mockImplementation((url: string, opts?: RequestInit) => {
      if (url !== '/api/ops/batch') return Promise.resolve({});
      const body = JSON.parse(String(opts?.body ?? '{}')) as { ops: SyncOp[] };
      if (body.ops.some((op) => op.fieldKey === 'answer.poison500')) {
        return Promise.reject(
          new MockApiError(500, 'Something went wrong. Please try again.')
        );
      }
      return Promise.resolve({
        results: body.ops.map((op) => ({
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          fieldKey: op.fieldKey,
          status: 'APPLIED' as const,
          appliedVersion: op.baseVersion + 1,
        })),
        serverTime: new Date().toISOString(),
      });
    });

    useEngineStore.getState().setOnline(false);
    enqueueFieldChange(
      { entityType: 'attempt', entityId: 'att-q500', fieldKey: 'answer.poison500', value: 'bad-500', epoch: 1 },
      true
    );
    await new Promise((r) => setTimeout(r, 10));
    enqueueFieldChange(
      { entityType: 'attempt', entityId: 'att-q500', fieldKey: 'answer.good2', value: 'healthy-after', epoch: 1 },
      true
    );
    await new Promise((r) => setTimeout(r, 15));

    const poisonEntry = Array.from(outboxStore.values()).find(
      (e) => e.fieldKey === 'answer.poison500'
    )!;

    useEngineStore.getState().setOnline(true);
    // 6 consecutive 500 errors: 3 batch tries -> switches to single-op mode -> 4th, 5th, 6th single-op fail -> quarantine & flush next
    for (let i = 0; i < 6; i += 1) {
      await flushOutbox();
    }

    // Active outbox is now clear because healthy op flushed immediately after poison pill was quarantined
    expect(await refreshOutboxState()).toHaveLength(0);
    // Poison op MUST remain stored in IndexedDB with quarantined=true (not deleted)
    expect(outboxStore.get(poisonEntry.opId)?.quarantined).toBe(true);
    expect(useEngineStore.getState().rejectedOps['answer.poison500']).toBeDefined();
    expect(entitiesStore.get('attempt:att-q500:answer.good2')?.version).toBe(1);
  });
});
