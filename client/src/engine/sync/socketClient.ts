import { useEffect, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { toast } from 'sonner';
import { getSimSlot, measureClockOffset } from '@/engine/clock/clock';
import {
  armNextBatch503Once,
  flushOutbox,
  refreshConflicts,
  resetOfflineWatermark,
} from '@/engine/outbox/outbox';
import { entityCompositeKey, idbPutEntityField } from '@/engine/store/idb';
import { useEngineStore } from '@/engine/store/useEngineStore';

let socket: Socket | null = null;

type SocketListener = (event: string, payload: unknown) => void;
const listeners = new Set<SocketListener>();

export function subscribeSocketEvents(fn: SocketListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function broadcastEvent(event: string, payload: unknown) {
  for (const fn of listeners) {
    fn(event, payload);
  }
}

export function connectSocket() {
  const store = useEngineStore.getState();
  if (!store.token || !store.online) return;

  if (socket) {
    socket.auth = { token: store.token, deviceId: store.deviceId };
    if (!socket.connected) socket.connect();
    return;
  }

  socket = io({
    auth: {
      token: store.token,
      deviceId: store.deviceId,
    },
    transports: ['websocket', 'polling'],
  });

  socket.on('connect', () => {
    useEngineStore.getState().setSocketConnected(true);
    const activeEntityId = useEngineStore.getState().activeEntityId;
    if (activeEntityId) {
      socket?.emit('join:attempt', activeEntityId);
    }
    void flushOutbox();
    broadcastEvent('network:reconnected', {});
  });

  socket.on('disconnect', () => {
    useEngineStore.getState().setSocketConnected(false);
  });

  socket.on('op:applied', async (payload: {
    entityType: 'attempt' | 'candidate_details' | 'test_draft';
    entityId: string;
    fieldKey: string;
    value: unknown;
    version: number;
    updatedByDevice: string;
    flagged?: boolean;
  }) => {
    if (payload.updatedByDevice !== useEngineStore.getState().deviceId) {
      await idbPutEntityField({
        key: entityCompositeKey(
          payload.entityType,
          payload.entityId,
          payload.fieldKey
        ),
        entityType: payload.entityType,
        entityId: payload.entityId,
        fieldKey: payload.fieldKey,
        value: payload.value,
        version: payload.version,
        flagged: payload.flagged,
        updatedAt: Date.now(),
      });
    }
    broadcastEvent('op:applied', payload);
  });

  socket.on('snapshot:updated', (payload) => {
    broadcastEvent('snapshot:updated', payload);
  });

  socket.on('attempt:superseded', (payload: {
    attemptId: string;
    newActiveDeviceId: string;
    newActiveDeviceLabel: string;
    newEpoch: number;
  }) => {
    const state = useEngineStore.getState();
    if (payload.newActiveDeviceId !== state.deviceId) {
      state.setSupersededByDeviceLabel(payload.newActiveDeviceLabel);
    }
    broadcastEvent('attempt:superseded', payload);
  });

  socket.on('test:extended', (payload) => {
    broadcastEvent('test:extended', payload);
  });

  socket.on('test:ended', (payload) => {
    broadcastEvent('test:ended', payload);
  });

  socket.on('conflict:resolved', () => {
    void refreshConflicts();
    broadcastEvent('conflict:resolved', {});
  });
}

export function disconnectSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
  useEngineStore.getState().setSocketConnected(false);
}

export function joinAttemptRoom(attemptId: string) {
  socket?.emit('join:attempt', attemptId);
}

export function leaveAttemptRoom(attemptId: string) {
  socket?.emit('leave:attempt', attemptId);
}

export function useOnlineLifecycle() {
  useEffect(() => {
    const handleOnline = async () => {
      const store = useEngineStore.getState();
      store.setOnline(true);
      resetOfflineWatermark();
      if (store.user && !store.token) {
        try {
          const res = await fetch('/api/auth/refresh', {
            method: 'POST',
            credentials: 'include',
          });
          if (res.ok) {
            const data = (await res.json()) as {
              token: string | null;
              user: typeof store.user;
            };
            if (data.token && data.user) {
              store.setAuth(data.token, data.user);
            }
          }
        } catch {
          // Will retry on next API call
        }
      }
      const offset = await measureClockOffset();
      if (offset !== null) store.setClockOffsetMs(offset);
      connectSocket();
      await flushOutbox();
      broadcastEvent('network:reconnected', {});
    };

    const handleOffline = () => {
      useEngineStore.getState().setOnline(false);
    };

    const handleSimMessage = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      if (ev.data && ev.data.type === 'savepoint:sim-offline') {
        const offline = Boolean(ev.data.offline);
        (window as unknown as { __savepointSimOffline?: boolean }).__savepointSimOffline =
          offline;
        if (offline) {
          disconnectSocket();
          useEngineStore.getState().setOnline(false);
          useEngineStore.getState().setSyncState('offline');
        } else {
          void handleOnline();
        }
      } else if (ev.data && ev.data.type === 'savepoint:sim-force-503') {
        armNextBatch503Once();
        toast.warning(
          'Fault injected: next /api/ops/batch request will return HTTP 503 once; queue stays local and retries.'
        );
      } else if (ev.data && ev.data.type === 'savepoint:sim-skew-clock') {
        const current = useEngineStore.getState().clockOffsetMs;
        useEngineStore.getState().setClockOffsetMs(current + 300_000);
        toast.info(
          'Display clock skewed +5 min locally. Server deadline_at & grading remain authoritative.'
        );
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('message', handleSimMessage);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('message', handleSimMessage);
    };
  }, []);
}

export function useTabGuard(channelKey: string | null): boolean {
  const [duplicateTab, setDuplicateTab] = useState(false);

  useEffect(() => {
    if (!channelKey || typeof BroadcastChannel === 'undefined') {
      setDuplicateTab(false);
      return;
    }

    const tabId = crypto.randomUUID();
    const slot = getSimSlot();
    const channel = new BroadcastChannel(
      `savepoint-tab-${slot ?? 'default'}-${channelKey}`
    );

    channel.onmessage = (event) => {
      const msg = event.data as { type: string; tabId: string };
      if (msg.tabId === tabId) return;
      if (msg.type === 'HELLO') {
        channel.postMessage({ type: 'OCCUPIED', tabId });
      } else if (msg.type === 'OCCUPIED') {
        setDuplicateTab(true);
      }
    };

    channel.postMessage({ type: 'HELLO', tabId });

    return () => {
      channel.close();
    };
  }, [channelKey]);

  return duplicateTab;
}
