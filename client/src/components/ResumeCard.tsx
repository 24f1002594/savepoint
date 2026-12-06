import { ArrowRight, Clock, Laptop, Smartphone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getAuthoritativeNowMs } from '@/engine/clock/clock';
import type { RemoteResumeCandidate } from '@/engine/snapshots/snapshots';
import { useEngineStore } from '@/engine/store/useEngineStore';
import { formatDuration } from '@/lib/utils';
import { Badge, Card } from './ui/card';
import { Button } from './ui/button';

export function ResumeCard({
  candidate,
  onResume,
}: {
  candidate: RemoteResumeCandidate;
  onResume: () => void;
}) {
  const clockOffsetMs = useEngineStore((s) => s.clockOffsetMs);
  const { snapshot, fromOtherDevice, attemptMeta } = candidate;
  const [remainingSec, setRemainingSec] = useState<number>(() => {
    if (!attemptMeta) return 0;
    return Math.max(
      0,
      Math.ceil(
        (new Date(attemptMeta.deadlineAt).getTime() -
          getAuthoritativeNowMs(clockOffsetMs)) /
          1000
      )
    );
  });

  useEffect(() => {
    if (!attemptMeta) return;
    const id = setInterval(() => {
      setRemainingSec(
        Math.max(
          0,
          Math.ceil(
            (new Date(attemptMeta.deadlineAt).getTime() -
              getAuthoritativeNowMs(clockOffsetMs)) /
              1000
          )
        )
      );
    }, 1000);
    return () => clearInterval(id);
  }, [attemptMeta, clockOffsetMs]);

  const isBuilder = snapshot.workflow === 'test_builder';
  const title =
    attemptMeta?.testTitle ||
    snapshot.transient.testTitle ||
    (isBuilder ? 'Untitled assessment draft' : 'Assessment in progress');
  const totalQ =
    attemptMeta?.totalQuestions ?? snapshot.transient.totalQuestions ?? '—';
  const currentQ = (snapshot.step ?? 0) + 1;
  const flaggedCount = snapshot.transient.flaggedCount ?? 0;
  const unsavedCount = snapshot.transient.unsavedCount ?? 0;
  const offlineUsedSec = Math.floor((snapshot.transient.offlineUsedMs ?? 0) / 1000);
  const scrollPx = Math.round(snapshot.uiState.scrollY ?? 0);
  const hasCursor = Boolean(snapshot.uiState.focusedField);
  const activeEpochNum =
    attemptMeta?.sessionEpoch ?? snapshot.transient.sessionEpoch ?? 1;
  const activeDeviceName = snapshot.deviceLabel || 'Previous device';
  const roleLabel = isBuilder ? 'recruiter' : 'candidate';
  const isMobile = /Mobile|iPhone|Android/i.test(snapshot.deviceLabel || '');

  const progressSummary = isBuilder
    ? `Step ${currentQ} of 4 · ${totalQ} ${totalQ === 1 ? 'question' : 'questions'}${
        unsavedCount > 0 ? ` · ${unsavedCount} unsaved changes` : ''
      }`
    : `Question ${currentQ} of ${totalQ}${
        flaggedCount > 0 ? ` · ${flaggedCount} flagged` : ''
      }${unsavedCount > 0 ? ` · ${unsavedCount} unsaved changes` : ''}`;

  const restoredTypesLine = isBuilder
    ? `Restored: step, scroll (${scrollPx}px), ${hasCursor ? 'focus & cursor' : 'field focus'}, ${unsavedCount} ${unsavedCount === 1 ? 'draft' : 'drafts'}`
    : `Restored: question, scroll (${scrollPx}px), ${hasCursor ? 'focus & cursor' : 'selection'}, ${unsavedCount} ${unsavedCount === 1 ? 'draft' : 'drafts'}, ${flaggedCount} ${flaggedCount === 1 ? 'flag' : 'flags'}, ${formatDuration(offlineUsedSec)} offline used`;

  return (
    <Card
      data-testid="resume-card"
      className="rounded-dialog border-border-strong p-4 sm:p-8 bg-surface shadow-md"
    >
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 sm:gap-6">
        <div className="space-y-2 sm:space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="accent">
              {fromOtherDevice ? 'Continue from another device' : 'Resume where you left off'}
            </Badge>
            <span className="inline-flex items-center gap-1.5 text-[12px] sm:text-[13px] text-text-2">
              {isMobile ? (
                <Smartphone className="h-3.5 w-3.5" strokeWidth={1.75} />
              ) : (
                <Laptop className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
              {snapshot.deviceLabel || 'Previous device'}
            </span>
          </div>

          <h2 className="type-h2 text-text">{title}</h2>

          <p className="text-[13px] sm:text-[15px] text-text-2 tabular-nums">
            {progressSummary}
          </p>
          <p
            data-testid="resume-restored-types"
            className="text-[12px] text-text-3 font-mono tabular-nums"
          >
            {restoredTypesLine}
          </p>
          <p
            data-testid="resume-permissions"
            className="text-[12px] text-text-2 font-mono tabular-nums"
          >
            Active on: {activeDeviceName} · epoch {activeEpochNum} · role: {roleLabel}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-2.5 sm:gap-4 shrink-0">
          {attemptMeta && (
            <div className="inline-flex items-center gap-1.5 sm:gap-2 text-[12px] sm:text-[14px] text-text-2 font-mono tabular-nums">
              <Clock className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-text-3" strokeWidth={1.75} />
              <span>{formatDuration(remainingSec)} left (server time)</span>
            </div>
          )}
          <Button size="lg" onClick={onResume} data-testid="resume-here-btn" className="w-full sm:w-auto">
            <span>Resume here</span>
            <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
          </Button>
        </div>
      </div>
    </Card>
  );
}
