import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, FileText, Flag } from 'lucide-react';
import { apiFetch } from '@/engine/api';
import { AppHeader } from '@/components/AppHeader';
import { Badge, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/controls';

interface ResultAttemptData {
  attempt: {
    id: string;
    status: string;
    score: number | null;
    maxScore: number | null;
    submittedAt: string | null;
    hasFlaggedActivity: boolean;
    test: {
      title: string;
      roleTag: string;
      questions: Array<{ id: string; type: 'MCQ' | 'SHORT_TEXT' }>;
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
    apiFetch<ResultAttemptData>(`/api/attempts/${attemptId}`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to load result');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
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

      <main id="main-content" className="mx-auto max-w-[680px] px-4 sm:px-6 py-12">
        <button
          type="button"
          onClick={() => navigate('/home')}
          className="mb-6 inline-flex items-center gap-1.5 text-[14px] text-text-2 hover:text-text cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          <span>Back to assessments</span>
        </button>

        {loading ? (
          <Card className="p-8 space-y-4">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-16 w-36" />
            <Skeleton className="h-20 w-full" />
          </Card>
        ) : error || !data ? (
          <Card className="p-8 text-center space-y-4">
            <p className="text-[15px] text-state-error-fg">
              {error || 'Result not found.'}
            </p>
            <Button variant="secondary" onClick={() => navigate('/home')}>
              Return home
            </Button>
          </Card>
        ) : (
          <Card className="p-8 sm:p-10 rounded-dialog shadow-md space-y-8">
            <div className="space-y-2">
              <div className="flex items-center gap-2">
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
              </div>
              <h1 className="type-h2 text-text">{data.attempt.test.title}</h1>
              <p className="text-[14px] text-text-2">
                {data.attempt.test.roleTag}
              </p>
            </div>

            <div className="border-y border-border py-8">
              <p className="text-[13px] font-medium text-text-3">
                Automated objective score
              </p>
              <div
                className="mt-2 type-display text-text tabular-nums"
                data-testid="result-score"
              >
                {data.attempt.score ?? 0}{' '}
                <span className="text-[28px] font-normal text-text-3">
                  / {data.attempt.maxScore ?? 0}
                </span>
              </div>
            </div>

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

            <Button variant="secondary" onClick={() => navigate('/home')}>
              Back to assessments
            </Button>
          </Card>
        )}
      </main>
    </div>
  );
}
