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
  },
}));

vi.mock('@/engine/clock/clock', () => ({
  getDeviceId: () => 'dev-outbox-test',
  getDeviceLabel: () => 'Unit Test Browser',
}));

vi.mock('@/engine/api', () => ({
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
    const { resetOfflineWatermark } = await import('./outbox');
    resetOfflineWatermark();
    useEngineStore.setState({
      online: true,
      syncState: 'saved',
      outboxItems: [],
      offlineStartedAtMs: null,
      offlineUsedMs: 0,
      pendingConflictsCount: 0,
      conflicts: [],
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
});
