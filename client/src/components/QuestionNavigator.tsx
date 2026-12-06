import { Check, Flag } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface NavQuestionItem {
  id: string;
  order: number;
  answered: boolean;
  flagged: boolean;
  rejected?: boolean;
}

export function QuestionNavigator({
  questions,
  currentIndex,
  onSelect,
}: {
  questions: NavQuestionItem[];
  currentIndex: number;
  onSelect: (index: number) => void;
}) {
  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-[14px] font-semibold text-text">Questions</h3>
        <span className="text-[12px] text-text-3 tabular-nums">
          {questions.filter((q) => q.answered).length}/{questions.length} answered
        </span>
      </div>

      <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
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
              onClick={() => onSelect(idx)}
              className={cn(
                'relative h-10 sm:h-11 rounded-control border font-mono text-[13px] font-medium tabular-nums flex items-center justify-center transition-colors cursor-pointer',
                isCurrent
                  ? 'border-accent bg-accent text-white'
                  : q.rejected
                    ? 'border-state-error-fg/60 bg-state-error-bg text-state-error-fg'
                    : q.answered
                      ? 'border-state-saved-fg/30 bg-state-saved-bg text-state-saved-fg'
                      : 'border-border bg-surface text-text-2 hover:border-border-strong'
              )}
            >
              <span>{q.order}</span>
              {q.answered && !q.rejected && !isCurrent && (
                <Check
                  className="h-3 w-3 absolute bottom-1 right-1"
                  strokeWidth={2.2}
                  aria-hidden="true"
                />
              )}
              {q.flagged && (
                <Flag
                  className={cn(
                    'h-3 w-3 absolute top-1 right-1',
                    isCurrent ? 'text-white fill-white' : 'text-state-offline-fg fill-state-offline-fg'
                  )}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>

      <div className="pt-2 border-t border-border grid grid-cols-2 gap-2 text-[12px] text-text-2">
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-[3px] bg-accent inline-block" />
          <span>Current</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-[3px] bg-state-saved-bg border border-state-saved-fg/40 inline-block" />
          <span>Answered</span>
        </div>
        <div className="flex items-center gap-2">
          <Flag className="h-3 w-3 text-state-offline-fg fill-state-offline-fg" />
          <span>Flagged</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-[3px] bg-surface border border-border inline-block" />
          <span>Unanswered</span>
        </div>
      </div>
    </div>
  );
}
