import { useRef } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Flag,
  LayoutList,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { NavQuestionItem } from './QuestionNavigator';

export type AttemptViewStyle = 'paged' | 'list';

export function QuestionStrip({
  questions,
  currentIndex,
  viewStyle,
  onSelectQuestion,
  onChangeViewStyle,
}: {
  questions: NavQuestionItem[];
  currentIndex: number;
  viewStyle: AttemptViewStyle;
  onSelectQuestion: (index: number) => void;
  onChangeViewStyle: (style: AttemptViewStyle) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const scrollTrack = (direction: -1 | 1) => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollBy({
      left: direction * 240,
      behavior: 'smooth',
    });
  };

  return (
    <div className="rounded-[12px] sm:rounded-[14px] border border-border bg-surface px-2 sm:px-2.5 py-1.5 sm:py-2 shadow-sm flex items-center gap-1.5 sm:gap-2">
      <button
        type="button"
        onClick={() => scrollTrack(-1)}
        aria-label="Scroll questions left"
        className="hidden sm:flex h-9 w-9 shrink-0 rounded-control items-center justify-center text-text-2 hover:bg-surface-2 hover:text-text cursor-pointer"
      >
        <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
      </button>

      <div
        ref={scrollRef}
        className="flex-1 flex items-center gap-2 sm:gap-2.5 overflow-x-auto py-0.5 sm:py-1 px-1 no-scrollbar"
        role="navigation"
        aria-label="Question navigator"
      >
        {questions.map((q, idx) => {
          const isCurrent = idx === currentIndex;
          const statusLabel = [
            `Question ${q.order}`,
            isCurrent ? 'current' : null,
            q.rejected ? 'not saved' : q.answered ? 'answered' : 'unanswered',
            q.flagged ? 'flagged' : null,
          ]
            .filter(Boolean)
            .join(', ');

          return (
            <button
              key={q.id}
              type="button"
              aria-label={statusLabel}
              aria-current={isCurrent ? 'step' : undefined}
              onClick={() => onSelectQuestion(idx)}
              className={cn(
                'relative h-7 w-7 sm:h-9 sm:w-9 shrink-0 rounded-full text-[12px] sm:text-[13px] font-medium tabular-nums flex items-center justify-center transition-colors cursor-pointer',
                q.rejected
                  ? 'bg-state-error-bg text-state-error-fg border border-state-error-fg/60 ring-1 ring-state-error-fg/40'
                  : isCurrent && q.answered
                    ? 'bg-state-saved-fg text-white ring-2 ring-state-saved-fg ring-offset-1 sm:ring-offset-2 ring-offset-surface'
                    : isCurrent
                      ? 'bg-accent text-white ring-2 ring-accent ring-offset-1 sm:ring-offset-2 ring-offset-surface'
                      : q.answered
                        ? 'bg-state-saved-bg text-state-saved-fg border border-state-saved-fg/25 hover:border-state-saved-fg/50'
                        : 'bg-surface-2 text-text-2 border border-border hover:border-border-strong hover:text-text'
              )}
            >
              <span>{q.order}</span>
              {q.answered && !q.rejected && (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-0.5 flex h-3.5 w-3.5 sm:h-4 sm:w-4 items-center justify-center rounded-full bg-state-saved-fg text-white border border-surface"
                >
                  <Check className="h-2 w-2 sm:h-2.5 sm:w-2.5" strokeWidth={2.5} />
                </span>
              )}
              {q.flagged && (
                <span
                  aria-hidden="true"
                  className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 sm:h-4 sm:w-4 items-center justify-center rounded-full bg-state-offline-fg text-white border border-surface"
                >
                  <Flag className="h-2 w-2 sm:h-2.5 sm:w-2.5 fill-white" strokeWidth={2} />
                </span>
              )}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => scrollTrack(1)}
        aria-label="Scroll questions right"
        className="hidden sm:flex h-9 w-9 shrink-0 rounded-control items-center justify-center text-text-2 hover:bg-surface-2 hover:text-text cursor-pointer"
      >
        <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
      </button>

      {/* Segmented Paged / List View Toggle */}
      <div
        role="group"
        aria-label="Question layout view"
        className="shrink-0 inline-flex items-center rounded-[8px] sm:rounded-[10px] border border-border bg-surface-2 p-0.5"
      >
        <button
          type="button"
          title="Paged view"
          aria-label="Paged view"
          aria-pressed={viewStyle === 'paged'}
          data-testid="view-toggle-paged"
          onClick={() => onChangeViewStyle('paged')}
          className={cn(
            'h-7 w-7 sm:h-8 sm:w-8 rounded-[6px] sm:rounded-[8px] flex items-center justify-center transition-colors cursor-pointer',
            viewStyle === 'paged'
              ? 'bg-surface text-text shadow-sm'
              : 'text-text-3 hover:text-text'
          )}
        >
          <Columns2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          title="List view"
          aria-label="List view"
          aria-pressed={viewStyle === 'list'}
          data-testid="view-toggle-list"
          onClick={() => onChangeViewStyle('list')}
          className={cn(
            'h-7 w-7 sm:h-8 sm:w-8 rounded-[6px] sm:rounded-[8px] flex items-center justify-center transition-colors cursor-pointer',
            viewStyle === 'list'
              ? 'bg-surface text-text shadow-sm'
              : 'text-text-3 hover:text-text'
          )}
        >
          <LayoutList className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
}
