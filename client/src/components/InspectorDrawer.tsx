import { useEffect } from 'react';
import { X } from 'lucide-react';
import { flushOutbox } from '@/engine/outbox/outbox';
import {
  useEngineStore,
  type PillSyncState,
} from '@/engine/store/useEngineStore';
import { isInspectorEnabled, isQaToolsEnabled } from '@/lib/debugFlags';
import { formatDuration, formatRelativeTime } from '@/lib/utils';
import { Button } from './ui/button';
import { Dialog, DialogTitle, SheetContent } from './ui/overlays';

const PILL_STATES: PillSyncState[] = [
  'saved',
  'saving',
  'syncing',
  'offline',
  'reconnecting',
  'needs_attention',
  'error',
];

export function InspectorDrawer() {
  const {
    inspectorOpen,
    setInspectorOpen,
    deviceId,
    deviceLabel,
    online,
    socketConnected,
    activeWorkflow,
    activeEntityId,
    activeStep,
    activeEpoch,
    outboxItems,
    lastSyncAt,
    clockOffsetMs,
    offlineUsedMs,
    offlineBudgetSec,
    forcedPillState,
    setForcedPillState,
    metrics,
  } = useEngineStore();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '.') {
        if (!isInspectorEnabled()) return;
        e.preventDefault();
        setInspectorOpen(!inspectorOpen);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectorOpen, setInspectorOpen]);

  if (!isInspectorEnabled()) {
    return null;
  }

  const qaToolsEnabled = isQaToolsEnabled();

  const remainingOfflineSec = Math.max(
    0,
    offlineBudgetSec - Math.floor(offlineUsedMs / 1000)
  );

  return (
    <Dialog open={inspectorOpen} onOpenChange={setInspectorOpen}>
      <SheetContent side="right" className="font-mono text-[13px]">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div>
            <DialogTitle className="font-mono text-[15px]">
              State Inspector
            </DialogTitle>
            <p className="text-[12px] text-text-3">Ctrl + . to toggle</p>
          </div>
          <button
            type="button"
            aria-label="Close State Inspector"
            onClick={() => setInspectorOpen(false)}
            className="rounded-control p-1.5 text-text-3 hover:bg-surface-2 hover:text-text cursor-pointer"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          <section className="space-y-2">
            <h4 className="text-[11px] uppercase tracking-wider text-text-3">
              Session & Identity
            </h4>
            <div className="rounded-control border border-border bg-surface-2 p-3 space-y-1.5">
              <Row label="Workflow" value={activeWorkflow} />
              <Row label="Entity ID" value={activeEntityId ?? '—'} />
              <Row label="Step" value={String(activeStep)} />
              <Row label="Device ID" value={deviceId} />
              <Row label="Device" value={deviceLabel} />
              <Row label="Session Epoch" value={String(activeEpoch)} />
            </div>
          </section>

          <section className="space-y-2">
            <h4 className="text-[11px] uppercase tracking-wider text-text-3">
              Sync & Clock
            </h4>
            <div className="rounded-control border border-border bg-surface-2 p-3 space-y-1.5">
              <Row label="Network" value={online ? 'online' : 'offline'} />
              <Row
                label="Socket.IO"
                value={socketConnected ? 'connected' : 'disconnected'}
              />
              <Row label="Last Sync" value={formatRelativeTime(lastSyncAt)} />
              <Row label="Clock Offset" value={`${clockOffsetMs} ms`} />
              <Row
                label="Offline Budget Left"
                value={formatDuration(remainingOfflineSec)}
              />
            </div>
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-[11px] uppercase tracking-wider text-text-3">
                Outbox Queue ({outboxItems.length})
              </h4>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void flushOutbox()}
              >
                Flush now
              </Button>
            </div>
            {outboxItems.length === 0 ? (
              <div className="rounded-control border border-border bg-surface-2 p-3 text-text-3">
                Queue empty
              </div>
            ) : (
              <div className="max-h-44 overflow-y-auto rounded-control border border-border bg-surface-2 p-2 space-y-2">
                {outboxItems.map((op) => (
                  <div
                    key={op.opId}
                    className="rounded border border-border bg-surface p-2 text-[11px]"
                  >
                    <div className="flex justify-between text-text">
                      <span>{op.fieldKey}</span>
                      <span>v{op.baseVersion} · e{op.epoch}</span>
                    </div>
                    <div className="text-text-3 truncate">
                      {JSON.stringify(op.value)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h4 className="text-[11px] uppercase tracking-wider text-text-3">
              Measured Metrics
            </h4>
            <div className="rounded-control border border-border bg-surface-2 p-3 space-y-1.5">
              <Row
                label="Restore Time"
                value={metrics.lastRestoreMs !== null ? `${metrics.lastRestoreMs} ms` : '—'}
              />
              <Row
                label="Op Sync Latency"
                value={metrics.lastOpLatencyMs !== null ? `${metrics.lastOpLatencyMs} ms` : '—'}
              />
              <Row
                label="Snapshot Size"
                value={
                  metrics.lastSnapshotBytes !== null
                    ? `${(metrics.lastSnapshotBytes / 1024).toFixed(2)} KB`
                    : '—'
                }
              />
              <Row
                label="Reconcile Time"
                value={
                  metrics.lastReconcileMs !== null
                    ? `${metrics.lastReconcileMs} ms`
                    : '—'
                }
              />
            </div>
          </section>

          {qaToolsEnabled && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-[11px] uppercase tracking-wider text-text-3">
                  Force State Pill (QA)
                </h4>
                {forcedPillState && (
                  <button
                    type="button"
                    onClick={() => setForcedPillState(null)}
                    className="text-[11px] text-accent underline cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PILL_STATES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() =>
                      setForcedPillState(forcedPillState === st ? null : st)
                    }
                    className={`px-2 py-1 rounded border text-[11px] cursor-pointer ${
                      forcedPillState === st
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-border bg-surface text-text-2 hover:border-border-strong'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </SheetContent>
    </Dialog>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-text-3">{label}</span>
      <span className="text-text truncate max-w-[220px]">{value}</span>
    </div>
  );
}
