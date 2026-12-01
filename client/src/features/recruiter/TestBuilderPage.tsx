import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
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
import { idbGetEntityFields } from '@/engine/store/idb';
import { useEngineStore } from '@/engine/store/useEngineStore';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { Input, RadioCard, Textarea } from '@/components/ui/input';
import { RecruiterShell } from './RecruiterShell';

interface DraftQuestion {
  type: 'MCQ' | 'SHORT_TEXT';
  prompt: string;
  options: string[];
  correctOption: string;
  marks: number;
}

const STEPS = ['Details', 'Questions', 'Schedule & Rules', 'Publish'] as const;

export function TestBuilderPage() {
  const { draftId = 'new' } = useParams<{ draftId: string }>();
  const navigate = useNavigate();
  const { user, setActiveSession } = useEngineStore();
  const scopedDraftId = user ? `${user.id}:${draftId}` : draftId;

  const [step, setStep] = useState(0);
  const [title, setTitle] = useState('');
  const [roleTag, setRoleTag] = useState('');
  const [description, setDescription] = useState('');
  const [durationMin, setDurationMin] = useState(30);
  const [offlineBudgetMin, setOfflineBudgetMin] = useState(10);
  const [graceSec, setGraceSec] = useState(30);
  const [windowDays, setWindowDays] = useState(7);
  const [questions, setQuestions] = useState<DraftQuestion[]>([
    {
      type: 'MCQ',
      prompt: 'Which mechanism guarantees idempotent operation replay?',
      options: ['Client-generated opId', 'Disabling cache', 'Short debounce', 'GET query'],
      correctOption: 'Client-generated opId',
      marks: 2,
    },
  ]);
  const [saving, setSaving] = useState(false);
  const restoredOnceRef = useRef(false);

  useEffect(() => {
    setActiveSession({
      workflow: 'test_builder',
      entityId: draftId,
      step,
    });
  }, [draftId, step, setActiveSession]);

  const saveBuilderSnapshot = useCallback(
    (nextStep = step, syncRemote = true) => {
      void captureSnapshot({
        workflow: 'test_builder',
        entityId: draftId,
        step: nextStep,
        uiState: {
          route: `/recruiter/builder/${draftId}`,
          scrollY: window.scrollY,
        },
        transient: {
          testTitle: title || 'Untitled draft',
          totalQuestions: questions.length,
          unsavedCount: useEngineStore.getState().outboxItems.length,
        },
        syncRemote,
      });
    },
    [draftId, step, title, questions.length]
  );

  // Hydrate resumable builder draft + exact workflow stage across devices (online or IDB offline)
  useEffect(() => {
    let active = true;

    async function hydrate() {
      try {
        let map: Record<string, { value: unknown }> = {};
        if (navigator.onLine) {
          const res = await apiFetch<{
            fields: Array<{ fieldKey: string; value: unknown; version: number }>;
          }>(`/api/entities/test_draft/${encodeURIComponent(scopedDraftId)}`);
          map = await hydrateEntitiesFromServer(
            'test_draft',
            scopedDraftId,
            res.fields
          );
        } else {
          const localFields = await idbGetEntityFields('test_draft', scopedDraftId);
          for (const f of localFields) {
            map[f.fieldKey] = { value: f.value };
          }
        }

        if (!active) return;
        if (typeof map.title?.value === 'string') setTitle(map.title.value);
        if (typeof map.roleTag?.value === 'string') setRoleTag(map.roleTag.value);
        if (typeof map.description?.value === 'string')
          setDescription(map.description.value);
        if (typeof map.durationMin?.value === 'number')
          setDurationMin(map.durationMin.value);
        if (typeof map.offlineBudgetMin?.value === 'number')
          setOfflineBudgetMin(map.offlineBudgetMin.value);
        if (typeof map.graceSec?.value === 'number')
          setGraceSec(map.graceSec.value);
        if (Array.isArray(map.questions?.value) && map.questions.value.length > 0) {
          setQuestions(map.questions.value as DraftQuestion[]);
        }
      } catch {
        const localFields = await idbGetEntityFields('test_draft', scopedDraftId);
        if (!active) return;
        for (const f of localFields) {
          if (f.fieldKey === 'title' && typeof f.value === 'string') setTitle(f.value);
          if (f.fieldKey === 'roleTag' && typeof f.value === 'string') setRoleTag(f.value);
          if (f.fieldKey === 'description' && typeof f.value === 'string')
            setDescription(f.value);
          if (f.fieldKey === 'durationMin' && typeof f.value === 'number')
            setDurationMin(f.value);
          if (f.fieldKey === 'offlineBudgetMin' && typeof f.value === 'number')
            setOfflineBudgetMin(f.value);
          if (f.fieldKey === 'graceSec' && typeof f.value === 'number')
            setGraceSec(f.value);
          if (
            f.fieldKey === 'questions' &&
            Array.isArray(f.value) &&
            f.value.length > 0
          ) {
            setQuestions(f.value as DraftQuestion[]);
          }
        }
      }

      const snap = await resolveLatestSnapshot('test_builder', draftId);
      if (!active || !snap || restoredOnceRef.current) return;
      restoredOnceRef.current = true;
      const clampedStep = Math.min(Math.max(0, snap.step), STEPS.length - 1);
      setStep(clampedStep);
      setActiveSession({ step: clampedStep });
      requestAnimationFrame(() => {
        window.scrollTo(0, snap.uiState.scrollY || 0);
      });
    }

    void hydrate();
    return () => {
      active = false;
    };
  }, [draftId, scopedDraftId, setActiveSession]);

  // Capture snapshot on tab hide / pagehide
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingDebounces();
        saveBuilderSnapshot(step, false);
      }
    };
    const onPageHide = () => {
      void flushPendingDebounces();
      saveBuilderSnapshot(step, false);
    };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [saveBuilderSnapshot, step]);

  const goToStep = (nextStep: number) => {
    const bounded = Math.min(Math.max(0, nextStep), STEPS.length - 1);
    void flushPendingDebounces();
    setStep(bounded);
    setActiveSession({ step: bounded });
    saveBuilderSnapshot(bounded, true);
  };

  const syncField = (fieldKey: string, value: unknown, nextStep = step) => {
    enqueueFieldChange({
      entityType: 'test_draft',
      entityId: scopedDraftId,
      fieldKey,
      value,
      epoch: 1,
    });
    void captureSnapshot({
      workflow: 'test_builder',
      entityId: draftId,
      step: nextStep,
      uiState: { route: `/recruiter/builder/${draftId}`, scrollY: window.scrollY },
      transient: {
        testTitle:
          fieldKey === 'title' ? String(value) || 'Untitled draft' : title || 'Untitled draft',
        totalQuestions:
          fieldKey === 'questions' && Array.isArray(value)
            ? value.length
            : questions.length,
        unsavedCount: useEngineStore.getState().outboxItems.length,
      },
    });
  };

  const addQuestion = () => {
    const next = [
      ...questions,
      {
        type: 'MCQ' as const,
        prompt: '',
        options: ['Option A', 'Option B', 'Option C', 'Option D'],
        correctOption: 'Option A',
        marks: 2,
      },
    ];
    setQuestions(next);
    syncField('questions', next);
  };

  const updateQuestion = (idx: number, patch: Partial<DraftQuestion>) => {
    const next = questions.map((q, i) => (i === idx ? { ...q, ...patch } : q));
    setQuestions(next);
    syncField('questions', next);
  };

  const handleCreateTest = async (publish: boolean) => {
    if (!title.trim() || !roleTag.trim() || !description.trim()) {
      toast.error('Complete assessment title, role tag, and description first.');
      goToStep(0);
      return;
    }
    setSaving(true);
    try {
      await flushPendingDebounces();
      await flushOutbox();
      const now = Date.now();
      await apiFetch('/api/recruiter/tests', {
        method: 'POST',
        body: JSON.stringify({
          title,
          roleTag,
          description,
          durationSec: durationMin * 60,
          windowStart: new Date(now).toISOString(),
          windowEnd: new Date(now + windowDays * 86400 * 1000).toISOString(),
          offlineBudgetSec: offlineBudgetMin * 60,
          graceSec,
          publish,
          questions: questions.map((q) => ({
            type: q.type,
            prompt: q.prompt || 'Question prompt',
            options: q.type === 'MCQ' ? q.options : undefined,
            correctOption: q.type === 'MCQ' ? q.correctOption : undefined,
            marks: q.marks,
          })),
        }),
      });
      await deleteLocalSnapshot('test_builder', draftId);
      await clearRemoteSnapshot(draftId);
      await apiFetch(
        `/api/entities/test_draft/${encodeURIComponent(scopedDraftId)}`,
        { method: 'DELETE' }
      ).catch(() => {});
      toast.success(publish ? 'Assessment published' : 'Saved as draft');
      navigate('/recruiter/tests');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save test');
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
              <h1 className="type-h2 text-text">Test Builder</h1>
              <p className="text-[13px] text-text-2">
                Drafts and workflow steps auto-save across devices with three-way conflict protection.
              </p>
            </div>
          </div>

          {/* Stepper */}
          <div className="flex items-center gap-1.5" role="tablist">
            {STEPS.map((label, idx) => (
              <button
                key={label}
                type="button"
                role="tab"
                aria-selected={step === idx}
                onClick={() => goToStep(idx)}
                className={`px-3 py-1.5 rounded-pill text-[13px] font-medium border cursor-pointer ${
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

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Form */}
          <Card className="lg:col-span-7 p-6 space-y-6">
            {step === 0 && (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[14px] font-medium text-text">
                    Assessment title
                  </label>
                  <Input
                    placeholder="e.g., Frontend Reliability Screening"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      syncField('title', e.target.value);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[14px] font-medium text-text">
                    Role tag
                  </label>
                  <Input
                    placeholder="e.g., Frontend Engineer"
                    value={roleTag}
                    onChange={(e) => {
                      setRoleTag(e.target.value);
                      syncField('roleTag', e.target.value);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[14px] font-medium text-text">
                    Description
                  </label>
                  <Textarea
                    rows={4}
                    placeholder="Briefly describe what this assessment evaluates."
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      syncField('description', e.target.value);
                    }}
                  />
                </div>
              </div>
            )}

            {step === 1 && (
              <div className="space-y-5">
                {questions.map((q, idx) => (
                  <div
                    key={idx}
                    className="rounded-card border border-border bg-surface-2 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-text">
                        Question {idx + 1}
                      </span>
                      <div className="flex items-center gap-2">
                        <select
                          value={q.type}
                          onChange={(e) =>
                            updateQuestion(idx, {
                              type: e.target.value as 'MCQ' | 'SHORT_TEXT',
                            })
                          }
                          className="h-8 rounded-control border border-border bg-surface px-2 text-[13px] text-text"
                        >
                          <option value="MCQ">MCQ</option>
                          <option value="SHORT_TEXT">Short text</option>
                        </select>
                        {questions.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const next = questions.filter((_, i) => i !== idx);
                              setQuestions(next);
                              syncField('questions', next);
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
                      rows={2}
                      placeholder="Question prompt"
                      value={q.prompt}
                      onChange={(e) => updateQuestion(idx, { prompt: e.target.value })}
                    />

                    {q.type === 'MCQ' && (
                      <div className="space-y-2">
                        {q.options.map((opt, oIdx) => (
                          <div key={oIdx} className="flex items-center gap-2">
                            <input
                              type="radio"
                              name={`correct-${idx}`}
                              checked={q.correctOption === opt}
                              onChange={() =>
                                updateQuestion(idx, { correctOption: opt })
                              }
                              aria-label={`Mark option ${oIdx + 1} correct`}
                            />
                            <Input
                              value={opt}
                              onChange={(e) => {
                                const nextOpts = q.options.map((o, oi) =>
                                  oi === oIdx ? e.target.value : o
                                );
                                updateQuestion(idx, {
                                  options: nextOpts,
                                  correctOption:
                                    q.correctOption === opt
                                      ? e.target.value
                                      : q.correctOption,
                                });
                              }}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}

                <Button variant="secondary" onClick={addQuestion}>
                  <Plus className="h-4 w-4" />
                  <span>Add question</span>
                </Button>
              </div>
            )}

            {step === 2 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-[14px] font-medium text-text">
                    Duration (minutes)
                  </label>
                  <Input
                    type="number"
                    min={5}
                    max={240}
                    value={durationMin}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 30;
                      setDurationMin(val);
                      syncField('durationMin', val);
                    }}
                  />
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
                      const val = Number(e.target.value) || 10;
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
                      const val = Number(e.target.value) || 30;
                      setGraceSec(val);
                      syncField('graceSec', val);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[14px] font-medium text-text">
                    Open window (days)
                  </label>
                  <Input
                    type="number"
                    min={1}
                    max={60}
                    value={windowDays}
                    onChange={(e) => setWindowDays(Number(e.target.value) || 7)}
                  />
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-4">
                <h2 className="type-h3 text-text">Ready to publish?</h2>
                <p className="text-[14px] text-text-2">
                  Review the summary below. Answer keys stay strictly on the
                  server and are never sent to candidates.
                </p>
                <div className="rounded-control border border-border bg-surface-2 p-4 space-y-2 text-[14px]">
                  <div className="flex justify-between">
                    <span className="text-text-3">Title</span>
                    <span className="text-text font-medium">{title || 'Untitled'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-3">Questions</span>
                    <span className="text-text font-medium">{questions.length}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-3">Duration / Offline budget</span>
                    <span className="text-text font-medium">
                      {durationMin}m / {offlineBudgetMin}m
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-3 pt-2">
                  <Button
                    variant="secondary"
                    disabled={saving}
                    onClick={() => void handleCreateTest(false)}
                  >
                    Save as draft
                  </Button>
                  <Button
                    disabled={saving}
                    onClick={() => void handleCreateTest(true)}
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
          <Card className="lg:col-span-5 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-text-3 uppercase tracking-wider">
                Candidate preview
              </span>
              <Badge tone="neutral">{durationMin} min</Badge>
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
                  Sample question 1 of {questions.length}
                </span>
                <p className="text-[15px] font-medium text-text">
                  {questions[0].prompt || 'Question prompt preview'}
                </p>
                {questions[0].type === 'MCQ' ? (
                  <div className="space-y-2 pointer-events-none">
                    {questions[0].options.slice(0, 2).map((opt, idx) => (
                      <RadioCard
                        key={idx}
                        checked={idx === 0}
                        label={opt}
                        onSelect={() => {}}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="rounded-control border border-border bg-surface-2 p-3 text-[13px] text-text-3">
                    Short-text response box
                  </div>
                )}
              </div>
            )}
          </Card>
        </div>
      </div>
    </RecruiterShell>
  );
}
