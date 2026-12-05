import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  CloudOff,
  Flag,
  HelpCircle,
  LayoutGrid,
  ShieldAlert,
} from 'lucide-react';
import { toast } from 'sonner';
import type { RevalidationResponse } from '@savepoint/shared';
import { apiFetch } from '@/engine/api';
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
import { useEngineStore } from '@/engine/store/useEngineStore';
import {
  joinAttemptRoom,
  leaveAttemptRoom,
  subscribeSocketEvents,
  useTabGuard,
} from '@/engine/sync/socketClient';
import { cn } from '@/lib/utils';
import { QuestionNavigator } from '@/components/QuestionNavigator';
import {
  QuestionStrip,
  type AttemptViewStyle,
} from '@/components/QuestionStrip';
import { StatePill } from '@/components/StatePill';
import { TimerDisplay } from '@/components/TimerDisplay';
import { Badge, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/controls';
import { Textarea } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  SheetContent,
} from '@/components/ui/overlays';

interface AttemptQuestion {
  id: string;
  order: number;
  type: 'MCQ' | 'SHORT_TEXT';
  prompt: string;
  options?: string[] | null;
  marks: number;
}

interface AttemptPayload {
  id: string;
  testId: string;
  status: string;
  startedAt: string;
  deadlineAt: string;
  activeDeviceId: string;
  activeDeviceLabel?: string;
  sessionEpoch: number;
  offlineUsedMs: number;
  test: {
    id: string;
    title: string;
    roleTag: string;
    durationSec: number;
    offlineBudgetSec: number;
    graceSec: number;
    questions: AttemptQuestion[];
  };
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export function AttemptPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const navigate = useNavigate();
  const {
    online,
    deviceId,
    deviceLabel,
    offlineUsedMs,
    offlineBudgetSec,
    supersededByDeviceLabel,
    setSupersededByDeviceLabel,
    setOfflineTracking,
    setActiveSession,
    setMetric,
  } = useEngineStore();

  const duplicateTab = useTabGuard(attemptId ?? null);

