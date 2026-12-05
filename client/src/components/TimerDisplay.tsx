import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Clock } from 'lucide-react';
import { getAuthoritativeNowMs } from '@/engine/clock/clock';
import { useEngineStore } from '@/engine/store/useEngineStore';
import { cn, formatDuration } from '@/lib/utils';

export function TimerDisplay({
  deadlineAtIso,
  onExpire,
}: {
  deadlineAtIso: string;
  onExpire?: () => void;
}) {
  const clockOffsetMs = useEngineStore((s) => s.clockOffsetMs);
  const [remainingSec, setRemainingSec] = useState<number>(() => {
    const diff =
      new Date(deadlineAtIso).getTime() - getAuthoritativeNowMs(clockOffsetMs);
    return Math.max(0, Math.ceil(diff / 1000));
  });
  const [milestoneMsg, setMilestoneMsg] = useState('');
  const announcedMilestones = useRef(new Set<number>());
  const expiredFired = useRef(false);

  useEffect(() => {
    expiredFired.current = false;
  }, [deadlineAtIso]);

  useEffect(() => {
    const update = () => {
      const diff =
        new Date(deadlineAtIso).getTime() -
        getAuthoritativeNowMs(clockOffsetMs);
      const sec = Math.max(0, Math.ceil(diff / 1000));
      setRemainingSec(sec);

      // Screen-reader announcements at 10, 5, and 1 minute only
      for (const mins of [10, 5, 1]) {
        if (sec <= mins * 60 && sec > (mins - 1) * 60 && !announcedMilestones.current.has(mins)) {
          announcedMilestones.current.add(mins);
          setMilestoneMsg(
            `${mins} ${mins === 1 ? 'minute' : 'minutes'} remaining in the assessment.`
          );
        }
      }

      if (sec === 0 && !expiredFired.current) {
        expiredFired.current = true;
        onExpire?.();
      }
    };

    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [deadlineAtIso, clockOffsetMs, onExpire]);

  const isCritical = remainingSec <= 60;
  const isWarning = !isCritical && remainingSec <= 300;

  return (
    <>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {milestoneMsg}
      </span>
      <div
        role="timer"
        aria-label={`Time remaining ${formatDuration(remainingSec)}`}
        className={cn(
          'inline-flex items-center gap-1.5 sm:gap-2 rounded-pill border px-2.5 sm:px-3 py-0.5 sm:py-1 type-timer',
          isCritical
            ? 'bg-state-error-bg text-state-error-fg border-state-error-fg/30'
            : isWarning
              ? 'bg-state-offline-bg text-state-offline-fg border-state-offline-fg/30'
              : 'bg-surface-2 text-text border-border'
        )}
      >
        {isCritical || isWarning ? (
          <AlertTriangle className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" strokeWidth={1.75} />
        ) : (
          <Clock className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 text-text-3" strokeWidth={1.75} />
        )}
        <span>{formatDuration(remainingSec)}</span>
      </div>
    </>
  );
}
