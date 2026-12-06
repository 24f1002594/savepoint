import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  CloudOff,
  Flag,
  HelpCircle,
  LayoutGrid,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { countWords, type RevalidationResponse } from '@savepoint/shared';
import { apiFetch, isEffectivelyOnline } from '@/engine/api';
import {
  enqueueFieldChange,
  flushOutbox,
  flushPendingDebounces,
  hasPendingAttemptSubmit,
  hydrateEntitiesFromServer,
  queueAttemptSubmit,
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
import { isInspectorEnabled } from '@/lib/debugFlags';
import { cn } from '@/lib/utils';
import { DiagramImage } from '@/components/DiagramImage';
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
import { Input, Textarea } from '@/components/ui/input';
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
  type: 'MCQ' | 'SINGLE_CHOICE' | 'MULTI_CHOICE' | 'INTEGER' | 'SHORT_TEXT';
  difficulty?: 'EASY' | 'MEDIUM' | 'HARD';
  prompt: string;
  options?: string[] | null;
  allowMultiple?: boolean;
  minWords?: number | null;
  maxWords?: number | null;
  imageId?: string | null;
  imageAlt?: string | null;
  marks: number;
}

interface AttemptPayload {
  id: string;
  attemptNumber?: number;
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
    instructions?: string | null;
    durationSec: number;
    totalMarks?: number;
    passingScore?: number;
    passingPercent?: number;
    offlineBudgetSec: number;
    graceSec: number;
    questions: AttemptQuestion[];
  };
}

function isMultiQuestion(q: AttemptQuestion): boolean {
  return q.type === 'MULTI_CHOICE' || (q.type === 'MCQ' && Boolean(q.allowMultiple));
}

function isSingleQuestion(q: AttemptQuestion): boolean {
  return q.type === 'SINGLE_CHOICE' || (q.type === 'MCQ' && !q.allowMultiple);
}

function parseMultiAnswer(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  if (raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      // Fall through
    }
  }
  return [raw];
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function truncateToMaxWords(text: string, maxWords: number): string {
  if (maxWords <= 0) return '';
  let wordsSeen = 0;
  let inWord = false;
  for (let i = 0; i < text.length; i += 1) {
    const isSpace = /\s/.test(text[i]);
    if (!isSpace && !inWord) {
      wordsSeen += 1;
      if (wordsSeen > maxWords) {
        return text.slice(0, i).trimEnd();
      }
      inWord = true;
    } else if (isSpace) {
      inWord = false;
    }
  }
  return text;
}