  const [attempt, setAttempt] = useState<AttemptPayload | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [viewMode, setViewMode] = useState<'question' | 'review'>('question');
  const [viewStyle, setViewStyle] = useState<AttemptViewStyle>('paged');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [submitConfirmOpen, setSubmitConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [takeoverPrompt, setTakeoverPrompt] = useState<RevalidationResponse | null>(
    null
  );
  const [revalidationNotice, setRevalidationNotice] =
    useState<RevalidationResponse | null>(null);
  const [takingOver, setTakingOver] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restoredOnceRef = useRef(false);

  const questions = attempt?.test.questions ?? [];
  const currentQuestion = questions[currentIdx] ?? null;

  const saveContextSnapshot = useCallback(
    (
      stepOverride?: number,
      syncRemote = true,
      viewModeOverride?: 'question' | 'review',
      viewStyleOverride?: AttemptViewStyle
    ) => {
      if (!attemptId || !attempt) return;
      const step = stepOverride ?? currentIdx;
      const mode = viewModeOverride ?? viewMode;
      const style = viewStyleOverride ?? viewStyle;
      const activeEl = document.activeElement as HTMLElement | null;
      const isText = activeEl instanceof HTMLTextAreaElement;
      const focusedField =
        activeEl?.id &&
        (activeEl.id.startsWith('short-answer-') || activeEl.id.startsWith('mcq-opt-'))
          ? activeEl.id
          : undefined;
      const flaggedIds = Object.entries(flags)
        .filter(([, v]) => v)
        .map(([k]) => k);

      void captureSnapshot({
        workflow: 'attempt',
        entityId: attemptId,
        step,
        uiState: {
          route: `/attempt/${attemptId}`,
          scrollY: window.scrollY,
          focusedField,
          cursorStart: isText ? activeEl.selectionStart : undefined,
          cursorEnd: isText ? activeEl.selectionEnd : undefined,
          navigatorOpen: mobileNavOpen,
          activeTab: mode === 'review' ? 'review' : style,
        },
        transient: {
          testTitle: attempt.test.title,
          totalQuestions: attempt.test.questions.length,
          questionIndex: step,
          flaggedCount: flaggedIds.length,
          flaggedQuestionIds: flaggedIds,
          unsavedCount: useEngineStore.getState().outboxItems.length,
        },
        syncRemote,
      });
    },
    [attemptId, attempt, currentIdx, flags, mobileNavOpen, viewMode, viewStyle]
  );

  // Load attempt online or from IndexedDB offline cache
  useEffect(() => {
    if (!attemptId) return;
    const t0 = performance.now();
    let active = true;

    async function loadAttempt() {
      try {
        let loadedAttempt: AttemptPayload | null = null;
        let hydratedMap: Record<string, { value: unknown }> = {};

        if (navigator.onLine) {
          const data = await apiFetch<{
            attempt: AttemptPayload;
            fields: Array<{
              fieldKey: string;
              value: unknown;
              version: number;
              isFlagged?: boolean;
              flagReason?: string | null;
            }>;
          }>(`/api/attempts/${attemptId}`);

          loadedAttempt = data.attempt;
          await idbSetMeta(`cachedAttempt:${attemptId}`, loadedAttempt);
          hydratedMap = await hydrateEntitiesFromServer(
            'attempt',
            attemptId!,
            data.fields
          );
        } else {
          loadedAttempt = await idbGetMeta<AttemptPayload>(
            `cachedAttempt:${attemptId}`
          );
          const localFields = await idbGetEntityFields('attempt', attemptId!);
          for (const f of localFields) {
            hydratedMap[f.fieldKey] = { value: f.value };
          }
        }

        if (!active) return;
        if (!loadedAttempt) {
          setError('Assessment data is not cached locally yet.');
          setLoading(false);
          return;
        }

        setAttempt(loadedAttempt);
        setOfflineTracking({
          offlineBudgetSec: loadedAttempt.test.offlineBudgetSec,
          offlineUsedMs: loadedAttempt.offlineUsedMs ?? 0,
        });
        setActiveSession({
          workflow: 'attempt',
          entityId: loadedAttempt.id,
          step: 0,
          epoch: loadedAttempt.sessionEpoch,
        });

        const nextAnswers: Record<string, string> = {};
        const nextFlags: Record<string, boolean> = {};
        for (const [k, v] of Object.entries(hydratedMap)) {
          if (k.startsWith('answer.') && typeof v.value === 'string') {
            nextAnswers[k.slice('answer.'.length)] = v.value;
          } else if (k.startsWith('flag.')) {
            nextFlags[k.slice('flag.'.length)] = Boolean(v.value);
          }
        }
        setAnswers(nextAnswers);
        setFlags(nextFlags);

        // Restore newest snapshot context across local IDB and server
        const snap = await resolveLatestSnapshot('attempt', attemptId!);
        if (snap && !restoredOnceRef.current) {
          restoredOnceRef.current = true;
          const clampedIdx = Math.min(
            Math.max(0, snap.step),
            Math.max(0, loadedAttempt.test.questions.length - 1)
          );
          setCurrentIdx(clampedIdx);
          setActiveSession({ step: clampedIdx });
          if (snap.uiState.activeTab === 'review') {
            setViewMode('review');
          } else if (snap.uiState.activeTab === 'list') {
            setViewStyle('list');
          } else if (snap.uiState.activeTab === 'paged') {
            setViewStyle('paged');
          }

          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              window.scrollTo(0, snap.uiState.scrollY || 0);
              const focusTarget = snap.uiState.focusedField
                ? document.getElementById(snap.uiState.focusedField)
                : textareaRef.current;
              if (focusTarget instanceof HTMLTextAreaElement) {
                focusTarget.focus();
                if (
                  typeof snap.uiState.cursorStart === 'number' &&
                  typeof snap.uiState.cursorEnd === 'number'
                ) {
                  focusTarget.setSelectionRange(
                    snap.uiState.cursorStart,
                    snap.uiState.cursorEnd
                  );
                }
              } else if (focusTarget instanceof HTMLElement) {
                focusTarget.focus();
              }
            });
          });
        }

        setMetric('lastRestoreMs', Math.round(performance.now() - t0));

        if (navigator.onLine) {
          const rev = await apiFetch<RevalidationResponse>(
            `/api/attempts/${attemptId}/revalidate`,
            {
              method: 'POST',
              body: JSON.stringify({
                deviceId,
                knownEpoch: loadedAttempt.sessionEpoch,
                knownDeadlineAt: loadedAttempt.deadlineAt,
              }),
            }
          );

          if (!active) return;

          if (rev.result === 'superseded') {
            setTakeoverPrompt(rev);
          } else if (
            rev.result === 'attempt_closed' ||
            rev.result === 'test_unavailable'
          ) {
            setRevalidationNotice(rev);
          } else if (rev.result === 'deadline_changed' && rev.deadlineAt) {
            setAttempt((prev) => {
              if (!prev) return prev;
              const next = { ...prev, deadlineAt: rev.deadlineAt! };
              void idbSetMeta(`cachedAttempt:${attemptId}`, next);
              return next;
            });
            toast.info(rev.message);
          }
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Unable to load assessment'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadAttempt();
    joinAttemptRoom(attemptId);

    return () => {
      active = false;
      leaveAttemptRoom(attemptId);
    };
  }, [attemptId, deviceId, setActiveSession, setMetric, setOfflineTracking]);

