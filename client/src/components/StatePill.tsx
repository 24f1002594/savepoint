import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  CloudOff,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { flushOutbox } from '@/engine/outbox/outbox';
import {
  useEngineStore,
  type PillSyncState,
} from '@/engine/store/useEngineStore';
import { isQaToolsEnabled } from '@/lib/debugFlags';
import { cn, formatDuration, formatRelativeTime } from '@/lib/utils';
import { Button } from './ui/button';
import { Progress } from './ui/controls';
import { Popover, PopoverContent, PopoverTrigger } from './ui/overlays';

export function StatePill({ demoState }: { demoState?: PillSyncState }) {
  const navigate = useNavigate();
  const {
    syncState,
    forcedPillState,
    outboxItems,
    lastSyncAt,
    lastError,
    offlineUsedMs,
    offlineBudgetSec,
    pendingConflictsCount,
    rejectedOps,
  } = useEngineStore();

  const [tick, setTick] = useState(0);
  const [announcedText, setAnnouncedText] = useState('');

  const rejectedList = Object.values(rejectedOps);
  const activeForcedState = isQaToolsEnabled() ? forcedPillState : null;
  const effectiveState: PillSyncState =
    demoState ??
    activeForcedState ??
    (rejectedList.length > 0
      ? 'error'
      : pendingConflictsCount > 0 && syncState === 'saved'
        ? 'needs_attention'
        : syncState);

  // Refresh relative "Xs ago" label gently every 5s
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 5000);
    return () => clearInterval(id);
  }, []);

  const remainingOfflineSec = Math.max(
    0,
    offlineBudgetSec - Math.floor(offlineUsedMs / 1000)
  );
  const budgetRatio =
    offlineBudgetSec > 0
      ? Math.max(0, Math.min(100, (remainingOfflineSec / offlineBudgetSec) * 100))
      : 0;

  const config: Record<
    PillSyncState,
    { label: string; toneClass: string; icon: React.ReactNode }
  > = {
    saved: {
      label: lastSyncAt ? `Saved · ${formatRelativeTime(lastSyncAt)}` : 'Saved',
      toneClass: 'bg-state-saved-bg text-state-saved-fg border-transparent',
      icon: <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />,
    },
    saving: {
      label: 'Saving…',
      toneClass: 'bg-accent-soft text-accent border-transparent',
      icon: <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" strokeWidth={1.75} />,
    },
    syncing: {
      label:
        outboxItems.length > 0
          ? `Syncing ${outboxItems.length} ${outboxItems.length === 1 ? 'change' : 'changes'}`
          : 'Syncing…',
      toneClass: 'bg-accent-soft text-accent border-transparent',
      icon: <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" strokeWidth={1.75} />,
    },
    offline: {
      label: 'Offline · working locally',
      toneClass: 'bg-state-offline-bg text-state-offline-fg border-transparent',
      icon: <CloudOff className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />,
    },
    reconnecting: {
      label: 'Reconnecting…',
      toneClass: 'bg-accent-soft text-accent border-transparent',
      icon: <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" strokeWidth={1.75} />,
    },
    needs_attention: {
      label: `${pendingConflictsCount || 1} needs review`,
      toneClass: 'bg-state-attention-bg text-state-attention-fg border-transparent',
      icon: <ShieldAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />,
    },
    error: {
      label:
        rejectedList.length > 0
          ? `${rejectedList.length} not saved`
          : "Can't save · Retry",
      toneClass: 'bg-state-error-bg text-state-error-fg border-transparent',
      icon: <AlertCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />,
    },
  };

  const active = config[effectiveState];

  // Debounced screen reader announcement on meaningful state changes only
  useEffect(() => {
    const timer = setTimeout(() => {
      if (effectiveState === 'offline') {
        setAnnouncedText('You are offline. Changes are saved locally on this device.');
      } else if (effectiveState === 'needs_attention') {
        setAnnouncedText('Sync conflict needs your review.');
      } else if (effectiveState === 'error') {
        setAnnouncedText('Unable to save changes. Retry available.');
      } else if (effectiveState === 'saved') {
        setAnnouncedText('All changes saved and synchronized.');
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [effectiveState]); // intentionally omit tick

  if (demoState) {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1.5 rounded-pill border px-3 py-1.5 text-[13px] leading-4 font-medium transition-colors duration-200',
          active.toneClass
        )}
      >
        {active.icon}
        <span>{active.label}</span>
      </span>
    );
  }

  return (
    <>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {announcedText}
      </span>
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-testid="state-pill"
            data-state={effectiveState}
            className={cn(
              'inline-flex items-center gap-1 sm:gap-1.5 rounded-pill border px-2 sm:px-3 py-1 sm:py-1.5 text-[12px] sm:text-[13px] leading-4 font-medium transition-colors duration-200 cursor-pointer',
              active.toneClass
            )}
          >
            {active.icon}
            <span className="truncate max-w-[92px] sm:max-w-none">{active.label}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[min(20rem,calc(100vw-1.5rem))] space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-text">Sync status</span>
            <span className="text-[12px] text-text-3 font-mono">
              {effectiveState}
            </span>
          </div>

          <div className="space-y-2 text-[13px] text-text-2">
            <div className="flex justify-between">
              <span>Last synced</span>
              <span className="text-text font-medium tabular-nums">
                {formatRelativeTime(lastSyncAt)}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Pending queue</span>
              <span className="text-text font-medium tabular-nums">
                {outboxItems.length}{' '}
                {outboxItems.length === 1 ? 'operation' : 'operations'}
              </span>
            </div>
          </div>

          {effectiveState === 'offline' && (
            <div className="rounded-control bg-surface-2 p-3 space-y-2 border border-border">
              <div className="flex justify-between text-[12px]">
                <span className="text-text-2">Offline allowance remaining</span>
                <span className="font-mono font-medium text-text tabular-nums">
                  {formatDuration(remainingOfflineSec)}
                </span>
              </div>
              <Progress
                value={budgetRatio}
                indicatorClassName={
                  remainingOfflineSec === 0 ? 'bg-state-offline-fg' : 'bg-accent'
                }
              />
              {remainingOfflineSec === 0 && (
                <p className="text-[12px] leading-4 text-state-offline-fg">
                  Offline allowance used. New answers will be flagged for review.
                </p>
              )}
            </div>
          )}

          {effectiveState === 'needs_attention' && (
            <div className="space-y-2">
              <p className="text-[13px] text-text-2">
                Changes from another device conflict with your local edits.
              </p>
              <Button
                size="sm"
                className="w-full"
                onClick={() => navigate('/conflicts')}
              >
                Review & resolve
              </Button>
            </div>
          )}

          {effectiveState === 'error' && (
            <div className="space-y-2">
              {rejectedList.length > 0 ? (
                <div className="space-y-1.5 text-[12px] text-state-error-fg">
                  <p className="font-semibold">
                    {rejectedList.length}{' '}
                    {rejectedList.length === 1 ? 'answer was' : 'answers were'} rejected by the server:
                  </p>
                  <ul className="list-disc pl-4 space-y-1">
                    {rejectedList.slice(0, 3).map((item) => (
                      <li key={item.fieldKey}>{item.reason}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-[13px] text-state-error-fg">
                  {lastError || 'Network error while flushing changes.'}
                </p>
              )}
              <Button
                size="sm"
                variant="secondary"
                className="w-full"
                onClick={() => void flushOutbox()}
              >
                Retry sync now
              </Button>
            </div>
          )}
        </PopoverContent>
      </Popover>
    </>
  );
}
