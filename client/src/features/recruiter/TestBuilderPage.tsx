import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CheckCircle2,
  Eye,
  ImagePlus,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/engine/api';
import {
  enqueueFieldChange,
  flushOutbox,
  flushPendingDebounces,
  hydrateEntitiesFromServer,
  refreshConflicts,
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
import { subscribeSocketEvents } from '@/engine/sync/socketClient';
import { DiagramImage } from '@/components/DiagramImage';
import { Badge, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input, RadioCard, Textarea } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/overlays';
import { RecruiterShell } from './RecruiterShell';

type BuilderQuestionType =
  | 'SINGLE_CHOICE'
  | 'MULTI_CHOICE'
  | 'INTEGER'
  | 'SHORT_TEXT';

type BuilderDifficulty = 'EASY' | 'MEDIUM' | 'HARD';

export interface DraftQuestion {
  uid: string;
  type: BuilderQuestionType;
  difficulty: BuilderDifficulty;
  prompt: string;
  options: string[];
  correctOption: string;
  correctOptions: string[];
  correctInteger: string;
  explanation: string;
  minWords: string;
  maxWords: string;
  imageId: string | null;
  imageAlt: string;
  localImageDataUrl?: string | null;
  localImageName?: string | null;
  marks: number;
}

const STEPS = ['Details', 'Questions', 'Schedule & Rules', 'Publish'] as const;

function makeEmptyQuestion(type: BuilderQuestionType = 'SINGLE_CHOICE'): DraftQuestion {
  return {
    uid: `q_${crypto.randomUUID().slice(0, 8)}`,
    type,
    difficulty: 'MEDIUM',
    prompt: '',
    options: ['Option A', 'Option B', 'Option C', 'Option D'],
    correctOption: 'Option A',
    correctOptions: ['Option A'],
    correctInteger: '',
    explanation: '',
    minWords: type === 'SHORT_TEXT' ? '15' : '',
    maxWords: type === 'SHORT_TEXT' ? '150' : '',
    imageId: null,
    imageAlt: '',
    localImageDataUrl: null,
    localImageName: null,
    marks: type === 'SHORT_TEXT' ? 4 : type === 'MULTI_CHOICE' ? 3 : 2,
  };
}

function normalizeIncomingQuestion(raw: Record<string, unknown>): DraftQuestion {
  const rawType = String(raw.type || 'SINGLE_CHOICE');
  const type: BuilderQuestionType =
    rawType === 'MULTI_CHOICE' || (rawType === 'MCQ' && raw.allowMultiple)
      ? 'MULTI_CHOICE'
      : rawType === 'INTEGER'
        ? 'INTEGER'
        : rawType === 'SHORT_TEXT'
          ? 'SHORT_TEXT'
          : 'SINGLE_CHOICE';

  const opts = Array.isArray(raw.options)
    ? raw.options.map(String)
    : ['Option A', 'Option B', 'Option C', 'Option D'];

  return {
    uid: typeof raw.uid === 'string' ? raw.uid : `q_${crypto.randomUUID().slice(0, 8)}`,
    type,
    difficulty:
      raw.difficulty === 'EASY' || raw.difficulty === 'HARD'
        ? raw.difficulty
        : 'MEDIUM',
    prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
    options: opts.length >= 4 ? opts : [...opts, ...Array(4 - opts.length).fill('Option')],
    correctOption:
      typeof raw.correctOption === 'string' && raw.correctOption
        ? raw.correctOption
        : opts[0] ?? 'Option A',
    correctOptions: Array.isArray(raw.correctOptions)
      ? raw.correctOptions.map(String)
      : [opts[0] ?? 'Option A'],
    correctInteger:
      raw.correctInteger !== null && raw.correctInteger !== undefined
        ? String(raw.correctInteger)
        : '',
    explanation: typeof raw.explanation === 'string' ? raw.explanation : '',
    minWords:
      raw.minWords !== null && raw.minWords !== undefined ? String(raw.minWords) : '',
    maxWords:
      raw.maxWords !== null && raw.maxWords !== undefined ? String(raw.maxWords) : '',
    imageId: typeof raw.imageId === 'string' ? raw.imageId : null,
    imageAlt: typeof raw.imageAlt === 'string' ? raw.imageAlt : '',
    localImageDataUrl:
      typeof raw.localImageDataUrl === 'string' ? raw.localImageDataUrl : null,
    localImageName:
      typeof raw.localImageName === 'string' ? raw.localImageName : null,
    marks: typeof raw.marks === 'number' && raw.marks >= 1 ? raw.marks : 2,
  };
}

async function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

export function TestBuilderPage() {
  const { draftId = 'new' } = useParams<{ draftId: string }>();
  const navigate = useNavigate();
  const { user, online, pendingConflictsCount, setActiveSession } = useEngineStore();

  const existingTestId = draftId.startsWith('test_') ? draftId.slice(5) : null;
  const scopedDraftId = user ? `${user.id}:${draftId}` : draftId;

  const [step, setStep] = useState(0);
  const [title, setTitle] = useState('');
  const [roleTag, setRoleTag] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState(
    'Read each question carefully. Work saves automatically locally and across devices.'
  );
  const [durationMin, setDurationMin] = useState(45);
  const [passingPercent, setPassingPercent] = useState(60);
  const [offlineBudgetMin, setOfflineBudgetMin] = useState(10);
  const [graceSec, setGraceSec] = useState(30);
  const [windowDays, setWindowDays] = useState(7);
  const [maxAttempts, setMaxAttempts] = useState(1);
  const [questions, setQuestions] = useState<DraftQuestion[]>([
    {
      ...makeEmptyQuestion('SINGLE_CHOICE'),
      prompt: 'Which mechanism guarantees idempotent operation replay after network retries?',
      options: [
        'Client-generated opId checked against OpsLog',
        'Disabling HTTP keep-alive headers',
        'Clearing IndexedDB on reconnect',
        'GET query caching',
      ],
      correctOption: 'Client-generated opId checked against OpsLog',
      explanation: 'Unique client opIds deduplicate retries safely inside transactions.',
    },
  ]);
  const [saving, setSaving] = useState(false);
  const [uploadingUid, setUploadingUid] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const restoredOnceRef = useRef(false);
  const questionsRef = useRef(questions);
  questionsRef.current = questions;

  const totalMarks = useMemo(
    () => questions.reduce((s, q) => s + (Number(q.marks) || 1), 0),
    [questions]
  );
  const passingScore = Math.ceil((totalMarks * passingPercent) / 100);

  const validationIssues = useMemo(() => {
    const issues: string[] = [];
    if (title.trim().length < 3) issues.push('Title must be at least 3 characters.');
    if (roleTag.trim().length < 2) issues.push('Role tag is required.');
    if (description.trim().length < 5) issues.push('Description must be at least 5 characters.');
    if (durationMin < 30) issues.push('Minimum assessment duration is 30 minutes.');
    if (questions.length < 15) {
      issues.push(
        `Add ${15 - questions.length} more question${15 - questions.length === 1 ? '' : 's'} to publish (minimum 15).`
      );
    }
    questions.forEach((q, idx) => {
      if (q.prompt.trim().length < 3) {
        issues.push(`Q${idx + 1}: Prompt must be at least 3 characters.`);
      }
      if (q.type === 'SINGLE_CHOICE' || q.type === 'MULTI_CHOICE') {
        if (q.options.length < 4 || q.options.some((o) => !o.trim())) {
          issues.push(`Q${idx + 1}: Provide at least 4 non-empty options.`);
        }
        if (q.type === 'MULTI_CHOICE' && q.correctOptions.length < 1) {
          issues.push(`Q${idx + 1}: Select at least 1 correct option.`);
        }
      }
      if (q.type === 'INTEGER' && !/^-?\d+$/.test(q.correctInteger.trim())) {
        issues.push(`Q${idx + 1}: Specify a valid whole number expected answer.`);
      }
      if (
        q.type === 'SHORT_TEXT' &&
        q.minWords.trim() &&
        q.maxWords.trim() &&
        Number(q.minWords) > Number(q.maxWords)
      ) {
        issues.push(`Q${idx + 1}: Min words cannot exceed max words.`);
      }
    });
    return issues;
  }, [title, roleTag, description, durationMin, questions]);

  useEffect(() => {
    setActiveSession({
      workflow: 'test_builder',
      entityId: draftId,
      step,
    });
  }, [draftId, step, setActiveSession]);

  const saveBuilderSnapshot = useCallback(
    (nextStep = step, syncRemote = true, keepalive = false) => {
      const activeEl = document.activeElement as HTMLElement | null;
      void captureSnapshot({
        workflow: 'test_builder',
        entityId: draftId,
        step: nextStep,
        uiState: {
          route: `/recruiter/builder/${draftId}`,
          scrollY: window.scrollY,
          focusedField: activeEl?.id || undefined,
        },
        transient: {
          testTitle: title || 'Untitled draft',
          totalQuestions: questions.length,
          unsavedCount: useEngineStore.getState().outboxItems.length,
        },
        syncRemote,
        keepalive,
      });
    },
    [draftId, step, title, questions.length]
  );

  // Flush any offline-queued diagram images once connectivity returns
  const flushOfflineMedia = useCallback(async () => {
    if (!navigator.onLine) return;
    const current = questionsRef.current;
    const pending = current.filter((q) => !q.imageId && q.localImageDataUrl);
    if (pending.length === 0) return;

    let changed = false;
    const next = [...current];
    const uploadedQs: DraftQuestion[] = [];
    for (let i = 0; i < next.length; i++) {
      const q = next[i];
      if (!q.imageId && q.localImageDataUrl) {
        try {
          const res = await apiFetch<{ asset: { id: string } }>('/api/recruiter/media', {
            method: 'POST',
            body: JSON.stringify({
              fileName: q.localImageName || 'diagram.png',
              dataUrl: q.localImageDataUrl,
            }),
          });
          next[i] = {
            ...q,
            imageId: res.asset.id,
            localImageDataUrl: null,
            localImageName: null,
          };
          uploadedQs.push(next[i]);
          changed = true;
        } catch {
          // Retry on next reconnect
        }
      }
    }

    if (changed) {
      setQuestions(next);
      for (const uq of uploadedQs) {
        enqueueFieldChange({
          entityType: 'test_draft',
          entityId: scopedDraftId,
          fieldKey: `question.${uq.uid}`,
          value: uq,
          epoch: 1,
        });
      }
      toast.success('Offline question diagrams optimized and uploaded');
    }
  }, [scopedDraftId]);

  useEffect(() => {
    if (online) {
      void flushOfflineMedia();
    }
  }, [online, flushOfflineMedia]);

  useEffect(() => {
    return subscribeSocketEvents((event) => {
      if (event === 'network:reconnected') {
        void flushOfflineMedia();
      }
      if (event === 'conflict:resolved') {
        void refreshConflicts();
      }
    });
  }, [flushOfflineMedia]);

  const applyDraftFieldMap = useCallback(
    (map: Record<string, { value: unknown }>) => {
      if (typeof map.title?.value === 'string') setTitle(map.title.value);
      if (typeof map.roleTag?.value === 'string') setRoleTag(map.roleTag.value);
      if (typeof map.description?.value === 'string')
        setDescription(map.description.value);
      if (typeof map.instructions?.value === 'string')
        setInstructions(map.instructions.value);
      if (typeof map.durationMin?.value === 'number')
        setDurationMin(Math.max(30, map.durationMin.value));
      if (typeof map.passingPercent?.value === 'number')
        setPassingPercent(map.passingPercent.value);
      if (typeof map.offlineBudgetMin?.value === 'number')
        setOfflineBudgetMin(map.offlineBudgetMin.value);
      if (typeof map.graceSec?.value === 'number') setGraceSec(map.graceSec.value);
      if (typeof map.windowDays?.value === 'number') setWindowDays(map.windowDays.value);
      if (typeof map.maxAttempts?.value === 'number')
        setMaxAttempts(Math.min(10, Math.max(1, map.maxAttempts.value)));

      // Reconstruct granular per-question fields first so independent question edits merge cleanly
      const granularByUid = new Map<string, DraftQuestion>();
      for (const [k, entry] of Object.entries(map)) {
        if (k.startsWith('question.') && entry.value && typeof entry.value === 'object') {
          const uid = k.slice('question.'.length);
          const norm = normalizeIncomingQuestion({
            ...(entry.value as Record<string, unknown>),
            uid,
          });
          granularByUid.set(uid, norm);
        }
      }

      if (granularByUid.size > 0 || Array.isArray(map.questionOrder?.value)) {
        const orderList = Array.isArray(map.questionOrder?.value)
          ? (map.questionOrder.value as string[]).map(String)
          : [];
        const ordered: DraftQuestion[] = [];
        const seen = new Set<string>();
        for (const uid of orderList) {
          const found = granularByUid.get(uid);
          if (found) {
            ordered.push(found);
            seen.add(uid);
          }
        }
        // Preserve any concurrent questions added on another device
        for (const [uid, item] of granularByUid.entries()) {
          if (!seen.has(uid)) {
            ordered.push(item);
          }
        }
        if (ordered.length > 0) {
          setQuestions(ordered);
        }
      } else if (Array.isArray(map.questions?.value) && map.questions.value.length > 0) {
        setQuestions(
          (map.questions.value as Array<Record<string, unknown>>).map(
            normalizeIncomingQuestion
          )
        );
      }
    },
    []
  );

  // Hydrate resumable builder draft (or existing DB test) + exact workflow stage
  useEffect(() => {
    let active = true;

    async function hydrate() {
      try {
        let map: Record<string, { value: unknown }> = {};
        if (navigator.onLine) {
          if (existingTestId) {
            const testRes = await apiFetch<{
              test: {
                title: string;
                roleTag: string;
                description: string;
                instructions?: string | null;
                durationSec: number;
                passingPercent: number;
                offlineBudgetSec: number;
                graceSec: number;
                maxAttempts?: number;
                questions: Array<Record<string, unknown>>;
              };
            }>(`/api/recruiter/tests/${existingTestId}`);
            if (!active) return;
            const t = testRes.test;
            await idbSetMeta(`cachedBuilderTest:${existingTestId}`, t);
            setTitle(t.title);
            setRoleTag(t.roleTag);
            setDescription(t.description);
            if (t.instructions) setInstructions(t.instructions);
            setDurationMin(Math.max(30, Math.round(t.durationSec / 60)));
            setPassingPercent(t.passingPercent || 60);
            setOfflineBudgetMin(Math.round(t.offlineBudgetSec / 60));
            setGraceSec(t.graceSec);
            if (typeof t.maxAttempts === 'number') setMaxAttempts(t.maxAttempts);
            if (t.questions?.length > 0) {
              setQuestions(t.questions.map(normalizeIncomingQuestion));
            }
          }

          const res = await apiFetch<{
            fields: Array<{ fieldKey: string; value: unknown; version: number }>;
          }>(`/api/entities/test_draft/${encodeURIComponent(scopedDraftId)}`);
          map = await hydrateEntitiesFromServer(
            'test_draft',
            scopedDraftId,
            res.fields
          );
        } else {
          if (existingTestId) {
            const cachedT = await idbGetMeta<{
              title: string;
              roleTag: string;
              description: string;
              instructions?: string | null;
              durationSec: number;
              passingPercent: number;
              offlineBudgetSec: number;
              graceSec: number;
              questions: Array<Record<string, unknown>>;
            }>(`cachedBuilderTest:${existingTestId}`);
            if (cachedT && active) {
              setTitle(cachedT.title);
              setRoleTag(cachedT.roleTag);
              setDescription(cachedT.description);
              if (cachedT.instructions) setInstructions(cachedT.instructions);
              setDurationMin(Math.max(30, Math.round(cachedT.durationSec / 60)));
              setPassingPercent(cachedT.passingPercent || 60);
              setOfflineBudgetMin(Math.round(cachedT.offlineBudgetSec / 60));
              setGraceSec(cachedT.graceSec);
              if (cachedT.questions?.length > 0) {
                setQuestions(cachedT.questions.map(normalizeIncomingQuestion));
              }
            }
          }
          const localFields = await idbGetEntityFields('test_draft', scopedDraftId);
          for (const f of localFields) {
            map[f.fieldKey] = { value: f.value };
          }
        }

        if (!active) return;
        applyDraftFieldMap(map);
      } catch {
        const localFields = await idbGetEntityFields('test_draft', scopedDraftId);
        if (!active) return;
        const map: Record<string, { value: unknown }> = {};
        for (const f of localFields) map[f.fieldKey] = { value: f.value };
        applyDraftFieldMap(map);
      }

      const snap = await resolveLatestSnapshot('test_builder', draftId);
      if (!active || !snap || restoredOnceRef.current) return;
      restoredOnceRef.current = true;
      const clampedStep = Math.min(Math.max(0, snap.step), STEPS.length - 1);
      setStep(clampedStep);
      setActiveSession({ step: clampedStep });
      requestAnimationFrame(() => {
        window.scrollTo(0, snap.uiState.scrollY || 0);
        if (snap.uiState.focusedField) {
          document.getElementById(snap.uiState.focusedField)?.focus();
        }
      });
    }

    void hydrate();
    return () => {
      active = false;
    };
  }, [draftId, existingTestId, scopedDraftId, applyDraftFieldMap, setActiveSession]);

  // Capture snapshot on tab hide / pagehide (keepalive) and throttled scroll
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingDebounces();
        saveBuilderSnapshot(step, navigator.onLine, true);
      }
    };
    const onPageHide = () => {
      void flushPendingDebounces();
      saveBuilderSnapshot(step, navigator.onLine, true);
    };
    let scrollTimer: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      if (scrollTimer) return;
      scrollTimer = setTimeout(() => {
        scrollTimer = null;
        saveBuilderSnapshot(step, false);
      }, 350);
    };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('scroll', onScroll);
      if (scrollTimer) clearTimeout(scrollTimer);
    };
  }, [saveBuilderSnapshot, step]);

  const goToStep = (nextStep: number) => {
    const bounded = Math.min(Math.max(0, nextStep), STEPS.length - 1);
    void flushPendingDebounces();
    setStep(bounded);
    setActiveSession({ step: bounded });
    saveBuilderSnapshot(bounded, true);
  };

  const syncField = (fieldKey: string, value: unknown, nextStep = step, qCount?: number) => {
    enqueueFieldChange({
      entityType: 'test_draft',
      entityId: scopedDraftId,
      fieldKey,
      value,
      epoch: 1,
    });
    const activeEl = document.activeElement as HTMLElement | null;
    void captureSnapshot({
      workflow: 'test_builder',
      entityId: draftId,
      step: nextStep,
      uiState: {
        route: `/recruiter/builder/${draftId}`,
        scrollY: window.scrollY,
        focusedField: activeEl?.id || undefined,
      },
      transient: {
        testTitle:
          fieldKey === 'title' ? String(value) || 'Untitled draft' : title || 'Untitled draft',
        totalQuestions:
          qCount ??
          (fieldKey === 'questions' && Array.isArray(value)
            ? value.length
            : questions.length),
        unsavedCount: useEngineStore.getState().outboxItems.length,
      },
    });
  };

  const addQuestion = (type: BuilderQuestionType = 'SINGLE_CHOICE') => {
    const created = makeEmptyQuestion(type);
    const next = [...questions, created];
    setQuestions(next);
    syncField(`question.${created.uid}`, created, step, next.length);
    syncField(
      'questionOrder',
      next.map((q) => q.uid),
      step,
      next.length
    );
  };

  const updateQuestion = (idx: number, patch: Partial<DraftQuestion>) => {
    const next = questions.map((q, i) => (i === idx ? { ...q, ...patch } : q));
    const updatedQ = next[idx];
    setQuestions(next);
    if (updatedQ) {
      syncField(`question.${updatedQ.uid}`, updatedQ, step, next.length);
    }
  };

  const moveQuestion = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= questions.length) return;
    const next = [...questions];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item);
    setQuestions(next);
    syncField(
      'questionOrder',
      next.map((q) => q.uid),
      step,
      next.length
    );
  };

  const handleImageUpload = async (idx: number, file: File | null) => {
    if (!file) return;
    const validTypes = ['image/png', 'image/jpeg', 'image/webp'];
    if (!validTypes.includes(file.type)) {
      toast.error('Only PNG, JPG, and WebP diagram images are supported.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Diagram image must be 5 MB or smaller.');
      return;
    }

    const q = questions[idx];
    setUploadingUid(q.uid);
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      if (navigator.onLine) {
        try {
          const res = await apiFetch<{ asset: { id: string } }>('/api/recruiter/media', {
            method: 'POST',
            body: JSON.stringify({ fileName: file.name, dataUrl }),
          });
          updateQuestion(idx, {
            imageId: res.asset.id,
            imageAlt: q.imageAlt || file.name.replace(/\.[^.]+$/, ''),
            localImageDataUrl: null,
            localImageName: null,
          });
          toast.success('Diagram uploaded & optimized (WebP 480w / 960w / 1440w)');
          return;
        } catch {
          // Fall through to offline queued preview if request fails
        }
      }

      updateQuestion(idx, {
        imageId: null,
        imageAlt: q.imageAlt || file.name.replace(/\.[^.]+$/, ''),
        localImageDataUrl: dataUrl,
        localImageName: file.name,
      });
      toast.info('Diagram saved locally offline; will upload automatically on reconnect.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to attach image');
    } finally {
      setUploadingUid(null);
    }
  };

  const handleCreateOrUpdateTest = async (publish: boolean) => {
    if (!title.trim() || title.trim().length < 3) {
      toast.error('Title must be at least 3 characters.');
      goToStep(0);
      return;
    }
    if (!roleTag.trim() || roleTag.trim().length < 2) {
      toast.error('Role tag is required.');
      goToStep(0);
      return;
    }
    if (!description.trim() || description.trim().length < 5) {
      toast.error('Description must be at least 5 characters.');
      goToStep(0);
      return;
    }
    if (durationMin < 30) {
      toast.error('Minimum assessment duration is 30 minutes.');
      goToStep(2);
      return;
    }
    if (publish && validationIssues.length > 0) {
      toast.error(validationIssues[0]);
      return;
    }

    setSaving(true);
    try {
      await flushOfflineMedia();
      await flushPendingDebounces();
      await flushOutbox();

      const now = Date.now();
      const payload = {
        title: title.trim(),
        roleTag: roleTag.trim(),
        description: description.trim(),
        instructions: instructions.trim() || undefined,
        durationSec: Math.max(30, durationMin) * 60,
        passingPercent,
        windowStart: new Date(now).toISOString(),
        windowEnd: new Date(now + windowDays * 86400 * 1000).toISOString(),
        offlineBudgetSec: offlineBudgetMin * 60,
        graceSec,
        maxAttempts: Math.min(10, Math.max(1, maxAttempts)),
        publish,
        questions: questionsRef.current.map((q) => ({
          type: q.type,
          difficulty: q.difficulty,
          prompt: q.prompt.trim() || 'Technical question prompt',
          options:
            q.type === 'SINGLE_CHOICE' || q.type === 'MULTI_CHOICE'
              ? q.options.map((o) => o.trim() || 'Option')
              : undefined,
          allowMultiple: q.type === 'MULTI_CHOICE',
          correctOption: q.type === 'SINGLE_CHOICE' ? q.correctOption : undefined,
          correctOptions: q.type === 'MULTI_CHOICE' ? q.correctOptions : undefined,
          correctInteger:
            q.type === 'INTEGER' ? Number(q.correctInteger.trim() || 0) : undefined,
          explanation: q.explanation.trim() || undefined,
          minWords:
            q.type === 'SHORT_TEXT' && q.minWords.trim()
              ? Number(q.minWords)
              : undefined,
          maxWords:
            q.type === 'SHORT_TEXT' && q.maxWords.trim()
              ? Number(q.maxWords)
              : undefined,
          imageId: q.imageId || null,
          imageAlt: q.imageAlt.trim() || null,
          marks: Number(q.marks) || 1,
        })),
      };

      if (existingTestId) {
        await apiFetch(`/api/recruiter/tests/${existingTestId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch('/api/recruiter/tests', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }

      await deleteLocalSnapshot('test_builder', draftId);
      await clearRemoteSnapshot(draftId);
      await apiFetch(
        `/api/entities/test_draft/${encodeURIComponent(scopedDraftId)}`,
        { method: 'DELETE' }
      ).catch(() => {});
      toast.success(publish ? 'Assessment published' : 'Saved as draft');
      navigate('/recruiter/tests');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save assessment');
    } finally {
      setSaving(false);
    }
  };

  return (
    <RecruiterShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => navigate('/recruiter/tests')}
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div>
              <h1 className="type-h2 text-text">
                {existingTestId ? 'Edit Assessment' : 'Test Builder'}
              </h1>
              <p className="text-[13px] text-text-2">
                Auto-saves offline and cross-device with 3-way conflict protection ·{' '}
                {questions.length} questions · {totalMarks} marks
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setPreviewOpen(true)}
              data-testid="builder-preview-btn"
            >
              <Eye className="h-4 w-4" />
              <span>Preview assessment</span>
            </Button>

            {/* Stepper */}
            <div className="flex items-center gap-1.5 flex-wrap" role="tablist">
              {STEPS.map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  role="tab"
                  aria-selected={step === idx}
                  onClick={() => goToStep(idx)}
                  className={`px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-pill text-[12px] sm:text-[13px] font-medium border cursor-pointer ${
                    step === idx
                      ? 'border-accent bg-accent text-white'
                      : idx < step
                        ? 'border-state-saved-fg/30 bg-state-saved-bg text-state-saved-fg'
                        : 'border-border bg-surface text-text-2'
                  }`}
                >
                  {idx + 1}. {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {pendingConflictsCount > 0 && (
          <Card className="p-3.5 sm:p-4 border-state-attention-fg/50 bg-state-attention-bg flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
            <div className="flex items-center gap-2 text-[13px] sm:text-[14px] text-state-attention-fg">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>
                {pendingConflictsCount} conflicting edit
                {pendingConflictsCount === 1 ? '' : 's'} detected from another device.
              </span>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => navigate('/conflicts')}
            >
              Resolve conflicts
            </Button>
          </Card>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
          {/* Left Form */}
          <Card className="lg:col-span-8 p-4 sm:p-6 space-y-4 sm:space-y-6">
            {step === 0 && (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="builder-title" className="text-[14px] font-medium text-text">
                    Assessment title
                  </label>
                  <Input
                    id="builder-title"
                    placeholder="e.g., Frontend Reliability Screening"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      syncField('title', e.target.value);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="builder-role" className="text-[14px] font-medium text-text">
                    Role tag
                  </label>
                  <Input
                    id="builder-role"
                    placeholder="e.g., Frontend Engineer"
                    value={roleTag}
                    onChange={(e) => {
                      setRoleTag(e.target.value);
                      syncField('roleTag', e.target.value);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="builder-desc" className="text-[14px] font-medium text-text">
                    Description
                  </label>
                  <Textarea
                    id="builder-desc"
                    rows={3}
                    placeholder="Briefly describe what this assessment evaluates."
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      syncField('description', e.target.value);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="builder-instructions" className="text-[14px] font-medium text-text">
                    Candidate instructions
                  </label>
                  <Textarea
                    id="builder-instructions"
                    rows={3}
                    placeholder="Rules, scoring notes, and offline guidance displayed to candidates."
                    value={instructions}
                    onChange={(e) => {
                      setInstructions(e.target.value);
                      syncField('instructions', e.target.value);
                    }}
                  />
                </div>
              </div>
            )}

            {step === 1 && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-border bg-surface-2 px-4 py-2.5 text-[13px]">
                  <span className="text-text-2">
                    Questions: <strong className="text-text">{questions.length}</strong> / 15 min required to publish
                  </span>
                  <span className="font-medium text-text tabular-nums">
                    Total Marks: {totalMarks}
                  </span>
                </div>

                {questions.map((q, idx) => (
                  <div
                    key={q.uid}
                    data-testid={`builder-question-${idx}`}
                    className="rounded-card border border-border bg-surface-2 p-4 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[14px] font-semibold text-text">
                        Question {idx + 1}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label={`Question ${idx + 1} type`}
                          value={q.type}
                          onChange={(e) => {
                            const nextType = e.target.value as BuilderQuestionType;
                            updateQuestion(idx, {
                              type: nextType,
                              minWords: nextType === 'SHORT_TEXT' && !q.minWords ? '15' : q.minWords,
                              maxWords: nextType === 'SHORT_TEXT' && !q.maxWords ? '150' : q.maxWords,
                            });
                          }}
                          className="h-8 rounded-control border border-border bg-surface px-2 text-[13px] text-text"
                        >
                          <option value="SINGLE_CHOICE">Single Choice</option>
                          <option value="MULTI_CHOICE">Multiple Choice (Multi-select)</option>
                          <option value="INTEGER">Integer Answer</option>
                          <option value="SHORT_TEXT">Text-Based Descriptive</option>
                        </select>

                        <select
                          aria-label={`Question ${idx + 1} difficulty`}
                          value={q.difficulty}
                          onChange={(e) =>
                            updateQuestion(idx, {
                              difficulty: e.target.value as BuilderDifficulty,
                            })
                          }
                          className="h-8 rounded-control border border-border bg-surface px-2 text-[13px] text-text"
                        >
                          <option value="EASY">Easy</option>
                          <option value="MEDIUM">Medium</option>
                          <option value="HARD">Hard</option>
                        </select>

                        <div className="flex items-center gap-1">
                          <label htmlFor={`q-marks-${q.uid}`} className="text-[12px] text-text-3">
                            Marks
                          </label>
                          <Input
                            id={`q-marks-${q.uid}`}
                            type="number"
                            min={1}
                            max={100}
                            value={q.marks}
                            onChange={(e) =>
                              updateQuestion(idx, {
                                marks: Math.max(1, Number(e.target.value) || 1),
                              })
                            }
                            className="h-8 w-16 px-2 text-[13px]"
                          />
                        </div>

                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveQuestion(idx, -1)}
                          className="p-1 text-text-3 hover:text-text disabled:opacity-30 cursor-pointer"
                          aria-label="Move question up"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === questions.length - 1}
                          onClick={() => moveQuestion(idx, 1)}
                          className="p-1 text-text-3 hover:text-text disabled:opacity-30 cursor-pointer"
                          aria-label="Move question down"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>

                        {questions.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const removed = questions[idx];
                              const next = questions.filter((_, i) => i !== idx);
                              setQuestions(next);
                              if (removed) {
                                syncField(`question.${removed.uid}`, null, step, next.length);
                              }
                              syncField(
                                'questionOrder',
                                next.map((item) => item.uid),
                                step,
                                next.length
                              );
                            }}
                            className="p-1.5 text-text-3 hover:text-state-error-fg cursor-pointer"
                            aria-label="Remove question"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <Textarea
                      id={`q-prompt-${q.uid}`}
                      rows={2}
                      placeholder="Enter clear, unambiguous question prompt"
                      value={q.prompt}
                      onChange={(e) => updateQuestion(idx, { prompt: e.target.value })}
                    />

                    {/* Technical Diagram / Image Attachment */}
                    <div className="space-y-2 rounded-control border border-dashed border-border bg-surface p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label
                          htmlFor={`q-img-${q.uid}`}
                          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-text cursor-pointer hover:text-accent"
                        >
                          <ImagePlus className="h-4 w-4" />
                          <span>
                            {uploadingUid === q.uid
                              ? 'Optimizing WebP variants…'
                              : q.imageId || q.localImageDataUrl
                                ? 'Replace diagram (PNG, JPG, WebP)'
                                : 'Attach diagram / illustration (PNG, JPG, WebP)'}
                          </span>
                        </label>
                        <input
                          id={`q-img-${q.uid}`}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="sr-only"
                          onChange={(e) => {
                            const file = e.target.files?.[0] ?? null;
                            void handleImageUpload(idx, file);
                            e.target.value = '';
                          }}
                        />
                        {(q.imageId || q.localImageDataUrl) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              updateQuestion(idx, {
                                imageId: null,
                                localImageDataUrl: null,
                                localImageName: null,
                                imageAlt: '',
                              })
                            }
                          >
                            <X className="h-3.5 w-3.5" />
                            <span>Remove image</span>
                          </Button>
                        )}
                      </div>

                      {(q.imageId || q.localImageDataUrl) && (
                        <div className="space-y-2 pt-1">
                          <DiagramImage
                            imageId={q.imageId}
                            localDataUrl={q.localImageDataUrl}
                            alt={q.imageAlt}
                          />
                          {!q.imageId && q.localImageDataUrl && (
                            <Badge tone="offline">
                              Queued offline — will upload & optimize automatically on reconnect
                            </Badge>
                          )}
                          <Input
                            placeholder="Diagram alt description (accessibility)"
                            value={q.imageAlt}
                            onChange={(e) => updateQuestion(idx, { imageAlt: e.target.value })}
                          />
                        </div>
                      )}
                    </div>

                    {/* Choice Questions */}
                    {(q.type === 'SINGLE_CHOICE' || q.type === 'MULTI_CHOICE') && (
                      <div className="space-y-2">
                        <span className="block text-[12px] text-text-3">
                          {q.type === 'MULTI_CHOICE'
                            ? 'Check all correct answers (minimum 4 options):'
                            : 'Select the single correct answer (minimum 4 options):'}
                        </span>
                        {q.options.map((opt, oIdx) => {
                          const isChecked =
                            q.type === 'MULTI_CHOICE'
                              ? q.correctOptions.includes(opt)
                              : q.correctOption === opt;
                          return (
                            <div key={oIdx} className="flex items-center gap-2">
                              <input
                                type={q.type === 'MULTI_CHOICE' ? 'checkbox' : 'radio'}
                                name={`correct-${q.uid}`}
                                checked={isChecked}
                                onChange={() => {
                                  if (q.type === 'MULTI_CHOICE') {
                                    const nextOpts = isChecked
                                      ? q.correctOptions.filter((v) => v !== opt)
                                      : [...q.correctOptions, opt];
                                    updateQuestion(idx, { correctOptions: nextOpts });
                                  } else {
                                    updateQuestion(idx, { correctOption: opt });
                                  }
                                }}
                                aria-label={`Mark option ${oIdx + 1} correct`}
                              />
                              <Input
                                value={opt}
                                onChange={(e) => {
                                  const nextVal = e.target.value;
                                  const nextOpts = q.options.map((o, oi) =>
                                    oi === oIdx ? nextVal : o
                                  );
                                  updateQuestion(idx, {
                                    options: nextOpts,
                                    correctOption:
                                      q.correctOption === opt ? nextVal : q.correctOption,
                                    correctOptions: q.correctOptions.map((c) =>
                                      c === opt ? nextVal : c
                                    ),
                                  });
                                }}
                              />
                              {q.options.length > 4 && (
                                <button
                                  type="button"
                                  aria-label="Remove option"
                                  onClick={() => {
                                    const nextOpts = q.options.filter((_, oi) => oi !== oIdx);
                                    updateQuestion(idx, {
                                      options: nextOpts,
                                      correctOption:
                                        q.correctOption === opt
                                          ? nextOpts[0] ?? ''
                                          : q.correctOption,
                                      correctOptions: q.correctOptions.filter((c) => c !== opt),
                                    });
                                  }}
                                  className="p-1 text-text-3 hover:text-state-error-fg cursor-pointer"
                                >
                                  <X className="h-4 w-4" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            updateQuestion(idx, {
                              options: [...q.options, `Option ${q.options.length + 1}`],
                            })
                          }
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Add option</span>
                        </Button>
                      </div>
                    )}

                    {/* Integer Question */}
                    {q.type === 'INTEGER' && (
                      <div className="space-y-1.5">
                        <label
                          htmlFor={`q-int-${q.uid}`}
                          className="text-[13px] font-medium text-text"
                        >
                          Expected integer answer
                        </label>
                        <Input
                          id={`q-int-${q.uid}`}
                          type="number"
                          step={1}
                          placeholder="e.g., 30"
                          value={q.correctInteger}
                          onChange={(e) =>
                            updateQuestion(idx, { correctInteger: e.target.value })
                          }
                        />
                      </div>
                    )}

                    {/* Text-Based Question Limits */}
                    {q.type === 'SHORT_TEXT' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-[12px] font-medium text-text-2">
                            Minimum words
                          </label>
                          <Input
                            type="number"
                            min={0}
                            value={q.minWords}
                            onChange={(e) =>
                              updateQuestion(idx, { minWords: e.target.value })
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[12px] font-medium text-text-2">
                            Maximum words
                          </label>
                          <Input
                            type="number"
                            min={1}
                            value={q.maxWords}
                            onChange={(e) =>
                              updateQuestion(idx, { maxWords: e.target.value })
                            }
                          />
                        </div>
                      </div>
                    )}

                    <Input
                      placeholder="Optional explanation / evaluation rubric (hidden from candidates until submission)"
                      value={q.explanation}
                      onChange={(e) =>
                        updateQuestion(idx, { explanation: e.target.value })
                      }
                    />
                  </div>
                ))}

                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => addQuestion('SINGLE_CHOICE')}
                    data-testid="add-question-btn"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Add question</span>
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => addQuestion('MULTI_CHOICE')}
                  >
                    + Multi-Select MCQ
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => addQuestion('INTEGER')}
                  >
                    + Integer Question
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => addQuestion('SHORT_TEXT')}
                  >
                    + Descriptive Text
                  </Button>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="builder-duration" className="text-[14px] font-medium text-text">
                    Duration (minutes — min 30)
                  </label>
                  <Input
                    id="builder-duration"
                    type="number"
                    min={30}
                    max={240}
                    value={durationMin}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setDurationMin(val);
                      syncField('durationMin', val);
                    }}
                  />
                  {durationMin < 30 && (
                    <p className="text-[12px] text-state-error-fg">
                      Minimum duration is 30 minutes.
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="builder-passing" className="text-[14px] font-medium text-text">
                    Passing percentage (%)
                  </label>
                  <Input
                    id="builder-passing"
                    type="number"
                    min={1}
                    max={100}
                    value={passingPercent}
                    onChange={(e) => {
                      const val = Math.min(100, Math.max(1, Number(e.target.value) || 60));
                      setPassingPercent(val);
                      syncField('passingPercent', val);
                    }}
                  />
                  <p className="text-[12px] text-text-3">
                    Passing mark threshold: {passingScore} / {totalMarks} marks
                  </p>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[14px] font-medium text-text">
                    Offline budget (minutes)
                  </label>
                  <Input
                    type="number"
                    min={0}
                    max={120}
                    value={offlineBudgetMin}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 0;
                      setOfflineBudgetMin(val);
                      syncField('offlineBudgetMin', val);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[14px] font-medium text-text">
                    In-flight grace (seconds)
                  </label>
                  <Input
                    type="number"
                    min={0}
                    max={300}
                    value={graceSec}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 0;
                      setGraceSec(val);
                      syncField('graceSec', val);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[14px] font-medium text-text">
                    Availability window (days)
                  </label>
                  <Input
                    type="number"
                    min={1}
                    max={60}
                    value={windowDays}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 7;
                      setWindowDays(val);
                      syncField('windowDays', val);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="builder-max-attempts" className="text-[14px] font-medium text-text">
                    Max attempts per candidate (1–10)
                  </label>
                  <Input
                    id="builder-max-attempts"
                    type="number"
                    min={1}
                    max={10}
                    value={maxAttempts}
                    onChange={(e) => {
                      const val = Math.min(10, Math.max(1, Number(e.target.value) || 1));
                      setMaxAttempts(val);
                      syncField('maxAttempts', val);
                    }}
                  />
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-4">
                <h2 className="type-h3 text-text">Review & Publish</h2>
                <p className="text-[14px] text-text-2">
                  Publishing enforces a 30-minute minimum duration and at least 15 validated questions.
                  Answer keys stay strictly server-side while attempts are in progress.
                </p>

                <div className="rounded-control border border-border bg-surface-2 p-4 space-y-2 text-[14px]">
                  <div className="flex justify-between">
                    <span className="text-text-3">Title</span>
                    <span className="text-text font-medium">{title || 'Untitled'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-3">Questions</span>
                    <span className="text-text font-medium">
                      {questions.length} (min 15 to publish)
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-3">Total marks / Pass</span>
                    <span className="text-text font-medium">
                      {totalMarks} marks ({passingScore} to pass · {passingPercent}%)
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-3">Duration / Offline budget</span>
                    <span className="text-text font-medium">
                      {durationMin}m (min 30m) / {offlineBudgetMin}m
                    </span>
                  </div>
                </div>

                {validationIssues.length > 0 ? (
                  <div className="rounded-control border border-state-offline-fg/40 bg-state-offline-bg p-4 space-y-1.5">
                    <div className="flex items-center gap-2 text-[13px] font-semibold text-state-offline-fg">
                      <AlertTriangle className="h-4 w-4" />
                      <span>Publish requirements checklist</span>
                    </div>
                    <ul className="list-disc pl-5 text-[13px] text-text-2 space-y-0.5">
                      {validationIssues.slice(0, 6).map((issue, i) => (
                        <li key={i}>{issue}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <div className="rounded-control border border-state-saved-fg/40 bg-state-saved-bg p-3 flex items-center gap-2 text-[13px] text-state-saved-fg">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>All publish requirements satisfied.</span>
                  </div>
                )}

                <div className="flex flex-wrap gap-3 pt-2">
                  <Button
                    variant="secondary"
                    disabled={saving || durationMin < 30}
                    onClick={() => void handleCreateOrUpdateTest(false)}
                  >
                    Save as draft
                  </Button>
                  <Button
                    disabled={saving || validationIssues.length > 0}
                    onClick={() => void handleCreateOrUpdateTest(true)}
                  >
                    <Check className="h-4 w-4" />
                    <span>{saving ? 'Publishing…' : 'Publish assessment'}</span>
                  </Button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-4 border-t border-border">
              <Button
                variant="secondary"
                disabled={step === 0}
                onClick={() => goToStep(step - 1)}
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Previous</span>
              </Button>
              {step < STEPS.length - 1 && (
                <Button onClick={() => goToStep(step + 1)}>
                  <span>Next</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              )}
            </div>
          </Card>

          {/* Right Live Candidate Preview */}
          <Card className="lg:col-span-4 p-4 sm:p-6 space-y-3.5 sm:space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-text-3 uppercase tracking-wider">
                Candidate preview
              </span>
              <Badge tone="neutral">
                {durationMin} min · {totalMarks} marks
              </Badge>
            </div>
            <div className="space-y-1">
              <p className="text-[12px] text-text-3">{roleTag || 'Role tag'}</p>
              <h3 className="type-h3 text-text">
                {title || 'Untitled assessment'}
              </h3>
              <p className="text-[14px] text-text-2">
                {description || 'Description preview will appear here.'}
              </p>
            </div>

            {questions[0] && (
              <div className="border-t border-border pt-4 space-y-3">
                <span className="text-[12px] text-text-3">
                  Question 1 of {questions.length} · {questions[0].type.replace('_', ' ')}
                </span>
                <p className="text-[15px] font-medium text-text">
                  {questions[0].prompt || 'Question prompt preview'}
                </p>
                {(questions[0].imageId || questions[0].localImageDataUrl) && (
                  <DiagramImage
                    imageId={questions[0].imageId}
                    localDataUrl={questions[0].localImageDataUrl}
                    alt={questions[0].imageAlt}
                  />
                )}
                {questions[0].type === 'SINGLE_CHOICE' || questions[0].type === 'MULTI_CHOICE' ? (
                  <div className="space-y-2 pointer-events-none">
                    {questions[0].options.slice(0, 4).map((opt, idx) => (
                      <RadioCard
                        key={idx}
                        checked={idx === 0}
                        label={opt}
                        onSelect={() => {}}
                      />
                    ))}
                  </div>
                ) : questions[0].type === 'INTEGER' ? (
                  <div className="rounded-control border border-border bg-surface-2 p-3 text-[13px] text-text-3">
                    Numeric integer answer box
                  </div>
                ) : (
                  <div className="rounded-control border border-border bg-surface-2 p-3 text-[13px] text-text-3">
                    Text response ({questions[0].minWords || 0}–{questions[0].maxWords || '∞'} words)
                  </div>
                )}
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Full Assessment Preview Modal */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogTitle>{title || 'Untitled assessment'}</DialogTitle>
          <DialogDescription>
            {roleTag || 'Role'} · {durationMin} min · {questions.length} questions ·{' '}
            {totalMarks} marks (Pass: {passingScore} marks / {passingPercent}%)
          </DialogDescription>
          {instructions && (
            <div className="mt-3 rounded-control border border-border bg-surface-2 p-3 text-[13px] text-text-2">
              <strong className="text-text block mb-1">Instructions</strong>
              {instructions}
            </div>
          )}
          <div className="mt-4 space-y-3">
            {questions.map((q, idx) => (
              <div
                key={q.uid}
                className="rounded-card border border-border bg-surface-2 p-4 space-y-2"
              >
                <div className="flex items-center justify-between text-[12px] text-text-3">
                  <span>
                    Q{idx + 1} · {q.type.replace('_', ' ')} · {q.difficulty}
                  </span>
                  <span className="font-medium text-text">{q.marks} marks</span>
                </div>
                <p className="text-[14px] font-medium text-text">
                  {q.prompt || '(No prompt entered)'}
                </p>
                {(q.imageId || q.localImageDataUrl) && (
                  <DiagramImage
                    imageId={q.imageId}
                    localDataUrl={q.localImageDataUrl}
                    alt={q.imageAlt}
                  />
                )}
                {(q.type === 'SINGLE_CHOICE' || q.type === 'MULTI_CHOICE') && (
                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[13px] text-text-2 pt-1">
                    {q.options.map((o, oi) => (
                      <li key={oi} className="rounded border border-border bg-surface px-2.5 py-1.5">
                        {String.fromCharCode(65 + oi)}. {o}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </RecruiterShell>
  );
}