  // Listen to live socket events
  useEffect(() => {
    return subscribeSocketEvents((event, payload) => {
      if (event === 'network:reconnected' && attemptId && attempt) {
        void apiFetch<RevalidationResponse>(
          `/api/attempts/${attemptId}/revalidate`,
          {
            method: 'POST',
            body: JSON.stringify({
              deviceId,
              knownEpoch: attempt.sessionEpoch,
              knownDeadlineAt: attempt.deadlineAt,
            }),
          }
        )
          .then((rev) => {
            if (rev.result === 'superseded') {
              setTakeoverPrompt(rev);
            } else if (
              rev.result === 'attempt_closed' ||
              rev.result === 'test_unavailable'
            ) {
              setRevalidationNotice(rev);
            } else if (rev.result === 'deadline_changed' && rev.deadlineAt) {
              setAttempt((prev) => {
                if (!prev) return prev;
                const next = { ...prev, deadlineAt: rev.deadlineAt! };
                void idbSetMeta(`cachedAttempt:${attemptId}`, next);
                return next;
              });
              toast.info(rev.message);
            }
          })
          .catch(() => {});
        return;
      }

      if (event === 'op:applied') {
        const opPayload = payload as {
          entityType?: string;
          entityId?: string;
          fieldKey?: string;
          value?: unknown;
          updatedByDevice?: string;
        };
        if (
          opPayload.entityType === 'attempt' &&
          opPayload.entityId === attemptId &&
          opPayload.updatedByDevice !== deviceId &&
          opPayload.fieldKey
        ) {
          if (
            opPayload.fieldKey.startsWith('answer.') &&
            typeof opPayload.value === 'string'
          ) {
            setAnswers((prev) => ({
              ...prev,
              [opPayload.fieldKey!.slice('answer.'.length)]: String(
                opPayload.value
              ),
            }));
          } else if (opPayload.fieldKey.startsWith('flag.')) {
            setFlags((prev) => ({
              ...prev,
              [opPayload.fieldKey!.slice('flag.'.length)]: Boolean(
                opPayload.value
              ),
            }));
          }
        }
        return;
      }

      const data = payload as {
        attemptId?: string;
        newDeadlineAt?: string;
        addMinutes?: number;
        endedAt?: string;
        savedAnswersCount?: number;
      };
      if (data.attemptId && data.attemptId !== attemptId) return;

      if (event === 'test:extended' && data.newDeadlineAt) {
        setAttempt((prev) => {
          if (!prev) return prev;
          const next = { ...prev, deadlineAt: data.newDeadlineAt! };
          void idbSetMeta(`cachedAttempt:${attemptId}`, next);
          return next;
        });
        toast.info(
          `Recruiter extended the test by ${data.addMinutes ?? 0} minutes.`
        );
      } else if (event === 'test:ended') {
        setRevalidationNotice({
          result: 'attempt_closed',
          message: `Test ended by the recruiter. Your ${data.savedAnswersCount ?? 0} saved answers were submitted.`,
          savedAnswersCount: data.savedAnswersCount,
        });
      }
    });
  }, [attemptId, attempt, deviceId]);

