import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, FileText, Flag } from 'lucide-react';
import { apiFetch, isEffectivelyOnline } from '@/engine/api';
import { idbGetMeta, idbSetMeta } from '@/engine/store/idb';
import { AppHeader } from '@/components/AppHeader';
import { Badge, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/controls';

interface QuestionEval {
  expectedAnswer: unknown;
  explanation: string | null;
}

interface ResultAttemptData {
  attempt: {
    id: string;
    attemptNumber?: number;
    attemptCount?: number;
    status: string;
    score: number | null;
    maxScore: number | null;
    submittedAt: string | null;
    hasFlaggedActivity: boolean;
    test: {
      id: string;
      status: string;
      windowEnd: string;
      title: string;
      roleTag: string;
      totalMarks?: number;
      passingScore?: number;
      passingPercent?: number;
      maxAttempts?: number;
      questions: Array<{
        id: string;
        order: number;
        type: string;
        prompt: string;
        marks: number;
      }>;
    };
  };
  fields: Array<{
    fieldKey: string;
    value: unknown;
    isFlagged?: boolean;
    flagOverride?: string | null;
    manualScore?: number | null;
    graderNote?: string | null;
  }>;
  evaluations?: Record<string, QuestionEval>;
}

export function ResultPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<ResultAttemptData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!attemptId) return;
    let active = true;
    const cacheKey = `cachedResult:${attemptId}`;
    async function load() {
      try {
        if (isEffectivelyOnline()) {
          const res = await apiFetch<ResultAttemptData>(`/api/attempts/${attemptId}`);
          await idbSetMeta(cacheKey, res);
          if (active) setData(res);
        } else {
          const cached = await idbGetMeta<ResultAttemptData>(cacheKey);
          if (active) {
            if (cached) setData(cached);
            else setError('Result details are not cached locally for offline viewing.');
          }
        }
      } catch (err) {
        const cached = await idbGetMeta<ResultAttemptData>(cacheKey);
        if (active) {
          if (cached) setData(cached);
          else setError(err instanceof Error ? err.message : 'Unable to load result');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [attemptId]);

  const answerFields =
    data?.fields.filter(
      (f) =>
        f.fieldKey.startsWith('answer.') &&
        f.value !== null &&
        f.value !== undefined &&
        String(f.value).trim() !== ''
    ) ?? [];
  const flaggedCount = answerFields.filter(
    (f) => f.isFlagged && f.flagOverride !== 'INCLUDED'
  ).length;
  const gradedShortCount = answerFields.filter(
    (f) => f.manualScore !== null && f.manualScore !== undefined
  ).length;
  const shortTextCount =
    data?.attempt.test.questions.filter((q) => q.type === 'SHORT_TEXT').length ??
    0;

  return (
    <div className="min-h-screen bg-bg">
      <AppHeader />

      <main id="main-content" className="mx-auto max-w-[680px] px-3.5 sm:px-6 py-5 sm:py-12">
        <button
          type="button"
          onClick={() => navigate('/home')}
          className="mb-4 sm:mb-6 inline-flex items-center gap-1.5 text-[13px] sm:text-[14px] text-text-2 hover:text-text cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          <span>Back to assessments</span>
        </button>

        {loading ? (
          <Card className="p-5 sm:p-8 space-y-3 sm:space-y-4">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-14 sm:h-16 w-36" />
            <Skeleton className="h-20 w-full" />
          </Card>
        ) : error || !data ? (
          <Card className="p-6 sm:p-8 text-center space-y-4">
            <p className="text-[14px] sm:text-[15px] text-state-error-fg">
              {error || 'Result not found.'}
            </p>
            <Button variant="secondary" onClick={() => navigate('/home')}>
              Return home
            </Button>
          </Card>
        ) : (
          <Card className="p-5 sm:p-10 rounded-dialog shadow-md space-y-5 sm:space-y-8">
            <div className="space-y-1.5 sm:space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge
                  tone={
                    data.attempt.status === 'EXPIRED' ? 'offline' : 'saved'
                  }
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {data.attempt.status === 'ENDED_BY_RECRUITER'
                    ? 'Submitted at test close'
                    : data.attempt.status === 'EXPIRED'
                      ? 'Expired at deadline'
                      : 'Submitted'}
                </Badge>
                {data.attempt.attemptNumber && (
                  <Badge tone="neutral">Attempt #{data.attempt.attemptNumber}</Badge>
                )}
              </div>
              <h1 className="type-h2 text-text">{data.attempt.test.title}</h1>
              <p className="text-[13px] sm:text-[14px] text-text-2">
                {data.attempt.test.roleTag}
              </p>
            </div>

            <div className="border-y border-border py-4 sm:py-8 flex flex-wrap items-end justify-between gap-3 sm:gap-4">
              <div>
                <p className="text-[12px] sm:text-[13px] font-medium text-text-3">
                  Automated objective score
                </p>
                <div
                  className="mt-1 sm:mt-2 type-display text-text tabular-nums"
                  data-testid="result-score"
                >
                  {data.attempt.score ?? 0}{' '}
                  <span className="text-[18px] sm:text-[28px] font-normal text-text-3">
                    / {data.attempt.maxScore ?? 0}
                  </span>
                </div>
              </div>
              {typeof data.attempt.test.passingScore === 'number' &&
                data.attempt.test.passingScore > 0 && (
                  <div className="text-left sm:text-right">
                    <span className="block text-[12px] text-text-3">
                      Passing threshold: {data.attempt.test.passingScore} marks (
                      {data.attempt.test.passingPercent ?? 60}%)
                    </span>
                    <Badge
                      className="mt-1"
                      tone={
                        (data.attempt.score ?? 0) >= data.attempt.test.passingScore
                          ? 'saved'
                          : 'neutral'
                      }
                    >
                      {(data.attempt.score ?? 0) >= data.attempt.test.passingScore
                        ? 'Passed threshold'
                        : 'Pending / below threshold'}
                    </Badge>
                  </div>
                )}
            </div>

            {data.evaluations ? (
              <div className="space-y-3">
                <h2 className="text-[15px] font-semibold text-text">
                  Question review &amp; explanations
                </h2>
                <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
                  {data.attempt.test.questions.map((q) => {
                    const field = data.fields.find(
                      (f) => f.fieldKey === `answer.${q.id}`
                    );
                    const ev = data.evaluations?.[q.id];
                    const formattedVal = Array.isArray(field?.value)
                      ? field.value.join(', ')
                      : field?.value !== null && field?.value !== undefined
                        ? String(field.value)
                        : '—';
                    return (
                      <div
                        key={q.id}
                        className="rounded-control border border-border bg-surface-2 p-3 text-[13px] space-y-1"
                      >
                        <div className="flex items-center justify-between text-[12px] text-text-3">
                          <span>
                            Q{q.order} · {q.type.replace('_', ' ')}
                          </span>
                          <span>{q.marks} marks</span>
                        </div>
                        <p className="font-medium text-text">{q.prompt}</p>
                        <p className="text-text-2">
                          Your answer: <span className="text-text">{formattedVal}</span>
                        </p>
                        {ev?.expectedAnswer !== null &&
                          ev?.expectedAnswer !== undefined && (
                            <p className="text-state-saved-fg">
                              Expected:{' '}
                              {Array.isArray(ev.expectedAnswer)
                                ? ev.expectedAnswer.join(', ')
                                : String(ev.expectedAnswer)}
                            </p>
                          )}
                        {ev?.explanation && (
                          <p className="text-text-3">{ev.explanation}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              data.attempt.test.status !== 'ENDED' && (
                <div
                  data-testid="answer-key-withheld-notice"
                  className="rounded-control border border-border bg-surface-2 px-3.5 py-2.5 text-[13px] text-text-2"
                >
                  Answer keys and explanations remain withheld until the assessment closes to protect grading integrity.
                </div>
              )
            )}

            <div className="space-y-3 text-[14px] text-text-2">
              <div className="flex items-center gap-2.5">
                <FileText className="h-4 w-4 text-text-3 shrink-0" />
                <span>
                  {answerFields.length} of {data.attempt.test.questions.length}{' '}
                  questions answered.
                </span>
              </div>
              {shortTextCount > 0 && (
                <p className="text-text-2">
                  {gradedShortCount > 0
                    ? `${gradedShortCount} of ${shortTextCount} short-answer responses graded by recruiter.`
                    : `${shortTextCount} short-answer ${shortTextCount === 1 ? 'response is' : 'responses are'} saved for recruiter review.`}
                </p>
              )}
              {flaggedCount > 0 && (
                <div className="rounded-control bg-state-offline-bg px-3.5 py-2.5 text-state-offline-fg flex items-center gap-2">
                  <Flag className="h-4 w-4 shrink-0" />
                  <span>
                    {flaggedCount}{' '}
                    {flaggedCount === 1 ? 'answer was' : 'answers were'} flagged
                    (late or over offline allowance) and excluded from the default
                    score pending recruiter review.
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button variant="secondary" onClick={() => navigate('/home')}>
                Back to assessments
              </Button>
              {data.attempt.test.status === 'PUBLISHED' &&
                new Date(data.attempt.test.windowEnd).getTime() > Date.now() &&
                (data.attempt.attemptCount ?? data.attempt.attemptNumber ?? 1) <
                  (data.attempt.test.maxAttempts ?? 1) && (
                  <Button
                    onClick={() => navigate(`/pretest/${data.attempt.test.id}`)}
                    data-testid="retake-assessment-btn"
                  >
                    Attempt again
                  </Button>
                )}
            </div>
          </Card>
        )}
      </main>
    </div>
  );
}
