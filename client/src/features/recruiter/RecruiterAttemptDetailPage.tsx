import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ClockAlert,
  ClockPlus,
  CloudOff,
  Flag,
  PencilLine,
  Play,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  StopCircle,
  Wifi,
} from 'lucide-react';
import { toast } from 'sonner';
import { countWords } from '@savepoint/shared';
import { apiFetch, isEffectivelyOnline } from '@/engine/api';
import { idbGetMeta, idbSetMeta } from '@/engine/store/idb';
import { formatDuration } from '@/lib/utils';
import { Badge, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/controls';
import { Input } from '@/components/ui/input';
import { DiagramImage } from '@/components/DiagramImage';
import { RecruiterShell } from './RecruiterShell';

interface AttemptEventItem {
  id: string;
  type: string;
  deviceId: string | null;
  epoch: number | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

interface AttemptFieldItem {
  fieldKey: string;
  value: unknown;
  version: number;
  isFlagged: boolean;
  flagReason: string | null;
  flagOverride: 'INCLUDED' | 'EXCLUDED' | null;
  manualScore: number | null;
  graderNote: string | null;
  updatedByDevice: string;
}

interface AttemptDetailData {
  attempt: {
    id: string;
    status: string;
    startedAt: string;
    deadlineAt: string;
    submittedAt: string | null;
    sessionEpoch: number;
    score: number | null;
    maxScore: number | null;
    offlineUsedMs: number;
    hasFlaggedActivity: boolean;
    candidate: {
      name: string;
      email: string;
      college?: string | null;
      branch?: string | null;
    };
    test: {
      title: string;
      roleTag: string;
      questions: Array<{
        id: string;
        order: number;
        type: 'MCQ' | 'SINGLE_CHOICE' | 'MULTI_CHOICE' | 'INTEGER' | 'SHORT_TEXT';
        difficulty?: string;
        allowMultiple?: boolean;
        prompt: string;
        correctOption?: string | null;
        correctOptions?: string[] | null;
        correctInteger?: number | null;
        explanation?: string | null;
        minWords?: number | null;
        maxWords?: number | null;
        imageId?: string | null;
        imageAlt?: string | null;
        marks: number;
      }>;
    };
    events: AttemptEventItem[];
  };
  fields: AttemptFieldItem[];
  opsCount: number;
}

const EVENT_META: Record<
  string,
  {
    label: string;
    icon: React.ReactNode;
    tone: 'neutral' | 'accent' | 'saved' | 'offline' | 'attention' | 'error';
  }
> = {
  STARTED: {
    label: 'Attempt started',
    icon: <Play className="h-4 w-4" strokeWidth={1.75} />,
    tone: 'accent',
  },
  OFFLINE_START: {
    label: 'Disconnected / went offline',
    icon: <CloudOff className="h-4 w-4" strokeWidth={1.75} />,
    tone: 'offline',
  },
  OFFLINE_END: {
    label: 'Offline period synced',
    icon: <Wifi className="h-4 w-4" strokeWidth={1.75} />,
    tone: 'saved',
  },
  TAKEOVER: {
    label: 'Device takeover',
    icon: <Smartphone className="h-4 w-4" strokeWidth={1.75} />,
    tone: 'attention',
  },
  LATE_ANSWER_FLAGGED: {
    label: 'Late / over-budget answer flagged',
    icon: <Flag className="h-4 w-4" strokeWidth={1.75} />,
    tone: 'offline',
  },
  EXTENDED: {
    label: 'Deadline extended',
    icon: <ClockPlus className="h-4 w-4" strokeWidth={1.75} />,
    tone: 'accent',
  },
  ENDED: {
    label: 'Ended by recruiter',
    icon: <StopCircle className="h-4 w-4" strokeWidth={1.75} />,
    tone: 'error',
  },
  EXPIRED: {
    label: 'Expired at deadline',
    icon: <ClockAlert className="h-4 w-4" strokeWidth={1.75} />,
    tone: 'offline',
  },
  SUBMITTED: {
    label: 'Attempt submitted',
    icon: <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />,
    tone: 'saved',
  },
  FLAG_OVERRIDE: {
    label: 'Recruiter flag decision',
    icon: <ShieldCheck className="h-4 w-4" strokeWidth={1.75} />,
    tone: 'accent',
  },
  MANUAL_GRADED: {
    label: 'Short answer graded',
    icon: <PencilLine className="h-4 w-4" strokeWidth={1.75} />,
    tone: 'saved',
  },
};

export function RecruiterAttemptDetailPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<AttemptDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [gradeInputs, setGradeInputs] = useState<
    Record<string, { score: string; note: string }>
  >({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadDetail = useCallback(async () => {
    if (!attemptId) return;
    const cacheKey = `cachedRecruiterAttempt:${attemptId}`;
    const hydrateState = (res: AttemptDetailData) => {
      setData(res);
      const initialGrades: Record<string, { score: string; note: string }> = {};
      for (const q of res.attempt.test.questions) {
        if (q.type === 'SHORT_TEXT') {
          const f = res.fields.find((item) => item.fieldKey === `answer.${q.id}`);
          initialGrades[q.id] = {
            score:
              f?.manualScore !== null && f?.manualScore !== undefined
                ? String(f.manualScore)
                : '',
            note: f?.graderNote ?? '',
          };
        }
      }
      setGradeInputs(initialGrades);
    };

    try {
      if (isEffectivelyOnline()) {
        const res = await apiFetch<AttemptDetailData>(
          `/api/recruiter/attempts/${attemptId}`
        );
        await idbSetMeta(cacheKey, res);
        hydrateState(res);
      } else {
        const cached = await idbGetMeta<AttemptDetailData>(cacheKey);
        if (cached) {
          hydrateState(cached);
        } else {
          setError('Submission details are not cached locally for offline viewing.');
        }
      }
    } catch (err) {
      const cached = await idbGetMeta<AttemptDetailData>(cacheKey);
      if (cached) {
        hydrateState(cached);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load attempt');
      }
    } finally {
      setLoading(false);
    }
  }, [attemptId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const handleFlagOverride = async (
    fieldKey: string,
    override: 'INCLUDED' | 'EXCLUDED'
  ) => {
    if (!attemptId) return;
    setBusyKey(fieldKey);
    try {
      await apiFetch(
        `/api/recruiter/attempts/${attemptId}/fields/${encodeURIComponent(fieldKey)}/override`,
        {
          method: 'POST',
          body: JSON.stringify({ override }),
        }
      );
      toast.success(
        override === 'INCLUDED'
          ? 'Flagged answer included in score'
          : 'Flagged answer excluded from score'
      );
      await loadDetail();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Unable to update flag override'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveGrade = async (questionId: string, maxMarks: number) => {
    if (!attemptId) return;
    const entry = gradeInputs[questionId] ?? { score: '', note: '' };
    const parsedScore = Number(entry.score);
    if (
      entry.score.trim() === '' ||
      !Number.isInteger(parsedScore) ||
      parsedScore < 0 ||
      parsedScore > maxMarks
    ) {
      toast.error(`Enter a whole number between 0 and ${maxMarks}`);
      return;
    }

    setBusyKey(questionId);
    try {
      await apiFetch(
        `/api/recruiter/attempts/${attemptId}/questions/${questionId}/grade`,
        {
          method: 'POST',
          body: JSON.stringify({
            score: parsedScore,
            note: entry.note.trim() || undefined,
          }),
        }
      );
      toast.success('Short-answer grade saved');
      await loadDetail();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save grade');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <RecruiterShell>
      <div className="space-y-6">
        <button
          type="button"
          onClick={() => navigate('/recruiter/attempts')}
          className="inline-flex items-center gap-1.5 text-[14px] text-text-2 hover:text-text cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          <span>Back to attempts</span>
        </button>

        {loading ? (
          <Card className="p-6 space-y-4">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-32 w-full" />
          </Card>
        ) : error || !data ? (
          <Card className="p-8 text-center space-y-3">
            <p className="text-[14px] text-state-error-fg">
              {error || 'Attempt not found'}
            </p>
            <Button
              variant="secondary"
              onClick={() => navigate('/recruiter/attempts')}
            >
              <RefreshCw className="h-4 w-4" />
              <span>Return to list</span>
            </Button>
          </Card>
        ) : (
          <div className="space-y-4 sm:space-y-6">
            {/* Summary Header */}
            <Card className="p-4 sm:p-6 flex flex-wrap items-start justify-between gap-4 sm:gap-6">
              <div className="space-y-1 sm:space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="type-h2 text-text">
                    {data.attempt.candidate.name}
                  </h1>
                  <Badge tone="neutral">{data.attempt.status}</Badge>
                  {data.attempt.hasFlaggedActivity && (
                    <Badge tone="offline">Flagged activity</Badge>
                  )}
                </div>
                <p className="text-[13px] sm:text-[14px] text-text-2">
                  {data.attempt.candidate.email}
                  {data.attempt.candidate.college
                    ? ` · ${data.attempt.candidate.college}`
                    : ''}
                  {data.attempt.candidate.branch
                    ? ` · ${data.attempt.candidate.branch}`
                    : ''}
                </p>
                <p className="text-[12px] sm:text-[13px] text-text-3">
                  {data.attempt.test.title} · Epoch {data.attempt.sessionEpoch} ·{' '}
                  {data.opsCount} synced operations · Offline used{' '}
                  {formatDuration(Math.floor(data.attempt.offlineUsedMs / 1000))}
                </p>
              </div>

              <div className="text-left sm:text-right">
                <span className="text-[12px] text-text-3 block">
                  Total score
                </span>
                <span
                  className="type-h1 text-text tabular-nums"
                  data-testid="recruiter-attempt-score"
                >
                  {data.attempt.score ?? 0}{' '}
                  <span className="text-[16px] sm:text-[20px] font-normal text-text-3">
                    / {data.attempt.maxScore ?? 0}
                  </span>
                </span>
              </div>
            </Card>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
              {/* Event Timeline */}
              <Card className="lg:col-span-5 p-4 sm:p-6 space-y-4 sm:space-y-5">
                <h2 className="type-h3 text-text">Audit Event Timeline</h2>
                <ol className="relative border-l border-border ml-3 space-y-5">
                  {data.attempt.events.map((ev) => {
                    const meta = EVENT_META[ev.type] ?? {
                      label: ev.type,
                      icon: <Play className="h-4 w-4" />,
                      tone: 'neutral' as const,
                    };
                    return (
                      <li key={ev.id} className="pl-6 relative">
                        <span className="absolute -left-[13px] top-0.5 flex h-6 w-6 items-center justify-center rounded-pill border border-border bg-surface text-text-2">
                          {meta.icon}
                        </span>
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[14px] font-medium text-text">
                              {meta.label}
                            </span>
                            {ev.epoch && (
                              <span className="font-mono text-[11px] text-text-3">
                                e{ev.epoch}
                              </span>
                            )}
                          </div>
                          <time className="block text-[12px] text-text-3 font-mono">
                            {new Date(ev.createdAt).toLocaleString()}
                          </time>
                          {ev.metadata && Object.keys(ev.metadata).length > 0 && (
                            <pre className="mt-1 rounded bg-surface-2 p-2 text-[11px] font-mono text-text-2 overflow-x-auto">
                              {JSON.stringify(ev.metadata, null, 2)}
                            </pre>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </Card>

              {/* Responses, Flag Overrides & Short-Answer Grading */}
              <Card className="lg:col-span-7 p-6 space-y-4">
                <h2 className="type-h3 text-text">Submitted Responses</h2>
                <div className="space-y-3">
                  {data.attempt.test.questions.map((q) => {
                    const fieldKey = `answer.${q.id}`;
                    const field = data.fields.find((f) => f.fieldKey === fieldKey);
                    const rawVal = field?.value;
                    const isMulti =
                      q.type === 'MULTI_CHOICE' || (q.type === 'MCQ' && Boolean(q.allowMultiple));
                    const isSingle =
                      q.type === 'SINGLE_CHOICE' || (q.type === 'MCQ' && !q.allowMultiple);
                    const parsedMulti: string[] = isMulti
                      ? Array.isArray(rawVal)
                        ? rawVal.map(String)
                        : typeof rawVal === 'string' && rawVal.startsWith('[')
                          ? (JSON.parse(rawVal) as unknown[]).map(String)
                          : rawVal
                            ? [String(rawVal)]
                            : []
                      : [];
                    const val = isMulti
                      ? parsedMulti.length > 0
                        ? parsedMulti.join(', ')
                        : null
                      : rawVal !== null && rawVal !== undefined && String(rawVal).trim() !== ''
                        ? String(rawVal)
                        : null;

                    const isCorrect = (() => {
                      if (!val) return false;
                      if (isSingle) return val === q.correctOption;
                      if (isMulti) {
                        const expected = Array.isArray(q.correctOptions)
                          ? [...q.correctOptions].sort()
                          : [];
                        const got = [...parsedMulti].sort();
                        return (
                          expected.length > 0 &&
                          got.length === expected.length &&
                          got.every((v, idx) => v === expected[idx])
                        );
                      }
                      if (q.type === 'INTEGER') {
                        return (
                          /^-?\d+$/.test(val.trim()) &&
                          q.correctInteger !== null &&
                          Number(val.trim()) === q.correctInteger
                        );
                      }
                      return false;
                    })();
                    const isAutoGradable = q.type !== 'SHORT_TEXT';
                    const wordCount = q.type === 'SHORT_TEXT' ? countWords(val ?? '') : 0;
                    const underMinWords =
                      q.type === 'SHORT_TEXT' &&
                      Boolean(val) &&
                      q.minWords !== null &&
                      q.minWords !== undefined &&
                      wordCount < q.minWords;
                    const overMaxWords =
                      q.type === 'SHORT_TEXT' &&
                      Boolean(val) &&
                      q.maxWords !== null &&
                      q.maxWords !== undefined &&
                      wordCount > q.maxWords;
                    const isIncluded =
                      field?.flagOverride === 'INCLUDED' ||
                      (!field?.isFlagged && field?.flagOverride !== 'EXCLUDED');
                    const gradeInput = gradeInputs[q.id] ?? { score: '', note: '' };

                    return (
                      <div
                        key={q.id}
                        className="rounded-card border border-border bg-surface-2 p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[12px] font-medium text-text-3">
                            Q{q.order} · {q.type.replace('_', ' ')}
                            {q.difficulty ? ` · ${q.difficulty}` : ''} · {q.marks}m
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {q.type === 'SHORT_TEXT' && val && (
                              <Badge
                                tone={
                                  underMinWords || overMaxWords
                                    ? 'attention'
                                    : 'neutral'
                                }
                              >
                                {wordCount}w
                                {underMinWords
                                  ? ` (min ${q.minWords})`
                                  : overMaxWords
                                    ? ` (max ${q.maxWords})`
                                    : ''}
                              </Badge>
                            )}
                            {field?.isFlagged && (
                              <Badge tone="offline">
                                Flagged ({field.flagReason || 'late'})
                              </Badge>
                            )}
                            {field?.isFlagged && (
                              <Badge tone={isIncluded ? 'saved' : 'neutral'}>
                                {isIncluded ? 'Included in score' : 'Excluded'}
                              </Badge>
                            )}
                            {isAutoGradable && val && (
                              <Badge tone={isCorrect ? 'saved' : 'error'}>
                                {isCorrect ? 'Correct' : 'Incorrect'}
                              </Badge>
                            )}
                            {q.type === 'SHORT_TEXT' &&
                              field?.manualScore !== null &&
                              field?.manualScore !== undefined && (
                                <Badge tone="saved">
                                  Graded: {field.manualScore} / {q.marks}
                                </Badge>
                              )}
                          </div>
                        </div>

                        <p className="text-[14px] font-medium text-text">
                          {q.prompt}
                        </p>

                        {q.imageId && (
                          <DiagramImage imageId={q.imageId} alt={q.imageAlt} />
                        )}

                        <div className="rounded-control border border-border bg-surface p-3 text-[13px] text-text">
                          {val || (
                            <span className="text-text-3">No answer provided</span>
                          )}
                        </div>

                        {isAutoGradable && (
                          <p className="text-[12px] text-text-3">
                            Expected:{' '}
                            <span className="font-medium text-text-2">
                              {isMulti
                                ? (q.correctOptions ?? []).join(', ')
                                : q.type === 'INTEGER'
                                  ? String(q.correctInteger ?? '—')
                                  : q.correctOption ?? '—'}
                            </span>
                          </p>
                        )}

                        {/* Include / Exclude Flagged Answer Controls */}
                        {field?.isFlagged && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <span className="text-[12px] text-text-2">
                              Recruiter decision for flagged response:
                            </span>
                            <div className="flex items-center gap-2">
                              <Button
                                size="sm"
                                variant={isIncluded ? 'primary' : 'secondary'}
                                disabled={busyKey === fieldKey}
                                onClick={() =>
                                  void handleFlagOverride(fieldKey, 'INCLUDED')
                                }
                                data-testid={`include-flagged-${q.id}`}
                              >
                                <Check className="h-3.5 w-3.5" />
                                <span>Include in score</span>
                              </Button>
                              <Button
                                size="sm"
                                variant={!isIncluded ? 'primary' : 'secondary'}
                                disabled={busyKey === fieldKey}
                                onClick={() =>
                                  void handleFlagOverride(fieldKey, 'EXCLUDED')
                                }
                                data-testid={`exclude-flagged-${q.id}`}
                              >
                                <span>Exclude</span>
                              </Button>
                            </div>
                          </div>
                        )}

                        {/* Manual Short-Answer Grading */}
                        {q.type === 'SHORT_TEXT' && (
                          <div className="pt-2 border-t border-border flex flex-col sm:flex-row sm:items-end gap-2.5">
                            <div className="w-28 space-y-1">
                              <label
                                htmlFor={`grade-score-${q.id}`}
                                className="block text-[12px] font-medium text-text-2"
                              >
                                Marks (0–{q.marks})
                              </label>
                              <Input
                                id={`grade-score-${q.id}`}
                                type="number"
                                min={0}
                                max={q.marks}
                                value={gradeInput.score}
                                onChange={(e) =>
                                  setGradeInputs((prev) => ({
                                    ...prev,
                                    [q.id]: { ...gradeInput, score: e.target.value },
                                  }))
                                }
                                data-testid={`grade-input-${q.id}`}
                              />
                            </div>
                            <div className="flex-1 space-y-1">
                              <label
                                htmlFor={`grade-note-${q.id}`}
                                className="block text-[12px] font-medium text-text-2"
                              >
                                Feedback note (optional)
                              </label>
                              <Input
                                id={`grade-note-${q.id}`}
                                placeholder="Concise feedback for candidate"
                                value={gradeInput.note}
                                onChange={(e) =>
                                  setGradeInputs((prev) => ({
                                    ...prev,
                                    [q.id]: { ...gradeInput, note: e.target.value },
                                  }))
                                }
                              />
                            </div>
                            <Button
                              size="sm"
                              disabled={busyKey === q.id}
                              onClick={() => void handleSaveGrade(q.id, q.marks)}
                              data-testid={`save-grade-${q.id}`}
                            >
                              {busyKey === q.id ? 'Saving…' : 'Save grade'}
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Card>
            </div>
          </div>
        )}
      </div>
    </RecruiterShell>
  );
}
