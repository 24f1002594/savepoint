import type { ConflictRecordDTO, Role } from '@savepoint/shared';
import { create } from 'zustand';
import { getDeviceId, getDeviceLabel } from '@/engine/clock/clock';
import type { OutboxEntry } from './idb';

export type PillSyncState =
  | 'saved'
  | 'saving'
  | 'syncing'
  | 'offline'
  | 'reconnecting'
  | 'needs_attention'
  | 'error';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  college?: string | null;
  branch?: string | null;
}

export interface EngineState {
  // Auth (access token strictly in memory)
  token: string | null;
  user: AuthUser | null;
  bootstrapped: boolean;
  deviceId: string;
  deviceLabel: string;

  // Connectivity & sync telemetry
  online: boolean;
  socketConnected: boolean;
  syncState: PillSyncState;
  forcedPillState: PillSyncState | null;
  lastError: string | null;
  lastSyncAt: number | null;
  clockOffsetMs: number;

  // Outbox & offline budget
  outboxItems: OutboxEntry[];
  offlineStartedAtMs: number | null;
  offlineUsedMs: number;
  offlineBudgetSec: number;

  // Conflicts, rejections & active session context
  conflicts: ConflictRecordDTO[];
  pendingConflictsCount: number;
  rejectedOps: Record<
    string,
    { fieldKey: string; entityId: string; reason: string; timestamp: number }
  >;
  activeWorkflow: string;
  activeEntityId: string | null;
  activeStep: number;
  activeEpoch: number;

  // Superseded / Revalidation notices
  supersededByDeviceLabel: string | null;
  inspectorOpen: boolean;

  // Measured runtime metrics (for State Inspector & benchmarks)
  metrics: {
    lastRestoreMs: number | null;
    lastOpLatencyMs: number | null;
    lastSnapshotBytes: number | null;
    lastReconcileMs: number | null;
  };

  setAuth: (token: string | null, user: AuthUser | null) => void;
  setBootstrapped: (val: boolean) => void;
  setOnline: (val: boolean) => void;
  setSocketConnected: (val: boolean) => void;
  setSyncState: (state: PillSyncState, error?: string | null) => void;
  setForcedPillState: (state: PillSyncState | null) => void;
  setLastSyncAt: (ts: number) => void;
  setClockOffsetMs: (offset: number) => void;
  setOutboxItems: (items: OutboxEntry[]) => void;
  setOfflineTracking: (patch: {
    offlineStartedAtMs?: number | null;
    offlineUsedMs?: number;
    offlineBudgetSec?: number;
  }) => void;
  setConflicts: (conflicts: ConflictRecordDTO[]) => void;
  setRejectedOp: (fieldKey: string, entityId: string, reason: string) => void;
  clearRejectedOp: (fieldKey: string) => void;
  setActiveSession: (patch: {
    workflow?: string;
    entityId?: string | null;
    step?: number;
    epoch?: number;
  }) => void;
  setSupersededByDeviceLabel: (label: string | null) => void;
  setInspectorOpen: (open: boolean) => void;
  setMetric: (
    key: keyof EngineState['metrics'],
    value: number | null
  ) => void;
}

export const useEngineStore = create<EngineState>((set) => ({
  token: null,
  user: null,
  bootstrapped: false,
  deviceId: getDeviceId(),
  deviceLabel: getDeviceLabel(),

  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  socketConnected: false,
  syncState: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'saved',
  forcedPillState: null,
  lastError: null,
  lastSyncAt: null,
  clockOffsetMs: 0,

  outboxItems: [],
  offlineStartedAtMs:
    typeof navigator !== 'undefined' && !navigator.onLine ? Date.now() : null,
  offlineUsedMs: 0,
  offlineBudgetSec: 600,

  conflicts: [],
  pendingConflictsCount: 0,
  rejectedOps: {},
  activeWorkflow: 'home',
  activeEntityId: null,
  activeStep: 0,
  activeEpoch: 1,

  supersededByDeviceLabel: null,
  inspectorOpen: false,

  metrics: {
    lastRestoreMs: null,
    lastOpLatencyMs: null,
    lastSnapshotBytes: null,
    lastReconcileMs: null,
  },

  setAuth: (token, user) => set({ token, user }),
  setBootstrapped: (bootstrapped) => set({ bootstrapped }),
  setOnline: (online) =>
    set((s) => ({
      online,
      offlineStartedAtMs: !online
        ? s.offlineStartedAtMs ?? Date.now()
        : null,
      syncState: !online
        ? 'offline'
        : s.outboxItems.length > 0
          ? 'reconnecting'
          : s.pendingConflictsCount > 0
            ? 'needs_attention'
            : 'saved',
    })),
  setSocketConnected: (socketConnected) => set({ socketConnected }),
  setSyncState: (syncState, error = null) =>
    set((s) => {
      const hasRejections = Object.keys(s.rejectedOps).length > 0;
      if (hasRejections && syncState === 'saved') {
        return { syncState: 'error', lastError: error ?? s.lastError };
      }
      return { syncState, lastError: error };
    }),
  setForcedPillState: (forcedPillState) => set({ forcedPillState }),
  setLastSyncAt: (lastSyncAt) => set({ lastSyncAt }),
  setClockOffsetMs: (clockOffsetMs) => set({ clockOffsetMs }),
  setOutboxItems: (outboxItems) => set({ outboxItems }),
  setOfflineTracking: (patch) => set((s) => ({ ...s, ...patch })),
  setConflicts: (conflicts) =>
    set((s) => {
      const pending = conflicts.filter((c) => c.resolution === 'PENDING').length;
      const hasRejections = Object.keys(s.rejectedOps).length > 0;
      return {
        conflicts,
        pendingConflictsCount: pending,
        syncState: hasRejections
          ? 'error'
          : pending === 0 && s.syncState === 'needs_attention'
            ? s.online
              ? 'saved'
              : 'offline'
            : pending > 0 && s.syncState === 'saved'
              ? 'needs_attention'
              : s.syncState,
      };
    }),
  setRejectedOp: (fieldKey, entityId, reason) =>
    set((s) => ({
      rejectedOps: {
        ...s.rejectedOps,
        [fieldKey]: { fieldKey, entityId, reason, timestamp: Date.now() },
      },
      syncState: 'error',
      lastError: reason,
    })),
  clearRejectedOp: (fieldKey) =>
    set((s) => {
      if (!s.rejectedOps[fieldKey]) return s;
      const next = { ...s.rejectedOps };
      delete next[fieldKey];
      const stillHasRejections = Object.keys(next).length > 0;
      return {
        rejectedOps: next,
        lastError: stillHasRejections ? s.lastError : null,
        syncState: stillHasRejections
          ? 'error'
          : s.online
            ? s.pendingConflictsCount > 0
              ? 'needs_attention'
              : 'saved'
            : 'offline',
      };
    }),
  setActiveSession: (patch) =>
    set((s) => ({
      activeWorkflow: patch.workflow ?? s.activeWorkflow,
      activeEntityId:
        patch.entityId !== undefined ? patch.entityId : s.activeEntityId,
      activeStep: patch.step !== undefined ? patch.step : s.activeStep,
      activeEpoch: patch.epoch !== undefined ? patch.epoch : s.activeEpoch,
    })),
  setSupersededByDeviceLabel: (supersededByDeviceLabel) =>
    set({ supersededByDeviceLabel }),
  setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
  setMetric: (key, value) =>
    set((s) => ({ metrics: { ...s.metrics, [key]: value } })),
}));
