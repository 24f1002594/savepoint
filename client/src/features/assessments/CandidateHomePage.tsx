import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Clock,
  Compass,
  Cpu,
  FileText,
  Layers,
  RefreshCw,
} from 'lucide-react';
import { apiFetch } from '@/engine/api';
import {
  enqueueFieldChange,
  hydrateEntitiesFromServer,
} from '@/engine/outbox/outbox';
import {
  fetchResumeCandidate,
  getAllLocalSnapshots,
  type RemoteResumeCandidate,
} from '@/engine/snapshots/snapshots';
import { idbGetMeta, idbSetMeta } from '@/engine/store/idb';
import { useEngineStore } from '@/engine/store/useEngineStore';
import { subscribeSocketEvents } from '@/engine/sync/socketClient';
import { cn } from '@/lib/utils';
import { AppHeader } from '@/components/AppHeader';
import { ResumeCard } from '@/components/ResumeCard';
import { Badge, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/controls';

export interface CandidateTestItem {
  id: string;
  title: string;
  roleTag: string;
  description: string;
  instructions?: string | null;
  coverTone: string;
  durationSec: number;
  totalMarks?: number;
  passingScore?: number;
  passingPercent?: number;
  windowStart: string;
  windowEnd: string;
  status: 'DRAFT' | 'PUBLISHED' | 'ENDED';
  offlineBudgetSec: number;
  graceSec: number;
  maxAttempts?: number;
  questionCount: number;
  attempt: {
    id: string;
    attemptNumber?: number;
    status: string;
    startedAt: string;
    deadlineAt: string;
    submittedAt?: string | null;
    activeDeviceId: string;
    sessionEpoch: number;
    score?: number | null;
    maxScore?: number | null;
  } | null;
  attemptCount?: number;
  attemptHistory?: Array<{
    id: string;
    attemptNumber?: number;
    status: string;
    score?: number | null;
    maxScore?: number | null;
  }>;
}

type FilterKey = 'all' | 'available' | 'in_progress' | 'completed';

const COVER_STYLES: Record<string, { bg: string; fg: string; icon: React.ReactNode }> = {
  indigo: {
    bg: 'bg-[#EEF2FF] dark:bg-[#1E2447]',
    fg: 'text-[#3B5BDB] dark:text-[#7C93F5]',
    icon: <Layers className="h-7 w-7" strokeWidth={1.75} />,
  },
  emerald: {
    bg: 'bg-[#ECFDF3] dark:bg-[#0F291A]',
    fg: 'text-[#15803D] dark:text-[#4ADE80]',
    icon: <Cpu className="h-7 w-7" strokeWidth={1.75} />,
  },
  amber: {
    bg: 'bg-[#FFF7E6] dark:bg-[#291D09]',
    fg: 'text-[#B45309] dark:text-[#FBBF24]',
    icon: <Compass className="h-7 w-7" strokeWidth={1.75} />,
  },
};

export function CandidateHomePage() {
  const navigate = useNavigate();
  const { user, online, deviceId, setActiveSession } = useEngineStore();
  const [tests, setTests] = useState<CandidateTestItem[]>([]);
  const [resumeCandidate, setResumeCandidate] =
    useState<RemoteResumeCandidate | null>(null);
  const [filter, setFilter] = useState<FilterKey>(() => {
    try {
      const saved = localStorage.getItem(
        `savepoint-home-filter:${user?.id ?? 'anon'}`
      );
      if (
        saved === 'all' ||
        saved === 'available' ||
        saved === 'in_progress' ||
        saved === 'completed'
      ) {
        return saved;
      }
    } catch {
      // Ignore storage error
    }
    return 'all';
  });

  const changeFilter = (next: FilterKey) => {
    setFilter(next);
    try {
      localStorage.setItem(`savepoint-home-filter:${user?.id ?? 'anon'}`, next);
    } catch {
      // Ignore storage error
    }
    if (user?.id) {
      enqueueFieldChange(
        {
          entityType: 'candidate_details',
          entityId: user.id,
          fieldKey: 'homeFilter',
          value: next,
          epoch: 1,
        },
        true
      );
    }
  };
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadHome = useCallback(async () => {
    setError(null);
    setActiveSession({ workflow: 'home', entityId: null, step: 0 });
    try {
      if (online) {
        const [testsRes, remoteResume, prefRes] = await Promise.all([
          apiFetch<{ tests: CandidateTestItem[] }>('/api/tests'),
          fetchResumeCandidate(),
          user?.id
            ? apiFetch<{
                fields: Array<{ fieldKey: string; value: unknown; version: number }>;
              }>(`/api/entities/candidate_details/${encodeURIComponent(user.id)}`).catch(
                () => ({ fields: [] })
              )
            : Promise.resolve({ fields: [] }),
        ]);
        if (user?.id && prefRes.fields.length > 0) {
          const prefMap = await hydrateEntitiesFromServer(
            'candidate_details',
            user.id,
            prefRes.fields
          );
          const syncedFilter = prefMap.homeFilter?.value;
          if (
            syncedFilter === 'all' ||
            syncedFilter === 'available' ||
            syncedFilter === 'in_progress' ||
            syncedFilter === 'completed'
          ) {
            setFilter(syncedFilter);
            try {
              localStorage.setItem(`savepoint-home-filter:${user.id}`, syncedFilter);
            } catch {
              // Ignore storage error
            }
          }
        }
        setTests(testsRes.tests);
        await idbSetMeta('cachedTests', testsRes.tests);
        if (remoteResume) {
          setResumeCandidate(remoteResume);
        } else {
          // Check local IDB snapshot if no remote one exists yet
          const locals = await getAllLocalSnapshots();
          const activeLocal = locals.find((s) => s.workflow === 'attempt');
          const matchingTest = testsRes.tests.find(
            (t) => t.attempt?.id === activeLocal?.entityId
          );
          if (activeLocal && matchingTest?.attempt?.status === 'IN_PROGRESS') {
            setResumeCandidate({
              snapshot: activeLocal,
              fromOtherDevice: activeLocal.deviceId !== deviceId,
              attemptMeta: {
                id: matchingTest.attempt.id,
                status: matchingTest.attempt.status,
                deadlineAt: matchingTest.attempt.deadlineAt,
                activeDeviceId: matchingTest.attempt.activeDeviceId,
                sessionEpoch: matchingTest.attempt.sessionEpoch,
                testTitle: matchingTest.title,
                totalQuestions: matchingTest.questionCount,
              },
            });
          } else {
            setResumeCandidate(null);
          }
        }
      } else {
        const cached = await idbGetMeta<CandidateTestItem[]>('cachedTests');
        setTests(cached ?? []);
      }
    } catch (err) {
      const cached = await idbGetMeta<CandidateTestItem[]>('cachedTests');
      if (cached && cached.length > 0) {
        setTests(cached);
      } else {
        setError(
          err instanceof Error ? err.message : 'Unable to load assessments'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [online, deviceId, setActiveSession]);

  useEffect(() => {
    void loadHome();
  }, [loadHome]);

  useEffect(() => {
    return subscribeSocketEvents((event) => {
      if (
        event === 'snapshot:updated' ||
        event === 'test:ended' ||
        event === 'test:extended'
      ) {
        void loadHome();
      }
    });
  }, [loadHome]);

  const filteredTests = tests.filter((t) => {
    const attemptStatus = t.attempt?.status;
    if (filter === 'available') {
      return !attemptStatus && t.status === 'PUBLISHED';
    }
    if (filter === 'in_progress') {
      return attemptStatus === 'IN_PROGRESS';
    }
    if (filter === 'completed') {
      return (
        attemptStatus === 'SUBMITTED' ||
        attemptStatus === 'ENDED_BY_RECRUITER' ||
        attemptStatus === 'EXPIRED'
      );
    }
    return true;
  });

  const handleCardAction = (test: CandidateTestItem) => {
    if (!test.attempt) {
      navigate(`/pretest/${test.id}`);
    } else if (test.attempt.status === 'IN_PROGRESS') {
      navigate(`/attempt/${test.attempt.id}`);
    } else {
      navigate(`/result/${test.attempt.id}`);
    }
  };

  const handleResume = () => {
    if (!resumeCandidate) return;
    const snap = resumeCandidate.snapshot;
    if (snap.workflow === 'attempt') {
      navigate(`/attempt/${snap.entityId}?resume=1`);
    } else if (snap.workflow === 'pre_test') {
      navigate(`/pretest/${snap.entityId}`);
    }
  };

  const firstName = user?.name?.split(' ')[0] || 'there';

  return (
    <div className="min-h-screen bg-bg">
      <AppHeader />

      <main
        id="main-content"
        className="mx-auto max-w-[1200px] px-3.5 sm:px-6 py-5 sm:py-12 space-y-5 sm:space-y-10"
      >
        <section className="space-y-1 sm:space-y-2">
          <h1 className="type-display text-text">Welcome back, {firstName}</h1>
          <p className="text-[14px] sm:text-[16px] text-text-2">
            Your assessments save continuously and stay synced across every
            device.
          </p>
        </section>

        {resumeCandidate && (
          <section aria-label="Resume interrupted assessment">
            <ResumeCard candidate={resumeCandidate} onResume={handleResume} />
          </section>
        )}

        <section className="space-y-4 sm:space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
            <div
              className="flex flex-wrap items-center gap-1.5 sm:gap-2"
              role="tablist"
              aria-label="Filter assessments"
            >
              {(
                [
                  ['all', 'All'],
                  ['available', 'Available'],
                  ['in_progress', 'In progress'],
                  ['completed', 'Completed'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={filter === key}
                  onClick={() => changeFilter(key)}
                  className={cn(
                    'h-8 sm:h-9 rounded-pill border px-3 sm:px-4 text-[12px] sm:text-[14px] font-medium transition-colors cursor-pointer',
                    filter === key
                      ? 'border-accent bg-accent text-white'
                      : 'border-border bg-surface text-text-2 hover:border-border-strong hover:text-text'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-5">
              {Array.from({ length: 4 }).map((_, i) => (
                <Card key={i} className="overflow-hidden flex flex-col">
                  <Skeleton className="h-20 sm:h-28 rounded-none" />
                  <div className="p-4 sm:p-5 space-y-2.5 sm:space-y-3 flex-1">
                    <Skeleton className="h-5 w-3/4" />
                    <Skeleton className="h-4 w-1/2" />
                    <Skeleton className="h-10 sm:h-12 w-full" />
                    <Skeleton className="h-9 sm:h-10 w-full mt-3 sm:mt-4" />
                  </div>
                </Card>
              ))}
            </div>
          ) : error ? (
            <Card className="p-6 sm:p-8 text-center space-y-3 sm:space-y-4">
              <p className="text-[14px] sm:text-[15px] text-state-error-fg">{error}</p>
              <Button variant="secondary" onClick={() => void loadHome()}>
                <RefreshCw className="h-4 w-4" strokeWidth={1.75} />
                <span>Retry</span>
              </Button>
            </Card>
          ) : filteredTests.length === 0 ? (
            <Card className="p-8 sm:p-12 text-center space-y-3 sm:space-y-4">
              <div className="mx-auto flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-pill bg-accent-soft text-accent">
                <FileText className="h-5 w-5" strokeWidth={1.75} />
              </div>
              <div className="space-y-1">
                <h3 className="type-h3 text-text">No assessments here</h3>
                <p className="text-[13px] sm:text-[14px] text-text-2">
                  Nothing matches the selected filter right now.
                </p>
              </div>
              {filter !== 'all' && (
                <Button variant="secondary" onClick={() => setFilter('all')}>
                  Show all assessments
                </Button>
              )}
            </Card>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-5">
              {filteredTests.map((test) => {
                const cover =
                  COVER_STYLES[test.coverTone] ?? COVER_STYLES.indigo;
                const status = test.attempt?.status;
                const isWindowClosed =
                  new Date(test.windowEnd).getTime() < Date.now();
                const badge =
                  status === 'IN_PROGRESS'
                    ? { tone: 'accent' as const, label: 'In progress' }
                    : status === 'SUBMITTED' ||
                        status === 'ENDED_BY_RECRUITER' ||
                        status === 'EXPIRED'
                      ? { tone: 'saved' as const, label: 'Completed' }
                      : test.status === 'ENDED' || isWindowClosed
                        ? { tone: 'neutral' as const, label: 'Closed' }
                        : { tone: 'neutral' as const, label: 'Available' };

                const actionLabel =
                  status === 'IN_PROGRESS'
                    ? 'Resume assessment'
                    : status === 'SUBMITTED' ||
                        status === 'ENDED_BY_RECRUITER' ||
                        status === 'EXPIRED'
                      ? 'View result'
                      : isWindowClosed || test.status === 'ENDED'
                        ? 'Window closed'
                        : 'Review rules & start';

                return (
                  <Card
                    key={test.id}
                    data-testid={`test-card-${test.id}`}
                    className="overflow-hidden flex flex-col transition-all duration-200 ease-calm hover:-translate-y-0.5 hover:shadow-md"
                  >
                    <div
                      className={cn(
                        'h-20 sm:h-28 px-4 sm:px-5 flex items-center justify-between',
                        cover.bg,
                        cover.fg
                      )}
                    >
                      {cover.icon}
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                    </div>

                    <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-3.5 sm:gap-5">
                      <div className="space-y-1.5 sm:space-y-2">
                        <p className="text-[11px] sm:text-[12px] font-medium text-text-3">
                          {test.roleTag}
                        </p>
                        <h3 className="text-[16px] sm:text-[17px] leading-[22px] sm:leading-[24px] font-semibold text-text">
                          {test.title}
                        </h3>
                        <p className="text-[13px] sm:text-[14px] leading-5 text-text-2 line-clamp-2">
                          {test.description}
                        </p>
                      </div>

                      <div className="space-y-3 sm:space-y-4">
                        <div className="flex items-center justify-between text-[12px] sm:text-[13px] text-text-2 border-t border-border pt-2.5 sm:pt-3 tabular-nums">
                          <span className="inline-flex items-center gap-1.5">
                            <Clock className="h-3.5 w-3.5 text-text-3" strokeWidth={1.75} />
                            {Math.round(test.durationSec / 60)} min
                          </span>
                          <span>
                            {test.questionCount} questions
                            {(test.attemptCount ?? 0) > 1
                              ? ` · ${test.attemptCount} attempts`
                              : ''}
                          </span>
                        </div>

                        {test.attempt &&
                        status !== 'IN_PROGRESS' &&
                        test.status === 'PUBLISHED' &&
                        !isWindowClosed &&
                        (test.attemptCount ?? 0) < (test.maxAttempts ?? 1) ? (
                          <div className="grid grid-cols-2 gap-2">
                            <Button
                              variant="secondary"
                              onClick={() => handleCardAction(test)}
                            >
                              {actionLabel}
                            </Button>
                            <Button
                              variant="primary"
                              onClick={() => navigate(`/pretest/${test.id}`)}
                              data-testid={`retake-test-${test.id}`}
                            >
                              Attempt again
                            </Button>
                          </div>
                        ) : (
                          <Button
                            variant={
                              status === 'IN_PROGRESS' ? 'primary' : 'secondary'
                            }
                            className="w-full"
                            disabled={
                              !test.attempt &&
                              (test.status !== 'PUBLISHED' || isWindowClosed)
                            }
                            onClick={() => handleCardAction(test)}
                          >
                            {actionLabel}
                          </Button>
                        )}
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