// === 1. STATE, REFS & DEVICE LOCK GUARD ===
export function AttemptPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const navigate = useNavigate();
  const {
    online,
    deviceId,
    deviceLabel,
    offlineUsedMs,
    offlineBudgetSec,
    inspectorOpen,
    setInspectorOpen,
    rejectedOps,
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
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [submitConfirmOpen, setSubmitConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [queuedOfflineSubmit, setQueuedOfflineSubmit] = useState(false);

  const [takeoverPrompt, setTakeoverPrompt] = useState<RevalidationResponse | null>(
    null
  );
  const [revalidationNotice, setRevalidationNotice] =
    useState<RevalidationResponse | null>(null);
  const [takingOver, setTakingOver] = useState(false);
  const [supersededCooldownSec, setSupersededCooldownSec] = useState(0);
  const [reconcileBanner, setReconcileBanner] = useState<{
    summary: string;
    hasConflicts: boolean;
  } | null>(null);
  const [restoreDiff, setRestoreDiff] = useState<{
    questionNumber: number;
    scrollY: number;
    cursorStart: number | null;
    flagsCount: number;
    pendingOpsCount: number;
    epoch: number;
    remainingMinutes: number;
  } | null>(null);

  const isDeviceLocked =
    duplicateTab ||
    Boolean(takeoverPrompt) ||
    Boolean(supersededByDeviceLabel) ||
    Boolean(revalidationNotice);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const currentIdxRef = useRef(0);
  currentIdxRef.current = currentIdx;
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restoredOnceRef = useRef(false);

  const questions = attempt?.test.questions ?? [];
  const currentQuestion = questions[currentIdx] ?? null;

  useEffect(() => {
    if (!supersededByDeviceLabel) {
      setSupersededCooldownSec(0);
      return;
    }
    setSupersededCooldownSec(3);
    const id = setInterval(() => {
      setSupersededCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [supersededByDeviceLabel]);

  useEffect(() => {
    const onReconcile = (ev: Event) => {
      const custom = ev as CustomEvent<{
        summary?: string;
        entityIds?: string[];
        hasConflicts?: boolean;
      }>;
      if (!custom.detail?.summary) return;
      if (attemptId && custom.detail.entityIds && !custom.detail.entityIds.includes(attemptId)) {
        return;
      }
      setReconcileBanner({
        summary: custom.detail.summary,
        hasConflicts: Boolean(custom.detail.hasConflicts),
      });
    };
    window.addEventListener('savepoint:reconcile-summary', onReconcile);
    return () => window.removeEventListener('savepoint:reconcile-summary', onReconcile);
  }, [attemptId]);

  // === 2. SNAPSHOT CAPTURE & STATE RESTORE ===
  const saveContextSnapshot = useCallback(
    (
      stepOverride?: number,
      syncRemote = true,
      viewModeOverride?: 'question' | 'review',
      viewStyleOverride?: AttemptViewStyle,
      keepalive = false
    ) => {
      if (!attemptId || !attempt) return;
      const step = stepOverride ?? currentIdxRef.current;
      const mode = viewModeOverride ?? viewMode;
      const style = viewStyleOverride ?? viewStyle;
      const activeEl = document.activeElement as HTMLElement | null;
      const isText =
        activeEl instanceof HTMLTextAreaElement ||
        (activeEl instanceof HTMLInputElement &&
          (activeEl.type === 'text' || activeEl.type === 'number'));
      const focusedField =
        activeEl?.id &&
        (activeEl.id.startsWith('short-answer-') ||
          activeEl.id.startsWith('integer-answer-') ||
          activeEl.id.startsWith('mcq-opt-'))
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
          cursorStart: isText ? (activeEl.selectionStart ?? undefined) : undefined,
          cursorEnd: isText ? (activeEl.selectionEnd ?? undefined) : undefined,
          navigatorOpen: mobileNavOpen,
          activeTab: mode,
          viewStyle: style,
        },
        transient: {
          testTitle: attempt.test.title,
          totalQuestions: attempt.test.questions.length,
          questionIndex: step,
          flaggedCount: flaggedIds.length,
          flaggedQuestionIds: flaggedIds,
          unsavedCount: useEngineStore.getState().outboxItems.length,
          offlineUsedMs: useEngineStore.getState().offlineUsedMs,
          sessionEpoch: attempt.sessionEpoch,
        },
        syncRemote,
        keepalive,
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

        if (isEffectivelyOnline()) {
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
          if (k.startsWith('answer.')) {
            if (Array.isArray(v.value)) {
              nextAnswers[k.slice('answer.'.length)] = JSON.stringify(v.value);
            } else if (typeof v.value === 'string') {
              nextAnswers[k.slice('answer.'.length)] = v.value;
            } else if (typeof v.value === 'number') {
              nextAnswers[k.slice('answer.'.length)] = String(v.value);
            }
          } else if (k.startsWith('flag.')) {
            nextFlags[k.slice('flag.'.length)] = Boolean(v.value);
          }
        }
        setAnswers(nextAnswers);
        setFlags(nextFlags);

        const isPendingSubmit = await hasPendingAttemptSubmit(loadedAttempt.id);
        if (active && isPendingSubmit) {
          setQueuedOfflineSubmit(true);
        }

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
          if (snap.uiState.viewStyle === 'list' || snap.uiState.viewStyle === 'paged') {
            setViewStyle(snap.uiState.viewStyle);
          }
          if (snap.uiState.activeTab === 'review') {
            setViewMode('review');
          } else if (snap.uiState.activeTab === 'list') {
            setViewStyle('list');
          } else if (snap.uiState.activeTab === 'paged') {
            setViewStyle('paged');
          }

          const targetScrollY = snap.uiState.scrollY || 0;
          requestAnimationFrame(() => {
            window.scrollTo(0, targetScrollY);
            // Re-apply once layout/lazy diagram heights settle if user hasn't scrolled
            if (targetScrollY > 0) {
              setTimeout(() => {
                if (Math.abs(window.scrollY - targetScrollY) > 12) {
                  window.scrollTo(0, targetScrollY);
                }
              }, 90);
            }
            const activeEl = document.activeElement;
            if (activeEl && activeEl !== document.body && activeEl !== document.documentElement) {
              return;
            }
            const focusTarget = snap.uiState.focusedField
              ? document.getElementById(snap.uiState.focusedField)
              : textareaRef.current;
            if (
              focusTarget instanceof HTMLTextAreaElement ||
              focusTarget instanceof HTMLInputElement
            ) {
              focusTarget.focus();
              if (
                typeof snap.uiState.cursorStart === 'number' &&
                typeof snap.uiState.cursorEnd === 'number'
              ) {
                try {
                  focusTarget.setSelectionRange(
                    snap.uiState.cursorStart,
                    snap.uiState.cursorEnd
                  );
                } catch {
                  // Some input types do not support selection range
                }
              }
            } else if (focusTarget instanceof HTMLElement) {
              focusTarget.focus();
            }
          });
        }

        setMetric('lastRestoreMs', Math.round(performance.now() - t0));

        if (snap) {
          const restoredFlags = Object.values(nextFlags).filter(Boolean).length;
          const pendingOps = useEngineStore.getState().outboxItems.length;
          const hadMeaningfulRestore =
            snap.step > 0 ||
            (snap.uiState.scrollY ?? 0) > 0 ||
            typeof snap.uiState.cursorStart === 'number' ||
            restoredFlags > 0 ||
            pendingOps > 0 ||
            loadedAttempt.sessionEpoch > 1;
          if (hadMeaningfulRestore) {
            const remainingMs = Math.max(
              0,
              new Date(loadedAttempt.deadlineAt).getTime() - Date.now()
            );
            setRestoreDiff({
              questionNumber: Math.min(snap.step + 1, loadedAttempt.test.questions.length),
              scrollY: Math.round(snap.uiState.scrollY ?? 0),
              cursorStart:
                typeof snap.uiState.cursorStart === 'number'
                  ? snap.uiState.cursorStart
                  : null,
              flagsCount: restoredFlags,
              pendingOpsCount: pendingOps,
              epoch: loadedAttempt.sessionEpoch,
              remainingMinutes: Math.max(0, Math.round(remainingMs / 60_000)),
            });
          }
        }

        if (isEffectivelyOnline()) {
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

  // === 3. SYNC EVENTS, HEARTBEAT & ONLINE REVALIDATION ===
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

  // Auto-save snapshot on visibilitychange / pagehide (keepalive) and throttled scroll
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingDebounces();
        saveContextSnapshot(undefined, isEffectivelyOnline(), undefined, undefined, true);
      }
    };
    const handlePageHide = () => {
      void flushPendingDebounces();
      saveContextSnapshot(undefined, isEffectivelyOnline(), undefined, undefined, true);
    };
    let scrollTimer: ReturnType<typeof setTimeout> | null = null;
    const handleScroll = () => {
      if (scrollTimer) return;
      scrollTimer = setTimeout(() => {
        scrollTimer = null;
        saveContextSnapshot(undefined, false);
      }, 350);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('scroll', handleScroll);
      if (scrollTimer) clearTimeout(scrollTimer);
    };
  }, [saveContextSnapshot]);

  // Navigate automatically once an offline-queued submission completes on reconnect
  useEffect(() => {
    if (!attemptId) return;
    const onSubmitted = (ev: Event) => {
      const detail = (ev as CustomEvent<{ attemptId?: string }>).detail;
      if (detail?.attemptId === attemptId) {
        setQueuedOfflineSubmit(false);
        navigate(`/result/${attemptId}`);
      }
    };
    window.addEventListener('savepoint:attempt-submitted', onSubmitted);
    return () => {
      window.removeEventListener('savepoint:attempt-submitted', onSubmitted);
    };
  }, [attemptId, navigate]);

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

  // === 4. ANSWER/FLAG HANDLERS, TAKEOVER & SUBMIT ===
  const selectQuestion = (idx: number) => {
    if (isDeviceLocked) return;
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
    if (isDeviceLocked) return;
    void flushPendingDebounces();
    setViewMode('review');
    saveContextSnapshot(currentIdx, true, 'review');
  };

  const lastWordLimitToastRef = useRef(0);

  const handleAnswerChange = (
    questionId: string,
    value: string,
    immediate = false
  ) => {
    if (!attemptId || !attempt || isDeviceLocked) return;
    let nextValue = value;
    const question = questions.find((item) => item.id === questionId);
    if (
      question?.type === 'SHORT_TEXT' &&
      question.maxWords !== null &&
      question.maxWords !== undefined &&
      question.maxWords > 0
    ) {
      const prevWords = countWords(answers[questionId] ?? '');
      const nextWords = countWords(value);
      if (nextWords > question.maxWords && nextWords > prevWords) {
        nextValue = truncateToMaxWords(value, question.maxWords);
        if (Date.now() - lastWordLimitToastRef.current > 2000) {
          lastWordLimitToastRef.current = Date.now();
          toast.warning(`Maximum ${question.maxWords} words allowed for Q${question.order}.`);
        }
      }
    }
    setAnswers((prev) => ({ ...prev, [questionId]: nextValue }));
    enqueueFieldChange(
      {
        entityType: 'attempt',
        entityId: attemptId,
        fieldKey: `answer.${questionId}`,
        value: nextValue,
        epoch: attempt.sessionEpoch,
      },
      immediate
    );
    scheduleIdleSnapshot();
  };

  const handleToggleFlag = useCallback(
    (questionId: string) => {
      if (!attemptId || !attempt || isDeviceLocked) return;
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
    [attemptId, attempt, flags, isDeviceLocked]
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
      setRestoreDiff((prev) => ({
        questionNumber: prev?.questionNumber ?? currentIdxRef.current + 1,
        scrollY: prev?.scrollY ?? Math.round(window.scrollY || 0),
        cursorStart: prev?.cursorStart ?? null,
        flagsCount: Object.values(flags).filter(Boolean).length,
        pendingOpsCount: useEngineStore.getState().outboxItems.length,
        epoch: res.attempt.sessionEpoch,
        remainingMinutes: prev?.remainingMinutes ??
          Math.max(0, Math.round((new Date(attempt?.deadlineAt ?? Date.now()).getTime() - Date.now()) / 60_000)),
      }));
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
      if (!isEffectivelyOnline()) {
        await queueAttemptSubmit(attemptId, deviceId);
        setQueuedOfflineSubmit(true);
        setSubmitConfirmOpen(false);
        toast.info(
          'Submission queued offline. Your answers will automatically submit when connection returns.'
        );
        return;
      }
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
      if (!isEffectivelyOnline()) {
        await queueAttemptSubmit(attemptId, deviceId);
        setQueuedOfflineSubmit(true);
        setSubmitConfirmOpen(false);
        toast.info(
          'Connection dropped during submit. Submission is queued and will auto-complete on reconnect.'
        );
      } else {
        toast.error(
          err instanceof Error
            ? err.message
            : 'Submission failed. Your answers are saved locally.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  // === 5. KEYBOARD SHORTCUTS & VALIDATION SUMMARY ===
  // Keyboard shortcuts (disabled while typing inside text inputs or locked)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isDeviceLocked) return;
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
        ['1', '2', '3', '4', '5', '6'].includes(e.key) &&
        (isSingleQuestion(currentQuestion) || isMultiQuestion(currentQuestion)) &&
        currentQuestion.options
      ) {
        const option = currentQuestion.options[Number(e.key) - 1];
        if (option) {
          e.preventDefault();
          if (isMultiQuestion(currentQuestion)) {
            const cur = parseMultiAnswer(answers[currentQuestion.id]);
            const next = cur.includes(option)
              ? cur.filter((x) => x !== option)
              : [...cur, option].sort();
            handleAnswerChange(currentQuestion.id, JSON.stringify(next), true);
          } else {
            handleAnswerChange(currentQuestion.id, option, true);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentQuestion, currentIdx, questions.length, viewMode, handleToggleFlag, answers]);

  const navItems = useMemo(
    () =>
      questions.map((q) => ({
        id: q.id,
        order: q.order,
        answered: isMultiQuestion(q)
          ? parseMultiAnswer(answers[q.id]).length > 0
          : Boolean(answers[q.id]?.trim()),
        flagged: Boolean(flags[q.id]),
        rejected: Boolean(rejectedOps[`answer.${q.id}`]),
      })),
    [questions, answers, flags, rejectedOps]
  );

  const unansweredCount = navItems.filter((n) => !n.answered).length;
  const flaggedCount = navItems.filter((n) => n.flagged).length;
  const validationWarnings = useMemo(() => {
    const warnings: Array<{ index: number; order: number; message: string }> = [];
    questions.forEach((q, idx) => {
      const val = (answers[q.id] ?? '').trim();
      if (!val) return;
      if (q.type === 'INTEGER' && !/^-?\d+$/.test(val)) {
        warnings.push({
          index: idx,
          order: q.order,
          message: `Q${q.order}: invalid integer format ("${val}")`,
        });
      } else if (q.type === 'SHORT_TEXT') {
        const wc = countWords(val);
        if (q.minWords !== null && q.minWords !== undefined && wc < q.minWords) {
          warnings.push({
            index: idx,
            order: q.order,
            message: `Q${q.order}: ${wc} words (minimum ${q.minWords})`,
          });
        } else if (q.maxWords !== null && q.maxWords !== undefined && wc > q.maxWords) {
          warnings.push({
            index: idx,
            order: q.order,
            message: `Q${q.order}: ${wc} words (exceeds ${q.maxWords} max)`,
          });
        }
      }
    });
    return warnings;
  }, [questions, answers]);
  const offlineBudgetExhausted = offlineUsedMs >= offlineBudgetSec * 1000;

  if (loading) {
    return (
      <div className="min-h-screen bg-bg">
        <div className="h-14 sm:h-16 border-b border-border bg-surface px-3 sm:px-6 flex items-center justify-between gap-2">
          <Skeleton className="h-5 w-36 sm:w-48" />
          <Skeleton className="h-7 sm:h-8 w-20 sm:w-24 rounded-pill" />
          <Skeleton className="h-7 sm:h-8 w-24 sm:w-32 rounded-pill" />
        </div>
        <div className="mx-auto max-w-[1200px] px-3 sm:px-4 py-4 sm:py-8 space-y-3 sm:space-y-6">
          <Skeleton className="h-11 sm:h-14 w-full rounded-[12px] sm:rounded-[14px]" />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-6">
            <Skeleton className="h-40 sm:h-96 w-full rounded-[12px] sm:rounded-[14px]" />
            <Skeleton className="h-64 sm:h-96 w-full rounded-[12px] sm:rounded-[14px]" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !attempt) {
    return (
      <div className="min-h-screen bg-bg flex items-center justify-center px-4">
        <Card className="max-w-md w-full p-5 sm:p-8 text-center space-y-3 sm:space-y-4">
          <AlertTriangle className="h-7 w-7 sm:h-8 sm:w-8 text-state-error-fg mx-auto" />
          <h1 className="type-h3 text-text">Unable to open assessment</h1>
          <p className="text-[13px] sm:text-[14px] text-text-2">{error || 'Attempt missing.'}</p>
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
    const rejection = rejectedOps[`answer.${q.id}`];
    const multiSelected = isMultiQuestion(q) ? parseMultiAnswer(selectedAnswer) : [];
    const isChoice = (isSingleQuestion(q) || isMultiQuestion(q)) && Boolean(q.options);
    const isAnswered = isMultiQuestion(q)
      ? multiSelected.length > 0
      : Boolean(selectedAnswer.trim());

    const intInvalid =
      q.type === 'INTEGER' &&
      selectedAnswer.trim() !== '' &&
      !/^-?\d+$/.test(selectedAnswer.trim());

    const wordCount = q.type === 'SHORT_TEXT' ? countWords(selectedAnswer) : 0;
    const minW = q.minWords ?? null;
    const maxW = q.maxWords ?? null;
    const underMinWords =
      q.type === 'SHORT_TEXT' &&
      isAnswered &&
      minW !== null &&
      wordCount < minW;
    const overMaxWords =
      q.type === 'SHORT_TEXT' &&
      isAnswered &&
      maxW !== null &&
      wordCount > maxW;

    return (
      <div
        className={cn(
          'flex-1 rounded-[12px] border bg-surface overflow-hidden flex flex-col',
          isPaged && 'shadow-sm sm:rounded-[14px]',
          rejection
            ? 'border-state-error-fg/75'
            : isAnswered
              ? 'border-state-saved-fg/65'
              : 'border-border'
        )}
      >
        {/* Status header strip */}
        <div
          className={cn(
            'px-3.5 sm:px-6 py-2 sm:py-3 flex items-center justify-between text-[12px] sm:text-[14px] font-medium',
            rejection
              ? 'bg-state-error-bg text-state-error-fg'
              : isAnswered
                ? 'bg-state-saved-bg text-state-saved-fg'
                : 'bg-surface-2 text-text-2'
          )}
        >
          <span>
            {rejection
              ? 'Answer not saved'
              : isAnswered
                ? 'Answer saved'
                : isMultiQuestion(q)
                  ? 'Select all matching options'
                  : isChoice
                    ? 'Choose an option'
                    : q.type === 'INTEGER'
                      ? 'Enter a whole number'
                      : 'Write your response'}
          </span>
          <span className="tabular-nums text-[12px] sm:text-[13px]">
            {rejection ? 'Rejected' : isAnswered ? 'Saved' : 'Not answered'}
          </span>
        </div>

        {/* Body */}
        <div className={cn('flex-1 space-y-2.5 sm:space-y-4', isPaged ? 'p-3.5 sm:p-6' : 'p-3.5 sm:p-5')}>
          {rejection && (
            <div
              role="alert"
              data-testid={`rejection-error-${q.id}`}
              className="rounded-control border border-state-error-fg/40 bg-state-error-bg px-3 py-2 text-[12px] sm:text-[13px] font-medium text-state-error-fg"
            >
              Answer not saved: {rejection.reason}
            </div>
          )}
          <div className="flex items-center gap-2.5 sm:gap-4">
            <span className="text-[12px] sm:text-[14px] font-semibold text-text shrink-0">
              {isMultiQuestion(q)
                ? 'Options (multiple choice)'
                : isChoice
                  ? 'Options'
                  : q.type === 'INTEGER'
                    ? 'Numerical answer'
                    : 'Your response'}
            </span>
            <div className="h-px flex-1 bg-border" />
          </div>

          {isChoice && q.options ? (
            <div
              role={isMultiQuestion(q) ? 'group' : 'radiogroup'}
              aria-label={`Question ${q.order} choices`}
              className="space-y-2 sm:space-y-3"
            >
              {q.options.map((opt, oIdx) => {
                const isMulti = isMultiQuestion(q);
                const checked = isMulti
                  ? multiSelected.includes(opt)
                  : selectedAnswer === opt;
                const letter = OPTION_LETTERS[oIdx] ?? String(oIdx + 1);
                return (
                  <button
                    key={opt}
                    id={`mcq-opt-${q.id}-${oIdx}`}
                    type="button"
                    role={isMulti ? 'checkbox' : 'radio'}
                    aria-checked={checked}
                    onClick={() => {
                      if (!isPaged) setCurrentIdx(qIdx);
                      if (isMulti) {
                        const next = checked
                          ? multiSelected.filter((x) => x !== opt)
                          : [...multiSelected, opt].sort();
                        handleAnswerChange(q.id, JSON.stringify(next), true);
                      } else {
                        handleAnswerChange(q.id, opt, true);
                      }
                    }}
                    className={cn(
                      'relative w-full min-h-[44px] sm:min-h-[52px] flex items-center justify-between gap-2.5 sm:gap-3 px-3 sm:px-4 py-2 sm:py-3 rounded-[10px] border text-left transition-colors cursor-pointer',
                      checked
                        ? 'border-state-saved-fg bg-state-saved-bg/45 text-text'
                        : 'border-border bg-surface text-text hover:border-border-strong hover:bg-surface-2'
                    )}
                  >
                    <span className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'h-4 w-4 sm:h-5 sm:w-5 shrink-0 rounded-[5px] border flex items-center justify-center',
                          checked
                            ? 'border-text bg-text text-surface'
                            : 'border-border-strong bg-surface'
                        )}
                      >
                        {checked && <Check className="h-3 w-3 sm:h-3.5 sm:w-3.5" strokeWidth={2.5} />}
                      </span>
                      <span className="text-[14px] sm:text-[15px] leading-[20px] sm:leading-[22px] font-normal">
                        <span className="font-medium mr-1.5 sm:mr-2">{letter}.</span>
                        {opt}
                      </span>
                    </span>

                    {checked ? (
                      <span className="shrink-0 rounded-[6px] bg-state-saved-fg px-2 sm:px-2.5 py-0.5 text-[12px] font-semibold text-white">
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
          ) : q.type === 'INTEGER' ? (
            <div className="space-y-2">
              <label
                htmlFor={`integer-answer-${q.id}`}
                className="block text-[12px] sm:text-[13px] text-text-2"
              >
                Enter an integer value (e.g. 30, -5, 0)
              </label>
              <Input
                id={`integer-answer-${q.id}`}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="Enter whole number…"
                value={selectedAnswer}
                onFocus={() => {
                  if (!isPaged) setCurrentIdx(qIdx);
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  handleAnswerChange(q.id, val, false);
                }}
                onBlur={() => {
                  void flushPendingDebounces();
                  saveContextSnapshot(undefined, true);
                }}
              />
              {intInvalid && (
                <p className="text-[12px] text-state-error-fg" role="alert">
                  Please enter a valid whole integer (digits with optional leading minus).
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <label htmlFor={`short-answer-${q.id}`} className="sr-only">
                Your response
              </label>
              <Textarea
                ref={isPaged ? textareaRef : undefined}
                id={`short-answer-${q.id}`}
                rows={isPaged ? 5 : 3}
                className={isPaged ? 'min-h-[108px] sm:min-h-[190px]' : 'min-h-[84px] sm:min-h-[110px]'}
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
                  saveContextSnapshot(undefined, true);
                }}
              />
              <div
                className="flex flex-wrap items-center justify-between gap-2 text-[12px] tabular-nums"
                data-testid={`word-counter-${q.id}`}
              >
                <span
                  className={cn(
                    underMinWords || overMaxWords
                      ? 'text-state-offline-fg font-medium'
                      : 'text-text-3'
                  )}
                >
                  {wordCount} {wordCount === 1 ? 'word' : 'words'}
                  {underMinWords ? ` (needs at least ${minW})` : ''}
                  {overMaxWords ? ` (exceeds max ${maxW})` : ''}
                </span>
                {(minW !== null || maxW !== null) && (
                  <span className="text-text-3">
                    {minW !== null ? `Min: ${minW}` : ''}
                    {minW !== null && maxW !== null ? ' · ' : ''}
                    {maxW !== null ? `Max: ${maxW}` : ''}
                  </span>
                )}
              </div>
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
        className="grid grid-cols-1 lg:grid-cols-[1fr_14px_1fr] gap-2.5 sm:gap-4 lg:gap-0 items-stretch"
      >
        {/* Left Question Card */}
        <div className="rounded-[12px] sm:rounded-[14px] border border-border bg-surface p-4 sm:p-6 shadow-sm flex flex-col justify-between min-h-0 lg:min-h-[420px]">
          <div className="space-y-2.5 sm:space-y-4">
            <div className="flex items-center gap-2.5 sm:gap-4">
              <span className="text-[12px] sm:text-[14px] font-semibold text-text tabular-nums shrink-0">
                Question {q.order} / {questions.length}
              </span>
              <div className="h-px flex-1 bg-border" />
              <span className="text-[12px] sm:text-[14px] font-medium text-text tabular-nums shrink-0">
                • {q.marks} {q.marks === 1 ? 'mark' : 'marks'}
              </span>
            </div>

            <h2 className="text-[15px] sm:text-[17px] leading-[22px] sm:leading-[28px] font-normal text-text">
              {q.prompt}
            </h2>

            {q.imageId && (
              <DiagramImage imageId={q.imageId} alt={q.imageAlt} />
            )}
          </div>

          <div className="mt-4 sm:mt-8 pt-2.5 sm:pt-4 border-t border-border/70 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleToggleFlag(q.id)}
                data-testid="flag-question-btn"
              >
                <Flag
                  className={cn(
                    'h-3.5 w-3.5 sm:h-4 sm:w-4',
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

            <div className="hidden sm:flex items-center gap-2 text-[13px] text-text-3">
              <span className="inline-flex items-center gap-1.5">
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
        <div className="flex flex-col gap-2.5 sm:gap-3">
          {renderAnswerPanel(q, qIdx, true)}

          {/* Separate Bottom Navigation Card in Paged View */}
          <div className="rounded-[12px] sm:rounded-[14px] border border-border bg-surface p-2 sm:p-3 shadow-sm grid grid-cols-2 gap-2 sm:gap-3">
            <Button
              variant="secondary"
              disabled={currentIdx === 0}
              onClick={() => selectQuestion(currentIdx - 1)}
              className="h-10 sm:h-11"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
              <span>Previous</span>
            </Button>

            {currentIdx < questions.length - 1 ? (
              <Button
                variant="secondary"
                onClick={() => selectQuestion(currentIdx + 1)}
                className="h-10 sm:h-11"
              >
                <span>Next</span>
                <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
              </Button>
            ) : (
              <Button
                onClick={enterReviewMode}
                className="h-10 sm:h-11"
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
        className="rounded-[12px] sm:rounded-[14px] border border-border bg-surface p-3.5 sm:p-6 shadow-sm space-y-3 sm:space-y-5 scroll-mt-16 sm:scroll-mt-20"
      >
        <div className="flex items-center gap-2.5 sm:gap-4">
          <span className="text-[12px] sm:text-[14px] font-semibold text-text tabular-nums shrink-0">
            Question {q.order} / {questions.length}
          </span>
          <div className="h-px flex-1 bg-border" />
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleToggleFlag(q.id);
              }}
              data-testid={`flag-question-btn-${q.order}`}
              aria-label={isFlagged ? `Unflag Question ${q.order}` : `Flag Question ${q.order}`}
              className={cn(
                'inline-flex items-center gap-1 sm:gap-1.5 rounded-pill px-2 sm:px-2.5 py-0.5 sm:py-1 text-[12px] font-medium transition-colors cursor-pointer',
                isFlagged
                  ? 'bg-state-offline-bg text-state-offline-fg'
                  : 'text-text-3 hover:bg-surface-2 hover:text-text'
              )}
            >
              <Flag
                className={cn(
                  'h-3 w-3 sm:h-3.5 sm:w-3.5',
                  isFlagged && 'fill-state-offline-fg'
                )}
                strokeWidth={1.75}
              />
              <span>{isFlagged ? 'Flagged' : 'Flag'}</span>
            </button>
            <span className="text-[12px] sm:text-[14px] font-medium text-text tabular-nums">
              • {q.marks} {q.marks === 1 ? 'mark' : 'marks'}
            </span>
          </div>
        </div>

        <h2 className="text-[15px] sm:text-[16px] leading-[22px] sm:leading-[26px] font-normal text-text">
          {q.prompt}
        </h2>

        {q.imageId && (
          <DiagramImage imageId={q.imageId} alt={q.imageAlt} />
        )}

        {renderAnswerPanel(q, qIdx, false)}
      </div>
    );
  };

  // === 6. RENDER ===
  return (
    <div className="min-h-screen bg-bg flex flex-col">
      {/* Exam Mode Header */}
      <header className="sticky top-0 z-30 border-b border-border bg-surface">
        <div className="mx-auto flex h-14 sm:h-16 max-w-[1200px] items-center justify-between gap-2 sm:gap-3 px-3 sm:px-6">
          <div className="min-w-0 flex-1 flex items-center gap-2">
            <h1 className="truncate text-[13px] sm:text-[15px] font-semibold text-text">
              {attempt.test.title}
            </h1>
            {(attempt.attemptNumber ?? 1) > 1 && (
              <Badge tone="neutral" className="shrink-0">
                Attempt #{attempt.attemptNumber}
              </Badge>
            )}
          </div>

          <div className="shrink-0">
            <TimerDisplay
              deadlineAtIso={attempt.deadlineAt}
              onExpire={() => void handleSubmit()}
            />
          </div>

          <div className="flex shrink-0 sm:flex-1 items-center justify-end gap-1.5 sm:gap-2">
            <StatePill />
            {isInspectorEnabled() && (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 px-2 text-[12px]"
                onClick={() => setInspectorOpen(!inspectorOpen)}
                aria-label="Toggle State Inspector"
                data-testid="attempt-inspector-btn"
              >
                <SlidersHorizontal className="h-4 w-4" strokeWidth={1.75} />
                <span className="hidden lg:inline">Inspector</span>
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="hidden md:inline-flex"
              disabled={isDeviceLocked}
              onClick={() => setInstructionsOpen(true)}
              data-testid="instructions-btn"
            >
              <BookOpen className="h-4 w-4" strokeWidth={1.75} />
              <span>Instructions</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="hidden sm:inline-flex"
              disabled={isDeviceLocked}
              onClick={enterReviewMode}
            >
              Review & submit
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="sm:hidden h-8 w-8 px-0"
              disabled={isDeviceLocked}
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open question navigator"
            >
              <LayoutGrid className="h-4 w-4" strokeWidth={1.75} />
            </Button>
          </div>
        </div>

        {restoreDiff && !reconcileBanner && (
          <div
            role="status"
            data-testid="restore-diff-card"
            className="border-t border-border bg-surface-2 px-3 sm:px-4 py-1.5 text-[11px] sm:text-[12px] text-text-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1"
          >
            <span className="font-semibold text-text">Restored state:</span>
            <span>Q{restoreDiff.questionNumber} <em className="not-italic text-state-saved-fg">(from snapshot)</em></span>
            <span>Scroll {restoreDiff.scrollY}px <em className="not-italic text-state-saved-fg">(from snapshot)</em></span>
            {restoreDiff.cursorStart !== null && (
              <span>Cursor {restoreDiff.cursorStart} <em className="not-italic text-state-saved-fg">(from snapshot)</em></span>
            )}
            <span>{restoreDiff.flagsCount} flags <em className="not-italic text-state-saved-fg">(from snapshot)</em></span>
            <span>{restoreDiff.pendingOpsCount} pending ops <em className="not-italic text-state-saved-fg">(from snapshot)</em></span>
            <span>Epoch {restoreDiff.epoch} <em className="not-italic text-accent">(from server)</em></span>
            <span>{restoreDiff.remainingMinutes}m left <em className="not-italic text-accent">(from server)</em></span>
            <button
              type="button"
              onClick={() => setRestoreDiff(null)}
              aria-label="Dismiss restored state breakdown"
              className="p-0.5 rounded hover:text-text cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {reconcileBanner && (
          <div
            role="status"
            data-testid="reconcile-summary-banner"
            className={cn(
              'border-t px-3 sm:px-4 py-2 text-[12px] sm:text-[13px] font-medium flex flex-wrap items-center justify-center gap-2 sm:gap-3',
              reconcileBanner.hasConflicts
                ? 'border-state-attention-fg/20 bg-state-attention-bg text-state-attention-fg'
                : 'border-state-saved-fg/20 bg-state-saved-bg text-state-saved-fg'
            )}
          >
            <span>{reconcileBanner.summary}</span>
            <button
              type="button"
              onClick={() => navigate('/conflicts')}
              className="underline font-semibold cursor-pointer"
            >
              View
            </button>
            <button
              type="button"
              onClick={() => setReconcileBanner(null)}
              aria-label="Dismiss reconciliation notice"
              className="p-0.5 rounded hover:opacity-80 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {queuedOfflineSubmit && (
          <div
            role="status"
            data-testid="queued-submit-banner"
            className="border-t border-state-attention-fg/20 bg-state-attention-bg px-3 sm:px-4 py-2 text-center text-[12px] sm:text-[13px] font-medium text-state-attention-fg flex items-center justify-center gap-2"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>
              Submission queued offline — will automatically finalize and redirect as soon as connection returns.
            </span>
          </div>
        )}

        {!online && (
          <div
            role="status"
            data-testid="offline-attempt-banner"
            className="border-t border-state-offline-fg/20 bg-state-offline-bg px-3 sm:px-4 py-1.5 sm:py-2 text-center text-[12px] sm:text-[13px] font-medium text-state-offline-fg flex items-center justify-center gap-1.5 sm:gap-2"
          >
            <CloudOff className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" strokeWidth={1.75} />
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
        className="mx-auto flex-1 w-full max-w-[1200px] px-3 sm:px-6 py-3.5 sm:py-6 space-y-3 sm:space-y-5 pb-8 sm:pb-14"
      >
        {viewMode === 'review' ? (
          <Card className="mx-auto max-w-[720px] p-4 sm:p-8 space-y-4 sm:space-y-6">
            <div className="space-y-1 sm:space-y-2">
              <h2 className="type-h2 text-text">Review and submit</h2>
              <p className="text-[13px] sm:text-[15px] text-text-2 tabular-nums">
                {unansweredCount} unanswered · {flaggedCount} flagged
              </p>
            </div>

            <div className="grid grid-cols-5 sm:grid-cols-8 gap-1.5 sm:gap-2">
              {navItems.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectQuestion(idx)}
                  className={cn(
                    'relative h-10 sm:h-12 rounded-control border font-mono text-[13px] sm:text-[14px] font-medium flex items-center justify-center cursor-pointer',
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

            <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 pt-3 sm:pt-4 border-t border-border">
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
              <div className="space-y-3.5 sm:space-y-5" data-testid="list-view-container">
                {questions.map((q, idx) => renderListQuestion(q, idx))}

                <Card className="p-3.5 sm:p-5 flex flex-wrap items-center justify-between gap-3 sm:gap-4">
                  <span className="text-[13px] sm:text-[14px] text-text-2 tabular-nums">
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
        <SheetContent side="bottom" className="p-4 sm:p-6">
          <QuestionNavigator
            questions={navItems}
            currentIndex={currentIdx}
            onSelect={selectQuestion}
          />
          <Button
            className="mt-4 sm:mt-5 w-full"
            onClick={() => {
              setMobileNavOpen(false);
              enterReviewMode();
            }}
          >
            Review & submit
          </Button>
        </SheetContent>
      </Dialog>

      {/* Instructions Dialog */}
      <Dialog open={instructionsOpen} onOpenChange={setInstructionsOpen}>
        <DialogContent>
          <DialogTitle>Assessment instructions</DialogTitle>
          <DialogDescription>
            {attempt.test.title} · {questions.length} questions ·{' '}
            {attempt.test.totalMarks ?? questions.reduce((s, q) => s + q.marks, 0)} marks
            {attempt.test.passingPercent ? ` · Pass threshold ${attempt.test.passingPercent}%` : ''}
          </DialogDescription>
          <div className="mt-4 space-y-3 text-[14px] text-text-2">
            <p>
              {attempt.test.instructions ||
                'Answer all questions carefully. Progress auto-saves locally and syncs across devices.'}
            </p>
            <ul className="list-disc pl-5 space-y-1 text-[13px]">
              <li>Offline allowance: {Math.round(offlineBudgetSec / 60)} minutes.</li>
              <li>Server-authoritative timer continues running regardless of device clock.</li>
              <li>Multiple-choice questions require selecting all matching options.</li>
            </ul>
          </div>
        </DialogContent>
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
            {isInspectorEnabled() && (
              <ShortcutRow keys="Ctrl + ." label="Toggle State Inspector" />
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Submit Confirmation Dialog */}
      <Dialog open={submitConfirmOpen} onOpenChange={setSubmitConfirmOpen}>
        <DialogContent>
          <DialogTitle>Submit assessment?</DialogTitle>
          <DialogDescription>
            {online
              ? 'Once submitted, your attempt is frozen and scored on the server.'
              : 'You are currently offline. Confirming now queues your submission and auto-submits when connection returns.'}
            {unansweredCount > 0
              ? ` You still have ${unansweredCount} unanswered ${unansweredCount === 1 ? 'question' : 'questions'}.`
              : ' All questions have been answered.'}
          </DialogDescription>
          {validationWarnings.length > 0 && (
            <div
              data-testid="submit-validation-warnings"
              className="mt-4 rounded-control border border-state-attention-fg/30 bg-state-attention-bg p-3 text-[12px] sm:text-[13px] text-state-attention-fg space-y-1.5"
            >
              <p className="font-semibold">Response checks ({validationWarnings.length})</p>
              <ul className="space-y-1">
                {validationWarnings.map((w) => (
                  <li key={w.order} className="flex items-center justify-between gap-2">
                    <span>{w.message}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSubmitConfirmOpen(false);
                        selectQuestion(w.index);
                      }}
                      className="underline font-medium shrink-0 cursor-pointer"
                    >
                      Fix
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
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
              {submitting
                ? 'Submitting…'
                : online
                  ? 'Confirm & submit'
                  : 'Queue offline submission'}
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
          <p className="mt-2 text-[12px] text-text-3">
            Taking over here will lock the other active device.
          </p>
          <div className="mt-6 flex flex-wrap justify-end gap-3">
            <Button variant="secondary" onClick={() => navigate('/home')}>
              Return home
            </Button>
            <Button
              disabled={takingOver || (Boolean(supersededByDeviceLabel) && supersededCooldownSec > 0)}
              onClick={() => void handleConfirmTakeover()}
              data-testid="confirm-takeover-btn"
            >
              {takingOver
                ? 'Switching…'
                : supersededByDeviceLabel && supersededCooldownSec > 0
                  ? `Take over on this device (${supersededCooldownSec}s)`
                  : 'Take over on this device'}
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
