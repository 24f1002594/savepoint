import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CheckCircle2, CloudOff, Clock } from 'lucide-react';
import { apiFetch, isEffectivelyOnline } from '@/engine/api';
import {
  enqueueFieldChange,
  flushOutbox,
  flushPendingDebounces,
  hydrateEntitiesFromServer,
} from '@/engine/outbox/outbox';
import {
  captureSnapshot,
  clearRemoteSnapshot,
  deleteLocalSnapshot,
  resolveLatestSnapshot,
} from '@/engine/snapshots/snapshots';
import {
  idbGetEntityFields,
  idbGetMeta,
  idbSetMeta,
} from '@/engine/store/idb';
import { useEngineStore, type AuthUser } from '@/engine/store/useEngineStore';
import { AppHeader } from '@/components/AppHeader';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox, Skeleton } from '@/components/ui/controls';
import { Input } from '@/components/ui/input';
import type { CandidateTestItem } from './CandidateHomePage';

export function PreTestPage() {
  const { testId } = useParams<{ testId: string }>();
  const navigate = useNavigate();
  const { user, online, deviceId, setActiveSession } = useEngineStore();

  const [test, setTest] = useState<CandidateTestItem | null>(null);
  const [name, setName] = useState(user?.name || '');
  const [college, setCollege] = useState(user?.college || '');
  const [branch, setBranch] = useState(user?.branch || '');
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const consentRef = useRef(consent);
  consentRef.current = consent;
  const testTitleRef = useRef('Pre-test confirmation');
  testTitleRef.current = test?.title ?? 'Pre-test confirmation';

  useEffect(() => {
    setActiveSession({
      workflow: 'pre_test',
      entityId: testId ?? null,
      step: 0,
    });

    let active = true;
    async function load() {
      const hydrateFromOfflineCache = async (): Promise<boolean> => {
        const cachedTests = await idbGetMeta<CandidateTestItem[]>('cachedTests');
        const found = cachedTests?.find((t) => t.id === testId) ?? null;
        if (!found || !active) return false;
        setTest(found);

        const cachedUser = user ?? (await idbGetMeta<AuthUser>('cachedUser'));
        const uid = cachedUser?.id;
        const map: Record<string, unknown> = {};
        if (uid) {
          const localFields = await idbGetEntityFields('candidate_details', uid);
          for (const f of localFields) {
            map[f.fieldKey] = f.value;
          }
        }
        setName(String(map.name ?? cachedUser?.name ?? ''));
        setCollege(String(map.college ?? cachedUser?.college ?? ''));
        setBranch(String(map.branch ?? cachedUser?.branch ?? ''));

        if (testId) {
          const snap = await resolveLatestSnapshot('pre_test', testId);
          if (active && snap) {
            if (typeof snap.transient.unsavedDrafts?.consent === 'boolean') {
              setConsent(snap.transient.unsavedDrafts.consent);
            }
            requestAnimationFrame(() => {
              window.scrollTo(0, snap.uiState.scrollY || 0);
              if (snap.uiState.focusedField) {
                document.getElementById(snap.uiState.focusedField)?.focus();
              }
            });
          }
        }
        return true;
      };

      try {
        if (isEffectivelyOnline()) {
          const [testsRes, meRes] = await Promise.all([
            apiFetch<{ tests: CandidateTestItem[] }>('/api/tests'),
            apiFetch<{
              user: { id: string; name: string; college?: string; branch?: string };
              detailFields: Array<{
                fieldKey: string;
                value: unknown;
                version: number;
              }>;
            }>('/api/auth/me'),
          ]);
          if (!active) return;

          await idbSetMeta('cachedTests', testsRes.tests);
          const found = testsRes.tests.find((t) => t.id === testId) ?? null;
          setTest(found);

          const hydrated = await hydrateEntitiesFromServer(
            'candidate_details',
            meRes.user.id,
            meRes.detailFields
          );
          setName(String(hydrated.name?.value ?? meRes.user.name ?? ''));
          setCollege(String(hydrated.college?.value ?? meRes.user.college ?? ''));
          setBranch(String(hydrated.branch?.value ?? meRes.user.branch ?? ''));

          if (testId) {
            const snap = await resolveLatestSnapshot('pre_test', testId);
            if (active && snap) {
              if (typeof snap.transient.unsavedDrafts?.consent === 'boolean') {
                setConsent(snap.transient.unsavedDrafts.consent);
              }
              requestAnimationFrame(() => {
                window.scrollTo(0, snap.uiState.scrollY || 0);
                if (snap.uiState.focusedField) {
                  document.getElementById(snap.uiState.focusedField)?.focus();
                }
              });
            }
          }
        } else {
          const ok = await hydrateFromOfflineCache();
          if (!ok && active) {
            setError('Assessment rules are not cached locally for offline viewing.');
          }
        }
      } catch (err) {
        const ok = await hydrateFromOfflineCache();
        if (!ok && active) {
          setError(
            err instanceof Error ? err.message : 'Unable to load assessment details'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    const maxReached =
    test !== null &&
    test.attempt?.status !== 'IN_PROGRESS' &&
    (test.attemptCount ?? 0) >= (test.maxAttempts ?? 1);

  return () => {
      active = false;
    };
  }, [testId, user, setActiveSession]);

  const persistPreTestSnapshot = useCallback(
    (
      nextConsent?: boolean,
      syncRemote = true,
      keepalive = false
    ) => {
      if (!testId) return;
      const activeId = (document.activeElement as HTMLElement | null)?.id;
      const resolvedConsent = nextConsent ?? consentRef.current;
      void captureSnapshot({
        workflow: 'pre_test',
        entityId: testId,
        step: 0,
        uiState: {
          route: `/pretest/${testId}`,
          scrollY: window.scrollY,
          focusedField: activeId || undefined,
        },
        transient: {
          testTitle: testTitleRef.current,
          unsavedCount: useEngineStore.getState().outboxItems.length,
          unsavedDrafts: { consent: resolvedConsent },
        },
        syncRemote,
        keepalive,
      });
    },
    [testId]
  );

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingDebounces();
        persistPreTestSnapshot(undefined, isEffectivelyOnline(), true);
      }
    };
    const onPageHide = () => {
      void flushPendingDebounces();
      persistPreTestSnapshot(undefined, isEffectivelyOnline(), true);
    };
    let scrollTimer: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      if (scrollTimer) return;
      scrollTimer = setTimeout(() => {
        scrollTimer = null;
        persistPreTestSnapshot(undefined, false, false);
      }, 350);
    };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('scroll', onScroll, { passive: true });
    const maxReached =
    test !== null &&
    test.attempt?.status !== 'IN_PROGRESS' &&
    (test.attemptCount ?? 0) >= (test.maxAttempts ?? 1);

  return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('scroll', onScroll);
      if (scrollTimer) clearTimeout(scrollTimer);
    };
  }, [testId, persistPreTestSnapshot]);

  const handleDetailChange = (fieldKey: 'name' | 'college' | 'branch', val: string) => {
    if (fieldKey === 'name') setName(val);
    if (fieldKey === 'college') setCollege(val);
    if (fieldKey === 'branch') setBranch(val);
    if (!user) return;
    enqueueFieldChange({
      entityType: 'candidate_details',
      entityId: user.id,
      fieldKey,
      value: val,
      epoch: 1,
    });
    persistPreTestSnapshot();
  };

  const handleStart = async () => {
    if (!testId) return;
    setStarting(true);
    setError(null);
    try {
      await flushPendingDebounces();
      await flushOutbox();
      await deleteLocalSnapshot('pre_test', testId);
      await clearRemoteSnapshot(testId);
      const res = await apiFetch<{ attempt: { id: string } }>(
        `/api/tests/${testId}/start`,
        {
          method: 'POST',
          body: JSON.stringify({ deviceId }),
        }
      );
      navigate(`/attempt/${res.attempt.id}`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not start assessment'
      );
      setStarting(false);
    }
  };

  const maxReached =
    test !== null &&
    test.attempt?.status !== 'IN_PROGRESS' &&
    (test.attemptCount ?? 0) >= (test.maxAttempts ?? 1);

  return (
    <div className="min-h-screen bg-bg">
      <AppHeader />

      <main id="main-content" className="mx-auto max-w-[680px] px-3.5 sm:px-6 py-5 sm:py-10">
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
            <Skeleton className="h-7 sm:h-8 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-28 sm:h-32 w-full" />
          </Card>
        ) : !test ? (
          <Card className="p-6 sm:p-8 space-y-4 text-center">
            <p className="text-[14px] sm:text-[15px] text-state-error-fg">
              {error || 'Assessment not found.'}
            </p>
            <Button variant="secondary" onClick={() => navigate('/home')}>
              Return home
            </Button>
          </Card>
        ) : (
          <Card className="p-4 sm:p-8 rounded-dialog shadow-md space-y-5 sm:space-y-8">
            <div className="space-y-1.5 sm:space-y-2">
              <p className="text-[12px] sm:text-[13px] font-medium text-text-3">
                {test.roleTag}
              </p>
              <h1 className="type-h1 text-text">{test.title}</h1>
              <p className="text-[14px] sm:text-[15px] text-text-2">{test.description}</p>
              {test.instructions && (
                <div className="mt-2.5 sm:mt-3 rounded-control border border-border bg-surface-2 p-3 sm:p-3.5 text-[12px] sm:text-[13px] text-text-2">
                  <strong className="text-text block mb-0.5 sm:mb-1">Assessment instructions</strong>
                  {test.instructions}
                </div>
              )}
              {(test.attemptCount ?? 0) > 0 && test.attempt?.status !== 'IN_PROGRESS' && (
                <div className="mt-2.5 sm:mt-3 rounded-control border border-accent/30 bg-accent-soft px-3.5 py-2.5 text-[12px] sm:text-[13px] text-accent">
                  Completed {test.attemptCount}{' '}
                  {test.attemptCount === 1 ? 'attempt' : 'attempts'} previously (latest score:{' '}
                  {test.attempt?.score ?? 0} / {test.attempt?.maxScore ?? test.totalMarks ?? 0}).
                  Starting now begins <strong>Attempt #{(test.attemptCount ?? 0) + 1}</strong> with
                  a fresh timer while keeping earlier results.
                </div>
              )}
            </div>

            <div className="space-y-3 sm:space-y-4 border-t border-border pt-4 sm:pt-6">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-2">
                <h2 className="text-[15px] sm:text-[16px] font-semibold text-text">
                  Confirm your details
                </h2>
                <span className="text-[11px] sm:text-[12px] text-text-3">
                  Synced across devices (3-way merge protected)
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:gap-4">
                <div className="space-y-1 sm:space-y-1.5">
                  <label
                    htmlFor="cand-name"
                    className="block text-[13px] sm:text-[14px] font-medium text-text"
                  >
                    Full name
                  </label>
                  <Input
                    id="cand-name"
                    value={name}
                    onChange={(e) => handleDetailChange('name', e.target.value)}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                  <div className="space-y-1 sm:space-y-1.5">
                    <label
                      htmlFor="cand-college"
                      className="block text-[13px] sm:text-[14px] font-medium text-text"
                    >
                      College / University
                    </label>
                    <Input
                      id="cand-college"
                      value={college}
                      onChange={(e) =>
                        handleDetailChange('college', e.target.value)
                      }
                    />
                  </div>
                  <div className="space-y-1 sm:space-y-1.5">
                    <label
                      htmlFor="cand-branch"
                      className="block text-[13px] sm:text-[14px] font-medium text-text"
                    >
                      Branch / Specialization
                    </label>
                    <Input
                      id="cand-branch"
                      value={branch}
                      onChange={(e) =>
                        handleDetailChange('branch', e.target.value)
                      }
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-card border border-border bg-surface-2 p-3.5 sm:p-5 space-y-2.5 sm:space-y-3">
              <h2 className="text-[14px] sm:text-[15px] font-semibold text-text">
                How SavePoint protects your progress
              </h2>
              <ul className="space-y-2 sm:space-y-2.5 text-[13px] sm:text-[14px] text-text-2">
                <li className="flex items-start gap-2.5">
                  <CheckCircle2
                    className="h-4 w-4 text-state-saved-fg shrink-0 mt-0.5"
                    strokeWidth={1.75}
                  />
                  <span>
                    Progress is saved automatically on every answer and synced
                    across devices.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CloudOff
                    className="h-4 w-4 text-state-offline-fg shrink-0 mt-0.5"
                    strokeWidth={1.75}
                  />
                  <span>
                    You can keep working offline for up to{' '}
                    <strong className="font-medium text-text">
                      {Math.round(test.offlineBudgetSec / 60)} minutes
                    </strong>
                    . Answers beyond the allowance are saved and flagged for
                    recruiter review.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Clock
                    className="h-4 w-4 text-accent shrink-0 mt-0.5"
                    strokeWidth={1.75}
                  />
                  <span>
                    Duration is{' '}
                    <strong className="font-medium text-text">
                      {Math.round(test.durationSec / 60)} minutes
                    </strong>{' '}
                    on server-authoritative time ({test.questionCount} questions).
                  </span>
                </li>
              </ul>
            </div>

            <label className="flex items-start gap-3 cursor-pointer">
              <Checkbox
                checked={consent}
                onCheckedChange={(v) => {
                  const next = Boolean(v);
                  setConsent(next);
                  persistPreTestSnapshot(next);
                }}
                id="consent-check"
              />
              <span className="text-[14px] leading-5 text-text-2">
                I have verified my details and understand that one device can be
                active per attempt at a time.
              </span>
            </label>

            {!online && (
              <div
                role="status"
                data-testid="pretest-offline-banner"
                className="rounded-control border border-state-offline-fg/25 bg-state-offline-bg px-3.5 py-2.5 text-[12px] sm:text-[13px] font-medium text-state-offline-fg flex items-center gap-2"
              >
                <CloudOff className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                <span>
                  You are offline. Your detail changes are saved locally and queued; reconnect to begin the server-timed attempt.
                </span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-control bg-state-error-bg px-3 py-2.5 text-[13px] text-state-error-fg"
              >
                {error}
              </div>
            )}

            <Button
              size="lg"
              className="w-full"
              disabled={!online || !consent || !name.trim() || starting || maxReached}
              onClick={() => void handleStart()}
              data-testid="start-assessment-btn"
            >
              <span>
                {maxReached
                  ? `Maximum attempts (${test.maxAttempts ?? 1}) reached`
                  : !online
                    ? 'Reconnect to start assessment'
                    : starting
                      ? 'Starting assessment…'
                      : test.attempt?.status === 'IN_PROGRESS'
                        ? `Resume Attempt #${test.attempt.attemptNumber ?? 1}`
                        : (test.attemptCount ?? 0) > 0
                          ? `Start Attempt #${(test.attemptCount ?? 0) + 1}`
                          : 'Start assessment'}
              </span>
              <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
            </Button>
          </Card>
        )}
      </main>
    </div>
  );
}
