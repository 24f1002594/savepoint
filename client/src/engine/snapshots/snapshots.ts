import type {
  SessionSnapshotPayload,
  SnapshotTransientState,
  SnapshotUiState,
} from '@savepoint/shared';
import { apiFetch, isEffectivelyOnline } from '@/engine/api';
import {
  idbDeleteSnapshot,
  idbGetAllSnapshots,
  idbGetSnapshot,
  idbPutSnapshot,
  type StoredSnapshot,
} from '@/engine/store/idb';
import { useEngineStore } from '@/engine/store/useEngineStore';

export async function captureSnapshot(params: {
  workflow: 'attempt' | 'test_builder' | 'pre_test';
  entityId: string;
  step: number;
  uiState: SnapshotUiState;
  transient: SnapshotTransientState;
  syncRemote?: boolean;
  keepalive?: boolean;
}): Promise<void> {
  const store = useEngineStore.getState();
  if (!store.user) return;

  const snapshot: StoredSnapshot = {
    key: `${params.workflow}:${params.entityId}`,
    userId: store.user.id,
    deviceId: store.deviceId,
    deviceLabel: store.deviceLabel,
    workflow: params.workflow,
    entityId: params.entityId,
    step: params.step,
    uiState: params.uiState,
    transient: {
      ...params.transient,
      offlineUsedMs: store.offlineUsedMs,
      clockOffsetMs: store.clockOffsetMs,
    },
    updatedAt: new Date().toISOString(),
    localUpdatedAt: Date.now(),
  };

  const payloadSize = new Blob([JSON.stringify(snapshot)]).size;
  store.setMetric('lastSnapshotBytes', payloadSize);

  await idbPutSnapshot(snapshot);

  if (params.syncRemote !== false && store.online && store.token) {
    try {
      await apiFetch('/api/snapshots', {
        method: 'PUT',
        keepalive: Boolean(params.keepalive),
        body: JSON.stringify({
          deviceId: snapshot.deviceId,
          deviceLabel: snapshot.deviceLabel,
          workflow: snapshot.workflow,
          entityId: snapshot.entityId,
          step: snapshot.step,
          uiState: snapshot.uiState,
          transient: snapshot.transient,
        }),
      });
    } catch {
      // Offline or transient failure: local snapshot remains intact
    }
  }
}

export async function getLocalSnapshot(
  workflow: 'attempt' | 'test_builder' | 'pre_test',
  entityId: string
): Promise<StoredSnapshot | undefined> {
  return idbGetSnapshot(`${workflow}:${entityId}`);
}

export async function getAllLocalSnapshots(): Promise<StoredSnapshot[]> {
  return idbGetAllSnapshots();
}

export async function deleteLocalSnapshot(
  workflow: 'attempt' | 'test_builder' | 'pre_test',
  entityId: string
): Promise<void> {
  await idbDeleteSnapshot(`${workflow}:${entityId}`);
}

export async function clearRemoteSnapshot(entityId: string): Promise<void> {
  if (!isEffectivelyOnline() || !useEngineStore.getState().token) return;
  try {
    await apiFetch(`/api/snapshots?entityId=${encodeURIComponent(entityId)}`, {
      method: 'DELETE',
    });
  } catch {
    // Non-fatal
  }
}

export interface RemoteResumeCandidate {
  snapshot: SessionSnapshotPayload;
  fromOtherDevice: boolean;
  attemptMeta: {
    id: string;
    status: string;
    deadlineAt: string;
    activeDeviceId: string;
    sessionEpoch: number;
    testTitle: string;
    totalQuestions: number;
  } | null;
}

export async function fetchResumeCandidate(): Promise<RemoteResumeCandidate | null> {
  const store = useEngineStore.getState();
  try {
    const res = await apiFetch<{ resumeCandidate: RemoteResumeCandidate | null }>(
      `/api/snapshots/latest?deviceId=${encodeURIComponent(store.deviceId)}`
    );
    return res.resumeCandidate;
  } catch {
    return null;
  }
}

/**
 * Resolves the newest snapshot across local IndexedDB and server session_snapshots
 * so cross-device resumes restore exact step, scroll, focus, and cursor position.
 */
export async function resolveLatestSnapshot(
  workflow: 'attempt' | 'test_builder' | 'pre_test',
  entityId: string
): Promise<SessionSnapshotPayload | null> {
  const localSnap = await getLocalSnapshot(workflow, entityId);
  const store = useEngineStore.getState();

  if (!isEffectivelyOnline() || !store.token) {
    return localSnap ?? null;
  }

  try {
    const res = await apiFetch<{ snapshots: SessionSnapshotPayload[] }>(
      `/api/snapshots/latest?deviceId=${encodeURIComponent(store.deviceId)}`
    );
    const matchingRemote = (res.snapshots ?? [])
      .filter((s) => s.workflow === workflow && s.entityId === entityId)
      .sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      )[0];

    if (!matchingRemote) return localSnap ?? null;
    if (!localSnap) return matchingRemote;

    const remoteMs = new Date(matchingRemote.updatedAt).getTime();
    return remoteMs >= localSnap.localUpdatedAt ? matchingRemote : localSnap;
  } catch {
    return localSnap ?? null;
  }
}