  // Auto-save snapshot on visibilitychange / pagehide
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingDebounces();
        saveContextSnapshot(undefined, false);
      }
    };
    const handlePageHide = () => {
      void flushPendingDebounces();
      saveContextSnapshot(undefined, false);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [saveContextSnapshot]);

  // Tick offline used progress live while offline; send server heartbeat when online
  useEffect(() => {
    if (!online) {
      const id = setInterval(() => {
        const s = useEngineStore.getState();
        if (!s.online) {
          s.setOfflineTracking({ offlineUsedMs: s.offlineUsedMs + 1000 });
        }
      }, 1000);
      return () => clearInterval(id);
    }

    if (!attemptId || !attempt || attempt.status !== 'IN_PROGRESS') return;
    const sendBeat = () => {
      void apiFetch<{
        attemptStatus: string;
        deadlineAt: string;
        offlineUsedMs: number;
      }>(`/api/attempts/${attemptId}/heartbeat`, {
        method: 'POST',
        body: JSON.stringify({ deviceId }),
      })
        .then((res) => {
          setOfflineTracking({ offlineUsedMs: res.offlineUsedMs });
          if (res.deadlineAt && res.deadlineAt !== attempt.deadlineAt) {
            setAttempt((prev) => {
              if (!prev) return prev;
              const next = { ...prev, deadlineAt: res.deadlineAt };
              void idbSetMeta(`cachedAttempt:${attemptId}`, next);
              return next;
            });
          }
        })
        .catch(() => {});
    };

    const id = setInterval(sendBeat, 10_000);
    return () => clearInterval(id);
  }, [online, attemptId, attempt, deviceId, setOfflineTracking]);

  const scheduleIdleSnapshot = () => {
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(() => {
      saveContextSnapshot();
    }, 1500);
  };

  const selectQuestion = (idx: number) => {
    const bounded = Math.min(Math.max(0, idx), questions.length - 1);
    setViewMode('question');
    setCurrentIdx(bounded);
    setActiveSession({ step: bounded });
    setMobileNavOpen(false);
    saveContextSnapshot(bounded, true, 'question');

    if (viewStyle === 'list') {
      requestAnimationFrame(() => {
        document
          .getElementById(`question-card-${bounded}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  };

  const changeViewStyle = (style: AttemptViewStyle) => {
    setViewStyle(style);
    setViewMode('question');
    saveContextSnapshot(currentIdx, true, 'question', style);
  };

  const enterReviewMode = () => {
    void flushPendingDebounces();
    setViewMode('review');
    saveContextSnapshot(currentIdx, true, 'review');
  };

  const handleAnswerChange = (
    questionId: string,
    value: string,
    immediate = false
  ) => {
    if (!attemptId || !attempt) return;
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
    enqueueFieldChange(
      {
        entityType: 'attempt',
        entityId: attemptId,
        fieldKey: `answer.${questionId}`,
        value,
        epoch: attempt.sessionEpoch,
      },
      immediate
    );
    scheduleIdleSnapshot();
  };

  const handleToggleFlag = useCallback(
    (questionId: string) => {
      if (!attemptId || !attempt) return;
      const nextVal = !flags[questionId];
      setFlags((prev) => ({ ...prev, [questionId]: nextVal }));
      enqueueFieldChange(
        {
          entityType: 'attempt',
          entityId: attemptId,
          fieldKey: `flag.${questionId}`,
          value: nextVal,
          epoch: attempt.sessionEpoch,
        },
        true
      );
      scheduleIdleSnapshot();
    },
    [attemptId, attempt, flags]
  );

  const handleConfirmTakeover = async () => {
    if (!attemptId) return;
    setTakingOver(true);
    try {
      const res = await apiFetch<{
        attempt: { sessionEpoch: number; activeDeviceId: string };
      }>(`/api/attempts/${attemptId}/takeover`, {
        method: 'POST',
        body: JSON.stringify({ deviceId, deviceLabel }),
      });
      setAttempt((prev) =>
        prev
          ? {
              ...prev,
              sessionEpoch: res.attempt.sessionEpoch,
              activeDeviceId: res.attempt.activeDeviceId,
            }
          : prev
      );
      setActiveSession({ epoch: res.attempt.sessionEpoch });
      setSupersededByDeviceLabel(null);
      setTakeoverPrompt(null);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Unable to take over session'
      );
    } finally {
      setTakingOver(false);
    }
  };

  const handleSubmit = async () => {
    if (!attemptId) return;
    setSubmitting(true);
    try {
      await flushPendingDebounces();
      await flushOutbox();
      await apiFetch(`/api/attempts/${attemptId}/submit`, {
        method: 'POST',
        body: JSON.stringify({ deviceId }),
      });
      await deleteLocalSnapshot('attempt', attemptId);
      await clearRemoteSnapshot(attemptId);
      setSubmitConfirmOpen(false);
      navigate(`/result/${attemptId}`);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Submission failed. Your answers are saved locally.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  // Keyboard shortcuts (disabled while typing inside text inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isTyping || !currentQuestion || viewMode !== 'question') return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (currentIdx > 0) selectQuestion(currentIdx - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (currentIdx < questions.length - 1) selectQuestion(currentIdx + 1);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        handleToggleFlag(currentQuestion.id);
      } else if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setMobileNavOpen((o) => !o);
      } else if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen(true);
      } else if (
        ['1', '2', '3', '4'].includes(e.key) &&
        currentQuestion.type === 'MCQ' &&
        currentQuestion.options
      ) {
        const option = currentQuestion.options[Number(e.key) - 1];
        if (option) {
          e.preventDefault();
          handleAnswerChange(currentQuestion.id, option, true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentQuestion, currentIdx, questions.length, viewMode, handleToggleFlag]);

  const navItems = useMemo(
    () =>
      questions.map((q) => ({
        id: q.id,
        order: q.order,
        answered: Boolean(answers[q.id]?.trim()),
        flagged: Boolean(flags[q.id]),
      })),
    [questions, answers, flags]
  );

  const unansweredCount = navItems.filter((n) => !n.answered).length;
  const flaggedCount = navItems.filter((n) => n.flagged).length;
  const offlineBudgetExhausted = offlineUsedMs >= offlineBudgetSec * 1000;

  if (loading) {
    return (
      <div className="min-h-screen bg-bg">
        <div className="h-16 border-b border-border bg-surface px-6 flex items-center justify-between">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-8 w-24 rounded-pill" />
          <Skeleton className="h-8 w-32 rounded-pill" />
        </div>
        <div className="mx-auto max-w-[1200px] px-4 py-8 space-y-6">
          <Skeleton className="h-14 w-full rounded-[14px]" />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Skeleton className="h-96 w-full rounded-[14px]" />
            <Skeleton className="h-96 w-full rounded-[14px]" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !attempt) {
    return (
      <div className="min-h-screen bg-bg flex items-center justify-center px-4">
        <Card className="max-w-md w-full p-8 text-center space-y-4">
          <AlertTriangle className="h-8 w-8 text-state-error-fg mx-auto" />
          <h1 className="type-h3 text-text">Unable to open assessment</h1>
          <p className="text-[14px] text-text-2">{error || 'Attempt missing.'}</p>
          <Button variant="secondary" onClick={() => navigate('/home')}>
            Back to home
          </Button>
        </Card>
      </div>
    );
  }

  const renderAnswerPanel = (
    q: AttemptQuestion,
    qIdx: number,
    isPaged: boolean
  ) => {
    const selectedAnswer = answers[q.id] ?? '';
    const isAnswered = Boolean(selectedAnswer.trim());

    return (
      <div
        className={cn(
          'flex-1 rounded-[12px] border bg-surface overflow-hidden flex flex-col',
          isPaged && 'shadow-sm rounded-[14px]',
          isAnswered ? 'border-state-saved-fg/65' : 'border-border'
        )}
      >
        {/* Status header strip */}
        <div
          className={cn(
            'px-5 sm:px-6 py-3 flex items-center justify-between text-[14px] font-medium',
            isAnswered
              ? 'bg-state-saved-bg text-state-saved-fg'
              : 'bg-surface-2 text-text-2'
          )}
        >
          <span>
            {isAnswered
              ? 'Answer saved'
              : q.type === 'MCQ'
                ? 'Choose an option'
                : 'Write your response'}
          </span>
          <span className="tabular-nums text-[13px]">
            {isAnswered ? 'Saved' : 'Not answered'}
          </span>
        </div>

        {/* Body */}
        <div className={cn('flex-1 space-y-4', isPaged ? 'p-6' : 'p-5')}>
          <div className="flex items-center gap-4">
            <span className="text-[14px] font-semibold text-text shrink-0">
              {q.type === 'MCQ' ? 'Options' : 'Your response'}
            </span>
            <div className="h-px flex-1 bg-border" />
          </div>

          {q.type === 'MCQ' && q.options ? (
            <div
              role="radiogroup"
              aria-label={`Question ${q.order} choices`}
              className="space-y-3"
            >
              {q.options.map((opt, oIdx) => {
                const checked = selectedAnswer === opt;
                const letter = OPTION_LETTERS[oIdx] ?? String(oIdx + 1);
                return (
                  <button
                    key={opt}
                    id={`mcq-opt-${q.id}-${oIdx}`}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    onClick={() => {
                      if (!isPaged) setCurrentIdx(qIdx);
                      handleAnswerChange(q.id, opt, true);
                    }}
                    className={cn(
                      'relative w-full min-h-[52px] flex items-center justify-between gap-3 px-4 py-3 rounded-[10px] border text-left transition-colors cursor-pointer',
                      checked
                        ? 'border-state-saved-fg bg-state-saved-bg/45 text-text'
                        : 'border-border bg-surface text-text hover:border-border-strong hover:bg-surface-2'
                    )}
                  >
                    <span className="flex items-center gap-3.5 min-w-0">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'h-5 w-5 shrink-0 rounded-[5px] border flex items-center justify-center',
                          checked
                            ? 'border-text bg-text text-surface'
                            : 'border-border-strong bg-surface'
                        )}
                      >
                        {checked && <Check className="h-3.5 w-3.5" strokeWidth={2.5} />}
                      </span>
                      <span className="text-[15px] leading-[22px] font-normal">
                        <span className="font-medium mr-2">{letter}.</span>
                        {opt}
                      </span>
                    </span>

                    {checked ? (
                      <span className="shrink-0 rounded-[6px] bg-state-saved-fg px-2.5 py-0.5 text-[11px] font-semibold text-white">
                        Selected
                      </span>
                    ) : (
                      <kbd className="hidden sm:inline-flex h-6 min-w-6 items-center justify-center rounded border border-border bg-surface-2 px-1.5 font-mono text-[12px] text-text-3">
                        {oIdx + 1}
                      </kbd>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2">
              <label htmlFor={`short-answer-${q.id}`} className="sr-only">
                Your response
              </label>
              <Textarea
                ref={isPaged ? textareaRef : undefined}
                id={`short-answer-${q.id}`}
                rows={isPaged ? 8 : 4}
                placeholder="Write your answer clearly..."
                value={selectedAnswer}
                onFocus={() => {
                  if (!isPaged) setCurrentIdx(qIdx);
                }}
                onChange={(e) =>
                  handleAnswerChange(q.id, e.target.value, false)
                }
                onBlur={() => {
                  void flushPendingDebounces();
                  saveContextSnapshot(qIdx);
                }}
              />
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderPagedQuestion = (q: AttemptQuestion, qIdx: number) => {
    const isFlagged = Boolean(flags[q.id]);

    return (
      <div
        key={q.id}
        id={`question-card-${qIdx}`}
        className="grid grid-cols-1 lg:grid-cols-[1fr_14px_1fr] gap-4 lg:gap-0 items-stretch"
      >
        {/* Left Question Card */}
        <div className="rounded-[14px] border border-border bg-surface p-6 shadow-sm flex flex-col justify-between min-h-[380px] lg:min-h-[420px]">
          <div>
            <div className="flex items-center gap-4">
              <span className="text-[14px] font-semibold text-text tabular-nums shrink-0">
                Question {q.order} / {questions.length}
              </span>
              <div className="h-px flex-1 bg-border" />
              <span className="text-[14px] font-medium text-text tabular-nums shrink-0">
                • {q.marks} {q.marks === 1 ? 'mark' : 'marks'}
              </span>
            </div>

            <h2 className="mt-6 text-[17px] leading-[28px] font-normal text-text">
              {q.prompt}
            </h2>
          </div>

          <div className="mt-8 pt-4 border-t border-border/70 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleToggleFlag(q.id)}
                data-testid="flag-question-btn"
              >
                <Flag
                  className={cn(
                    'h-4 w-4',
                    isFlagged && 'text-state-offline-fg fill-state-offline-fg'
                  )}
                  strokeWidth={1.75}
                />
                <span>{isFlagged ? 'Flagged' : 'Flag for review'}</span>
              </Button>
              {isFlagged && (
                <Badge tone="offline">Flagged for review</Badge>
              )}
            </div>

            <div className="flex items-center gap-2 text-[13px] text-text-3">
              <span className="hidden sm:inline-flex items-center gap-1.5">
                Use arrows
                <kbd className="inline-flex h-6 w-6 items-center justify-center rounded border border-border bg-surface-2 font-mono text-[12px] text-text-2">
                  ←
                </kbd>
                and
                <kbd className="inline-flex h-6 w-6 items-center justify-center rounded border border-border bg-surface-2 font-mono text-[12px] text-text-2">
                  →
                </kbd>
                to navigate
              </span>
              <Button
                variant="ghost"
                size="sm"
                aria-label="Keyboard shortcuts"
                onClick={() => setShortcutsOpen(true)}
              >
                <HelpCircle className="h-4 w-4" strokeWidth={1.75} />
              </Button>
            </div>
          </div>
        </div>

        {/* Center subtle divider pill */}
        <div className="hidden lg:flex items-center justify-center" aria-hidden="true">
          <div className="h-12 w-1 rounded-pill bg-border-strong/70" />
        </div>

        {/* Right Options/Response + Paged Bottom Action Card */}
        <div className="flex flex-col gap-3">
          {renderAnswerPanel(q, qIdx, true)}

          {/* Separate Bottom Navigation Card in Paged View */}
          <div className="rounded-[14px] border border-border bg-surface p-3 shadow-sm grid grid-cols-2 gap-3">
            <Button
              variant="secondary"
              disabled={currentIdx === 0}
              onClick={() => selectQuestion(currentIdx - 1)}
              className="h-11"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
              <span>Previous</span>
            </Button>

            {currentIdx < questions.length - 1 ? (
              <Button
                variant="secondary"
                onClick={() => selectQuestion(currentIdx + 1)}
                className="h-11"
              >
                <span>Next</span>
                <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
              </Button>
            ) : (
              <Button
                onClick={enterReviewMode}
                className="h-11"
                data-testid="review-submit-btn"
              >
                <span>Review & submit</span>
                <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderListQuestion = (q: AttemptQuestion, qIdx: number) => {
    const isFlagged = Boolean(flags[q.id]);

    return (
      <div
        key={q.id}
        id={`question-card-${qIdx}`}
        onClick={() => setCurrentIdx(qIdx)}
        className="rounded-[14px] border border-border bg-surface p-6 shadow-sm space-y-5 scroll-mt-20"
      >
        <div className="flex items-center gap-4">
          <span className="text-[14px] font-semibold text-text tabular-nums shrink-0">
            Question {q.order} / {questions.length}
          </span>
          <div className="h-px flex-1 bg-border" />
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleToggleFlag(q.id);
              }}
              data-testid={`flag-question-btn-${q.order}`}
              aria-label={isFlagged ? `Unflag Question ${q.order}` : `Flag Question ${q.order}`}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-pill px-2.5 py-1 text-[12px] font-medium transition-colors cursor-pointer',
                isFlagged
                  ? 'bg-state-offline-bg text-state-offline-fg'
                  : 'text-text-3 hover:bg-surface-2 hover:text-text'
              )}
            >
              <Flag
                className={cn(
                  'h-3.5 w-3.5',
                  isFlagged && 'fill-state-offline-fg'
                )}
                strokeWidth={1.75}
              />
              <span>{isFlagged ? 'Flagged' : 'Flag'}</span>
            </button>
            <span className="text-[14px] font-medium text-text tabular-nums">
              • {q.marks} {q.marks === 1 ? 'mark' : 'marks'}
            </span>
          </div>
        </div>

        <h2 className="text-[16px] leading-[26px] font-normal text-text">
          {q.prompt}
        </h2>

        {renderAnswerPanel(q, qIdx, false)}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-bg flex flex-col">
      {/* Exam Mode Header */}
      <header className="sticky top-0 z-30 border-b border-border bg-surface">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[15px] font-semibold text-text">
              {attempt.test.title}
            </h1>
          </div>

          <div className="shrink-0">
            <TimerDisplay
              deadlineAtIso={attempt.deadlineAt}
              onExpire={() => void handleSubmit()}
            />
          </div>

          <div className="flex flex-1 items-center justify-end gap-2">
            <StatePill />
            <Button
              variant="secondary"
              size="sm"
              className="hidden sm:inline-flex"
              onClick={enterReviewMode}
            >
              Review & submit
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="sm:hidden"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open question navigator"
            >
              <LayoutGrid className="h-4 w-4" strokeWidth={1.75} />
            </Button>
          </div>
        </div>

        {!online && (
          <div
            role="status"
            data-testid="offline-attempt-banner"
            className="border-t border-state-offline-fg/20 bg-state-offline-bg px-4 py-2 text-center text-[13px] font-medium text-state-offline-fg flex items-center justify-center gap-2"
          >
            <CloudOff className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>
              {offlineBudgetExhausted
                ? 'Offline allowance used. New answers will be flagged for review.'
                : "You're offline. Your answers are saved on this device."}
            </span>
          </div>
        )}
      </header>

      <main
        id="main-content"
        className="mx-auto flex-1 w-full max-w-[1200px] px-4 sm:px-6 py-6 space-y-5 pb-14"
      >
        {viewMode === 'review' ? (
          <Card className="mx-auto max-w-[720px] p-6 sm:p-8 space-y-6">
            <div className="space-y-2">
              <h2 className="type-h2 text-text">Review and submit</h2>
              <p className="text-[15px] text-text-2 tabular-nums">
                {unansweredCount} unanswered · {flaggedCount} flagged
              </p>
            </div>

            <div className="grid grid-cols-5 sm:grid-cols-8 gap-2">
              {navItems.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectQuestion(idx)}
                  className={cn(
                    'relative h-12 rounded-control border font-mono text-[14px] font-medium flex items-center justify-center cursor-pointer',
                    item.answered
                      ? 'border-state-saved-fg/30 bg-state-saved-bg text-state-saved-fg'
                      : 'border-border bg-surface-2 text-text-2'
                  )}
                >
                  {item.order}
                  {item.flagged && (
                    <Flag className="h-3 w-3 absolute top-1 right-1 text-state-offline-fg fill-state-offline-fg" />
                  )}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-border">
              <Button
                variant="secondary"
                onClick={() => {
                  setViewMode('question');
                  saveContextSnapshot(currentIdx, true, 'question');
                }}
              >
                <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
                <span>Back to questions</span>
              </Button>
              <Button
                size="lg"
                onClick={() => setSubmitConfirmOpen(true)}
                data-testid="open-submit-dialog-btn"
              >
                <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />
                <span>Submit assessment</span>
              </Button>
            </div>
          </Card>
        ) : (
          <>
            {/* Top Horizontal Question Strip with Paged/List Toggle */}
            <QuestionStrip
              questions={navItems}
              currentIndex={currentIdx}
              viewStyle={viewStyle}
              onSelectQuestion={selectQuestion}
              onChangeViewStyle={changeViewStyle}
            />

            {viewStyle === 'paged' && currentQuestion ? (
              renderPagedQuestion(currentQuestion, currentIdx)
            ) : (
              <div className="space-y-5" data-testid="list-view-container">
                {questions.map((q, idx) => renderListQuestion(q, idx))}

                <Card className="p-5 flex flex-wrap items-center justify-between gap-4">
                  <span className="text-[14px] text-text-2 tabular-nums">
                    {questions.length - unansweredCount} of {questions.length}{' '}
                    answered · {flaggedCount} flagged
                  </span>
                  <Button
                    size="lg"
                    onClick={enterReviewMode}
                    data-testid="list-review-submit-btn"
                  >
                    <span>Review & submit</span>
                    <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
                  </Button>
                </Card>
              </div>
            )}
          </>
        )}
      </main>

      {/* Mobile Navigator Bottom Sheet */}
      <Dialog open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent side="bottom" className="p-6">
          <QuestionNavigator
            questions={navItems}
            currentIndex={currentIdx}
            onSelect={selectQuestion}
          />
          <Button
            className="mt-5 w-full"
            onClick={() => {
              setMobileNavOpen(false);
              enterReviewMode();
            }}
          >
            Review & submit
          </Button>
        </SheetContent>
      </Dialog>

      {/* Keyboard Shortcuts Dialog */}
      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Shortcuts pause automatically while typing in a text answer.
          </DialogDescription>
          <div className="mt-4 space-y-2 text-[14px]">
            <ShortcutRow keys="1 – 4" label="Select MCQ option" />
            <ShortcutRow keys="← / →" label="Previous / Next question" />
            <ShortcutRow keys="F" label="Flag or unflag question" />
            <ShortcutRow keys="N" label="Toggle question navigator" />
            <ShortcutRow keys="Ctrl + ." label="Toggle State Inspector" />
          </div>
        </DialogContent>
      </Dialog>

      {/* Submit Confirmation Dialog */}
      <Dialog open={submitConfirmOpen} onOpenChange={setSubmitConfirmOpen}>
        <DialogContent>
          <DialogTitle>Submit assessment?</DialogTitle>
          <DialogDescription>
            Once submitted, your attempt is frozen and scored on the server.
            {unansweredCount > 0
              ? ` You still have ${unansweredCount} unanswered ${unansweredCount === 1 ? 'question' : 'questions'}.`
              : ' All questions have been answered.'}
          </DialogDescription>
          <div className="mt-6 flex justify-end gap-3">
            <Button
              variant="secondary"
              onClick={() => setSubmitConfirmOpen(false)}
            >
              Keep reviewing
            </Button>
            <Button
              disabled={submitting}
              onClick={() => void handleSubmit()}
              data-testid="confirm-submit-btn"
            >
              {submitting ? 'Submitting…' : 'Confirm & submit'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Duplicate Tab Guard */}
      <Dialog open={duplicateTab} onOpenChange={() => {}}>
        <DialogContent hideClose>
          <DialogTitle>Already open in another tab</DialogTitle>
          <DialogDescription>
            This assessment is already active in another browser tab on this
            device. Close this tab and continue in the original tab to prevent
            local draft conflicts.
          </DialogDescription>
        </DialogContent>
      </Dialog>

      {/* Cross-Device Takeover Confirmation Dialog */}
      <Dialog
        open={Boolean(takeoverPrompt) || Boolean(supersededByDeviceLabel)}
        onOpenChange={() => {}}
      >
        <DialogContent hideClose data-testid="takeover-dialog">
          <div className="flex items-center gap-2.5 text-accent mb-2">
            <ShieldAlert className="h-5 w-5" strokeWidth={1.75} />
            <span className="text-[13px] font-semibold">Active session elsewhere</span>
          </div>
          <DialogTitle>
            {supersededByDeviceLabel
              ? 'Session moved to another device'
              : 'Continue on this device?'}
          </DialogTitle>
          <DialogDescription>
            {supersededByDeviceLabel
              ? `Your attempt was resumed on ${supersededByDeviceLabel}. This device is now locked so answers do not collide. All edits saved before takeover are safe.`
              : takeoverPrompt?.message}
          </DialogDescription>
          <div className="mt-6 flex flex-wrap justify-end gap-3">
            <Button variant="secondary" onClick={() => navigate('/home')}>
              Return home
            </Button>
            <Button
              disabled={takingOver}
              onClick={() => void handleConfirmTakeover()}
              data-testid="confirm-takeover-btn"
            >
              {takingOver ? 'Switching…' : 'Take over on this device'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Revalidation Ended / Closed Dialog */}
      <Dialog open={Boolean(revalidationNotice)} onOpenChange={() => {}}>
        <DialogContent hideClose data-testid="revalidation-dialog">
          <DialogTitle>Assessment closed</DialogTitle>
          <DialogDescription>{revalidationNotice?.message}</DialogDescription>
          <div className="mt-6 flex justify-end gap-3">
            <Button
              onClick={() => navigate(`/result/${attemptId}`)}
              data-testid="view-result-btn"
            >
              View summary
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ShortcutRow({ keys, label }: { keys: string; label: string }) {
  return (
    <div className="flex items-center justify-between py-1.5 border-b border-border last:border-none">
      <span className="text-text-2">{label}</span>
      <kbd className="rounded border border-border bg-surface-2 px-2 py-0.5 font-mono text-[12px] text-text">
        {keys}
      </kbd>
    </div>
  );
}
