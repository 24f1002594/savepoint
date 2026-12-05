import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ClockPlus, Eye, Pencil, Plus, RefreshCw, StopCircle } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch, isEffectivelyOnline } from '@/engine/api';
import {
  fetchResumeCandidate,
  getAllLocalSnapshots,
  type RemoteResumeCandidate,
} from '@/engine/snapshots/snapshots';
import { idbGetMeta, idbSetMeta } from '@/engine/store/idb';
import { useEngineStore } from '@/engine/store/useEngineStore';
import { subscribeSocketEvents } from '@/engine/sync/socketClient';
import { DiagramImage } from '@/components/DiagramImage';
import { ResumeCard } from '@/components/ResumeCard';
import { Badge, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/controls';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/overlays';
import { RecruiterShell } from './RecruiterShell';

interface RecruiterTestQuestion {
  id: string;
  order: number;
  type: string;
  difficulty?: string;
  prompt: string;
  options?: string[] | null;
  allowMultiple?: boolean;
  correctOption?: string | null;
  correctOptions?: string[] | null;
  correctInteger?: number | null;
  minWords?: number | null;
  maxWords?: number | null;
  imageId?: string | null;
  imageAlt?: string | null;
  marks: number;
}

interface RecruiterTest {
  id: string;
  title: string;
  roleTag: string;
  description: string;
  instructions?: string | null;
  durationSec: number;
  totalMarks: number;
  passingScore: number;
  passingPercent: number;
  windowEnd: string;
  status: 'DRAFT' | 'PUBLISHED' | 'ENDED';
  questionCount: number;
  attemptCount: number;
  activeAttemptCount: number;
  flaggedAttemptCount: number;
  questions?: RecruiterTestQuestion[];
}

export function RecruiterTestsPage() {
  const navigate = useNavigate();
  const deviceId = useEngineStore((s) => s.deviceId);
  const [tests, setTests] = useState<RecruiterTest[]>([]);
  const [resumeDraft, setResumeDraft] = useState<RemoteResumeCandidate | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmEndId, setConfirmEndId] = useState<string | null>(null);
  const [previewTest, setPreviewTest] = useState<RecruiterTest | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadTests = useCallback(async () => {
    setError(null);
    try {
      if (isEffectivelyOnline()) {
        const [data, remoteResume] = await Promise.all([
          apiFetch<{ tests: RecruiterTest[] }>('/api/recruiter/tests'),
          fetchResumeCandidate(),
        ]);
        setTests(data.tests);
        await idbSetMeta('cachedRecruiterTests', data.tests);
        if (remoteResume?.snapshot.workflow === 'test_builder') {
          setResumeDraft(remoteResume);
        } else {
          const locals = await getAllLocalSnapshots();
          const localBuilder = locals.find((s) => s.workflow === 'test_builder');
          setResumeDraft(
            localBuilder
              ? {
                  snapshot: localBuilder,
                  fromOtherDevice: localBuilder.deviceId !== deviceId,
                  attemptMeta: null,
                }
              : null
          );
        }
      } else {
        const cached = await idbGetMeta<RecruiterTest[]>('cachedRecruiterTests');
        setTests(cached ?? []);
        const locals = await getAllLocalSnapshots();
        const localBuilder = locals.find((s) => s.workflow === 'test_builder');
        setResumeDraft(
          localBuilder
            ? {
                snapshot: localBuilder,
                fromOtherDevice: localBuilder.deviceId !== deviceId,
                attemptMeta: null,
              }
            : null
        );
      }
    } catch (err) {
      const cached = await idbGetMeta<RecruiterTest[]>('cachedRecruiterTests');
      if (cached && cached.length > 0) {
        setTests(cached);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load tests');
      }
    } finally {
      setLoading(false);
    }
  }, [deviceId]);

  useEffect(() => {
    void loadTests();
  }, [loadTests]);

  useEffect(() => {
    return subscribeSocketEvents((event) => {
      if (event === 'snapshot:updated') {
        void loadTests();
      }
    });
  }, [loadTests]);

  const handlePublish = async (id: string) => {
    setBusyId(id);
    try {
      await apiFetch(`/api/recruiter/tests/${id}/publish`, { method: 'POST' });
      toast.success('Assessment published');
      await loadTests();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to publish');
    } finally {
      setBusyId(null);
    }
  };

  const handleExtend = async (id: string, addMinutes = 15) => {
    setBusyId(id);
    try {
      const res = await apiFetch<{ extendedAttempts: number }>(
        `/api/recruiter/tests/${id}/extend`,
        {
          method: 'POST',
          body: JSON.stringify({ addMinutes }),
        }
      );
      toast.success(
        `Extended by ${addMinutes} min (${res.extendedAttempts} active attempts updated)`
      );
      await loadTests();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to extend test');
    } finally {
      setBusyId(null);
    }
  };

  const handleEnd = async (id: string) => {
    setBusyId(id);
    try {
      const res = await apiFetch<{ endedAttempts: number }>(
        `/api/recruiter/tests/${id}/end`,
        { method: 'POST' }
      );
      toast.success(
        `Test ended (${res.endedAttempts} in-progress attempts finalized)`
      );
      setConfirmEndId(null);
      await loadTests();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to end test');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <RecruiterShell>
      <div className="space-y-4 sm:space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div>
            <h1 className="type-h2 text-text">Assessments</h1>
            <p className="text-[13px] sm:text-[14px] text-text-2">
              Build tests, extend deadlines live, or close windows cleanly.
            </p>
          </div>
          <Button
            onClick={() =>
              navigate(`/recruiter/builder/draft_${crypto.randomUUID().slice(0, 8)}`)
            }
          >
            <Plus className="h-4 w-4" strokeWidth={1.75} />
            <span>New assessment</span>
          </Button>
        </div>

        {resumeDraft && (
          <ResumeCard
            candidate={resumeDraft}
            onResume={() =>
              navigate(`/recruiter/builder/${resumeDraft.snapshot.entityId}`)
            }
          />
        )}

        {loading ? (
          <Card className="p-6 space-y-3">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </Card>
        ) : error ? (
          <Card className="p-8 text-center space-y-3">
            <p className="text-[14px] text-state-error-fg">{error}</p>
            <Button variant="secondary" onClick={() => void loadTests()}>
              <RefreshCw className="h-4 w-4" />
              <span>Retry</span>
            </Button>
          </Card>
        ) : (
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[14px]">
                <thead className="bg-surface-2 border-b border-border text-[12px] font-medium text-text-3">
                  <tr>
                    <th className="py-3 px-4">Assessment</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Duration / Marks</th>
                    <th className="py-3 px-4">Attempts</th>
                    <th className="py-3 px-4">Flags</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {tests.map((t) => (
                    <tr key={t.id} className="hover:bg-surface-2/60">
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-text">{t.title}</div>
                        <div className="text-[12px] text-text-3">
                          {t.roleTag} · {t.questionCount} questions
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <Badge
                          tone={
                            t.status === 'PUBLISHED'
                              ? 'saved'
                              : t.status === 'DRAFT'
                                ? 'neutral'
                                : 'offline'
                          }
                        >
                          {t.status}
                        </Badge>
                      </td>
                      <td className="py-3.5 px-4 tabular-nums text-text-2">
                        <div>{Math.round(t.durationSec / 60)} min</div>
                        <div className="text-[12px] text-text-3">
                          {t.totalMarks || 0} marks · Pass {t.passingPercent ?? 60}%
                        </div>
                      </td>
                      <td className="py-3.5 px-4 tabular-nums text-text-2">
                        {t.attemptCount} total ({t.activeAttemptCount} live)
                      </td>
                      <td className="py-3.5 px-4">
                        {t.flaggedAttemptCount > 0 ? (
                          <Badge tone="offline">
                            {t.flaggedAttemptCount} flagged
                          </Badge>
                        ) : (
                          <span className="text-text-3">—</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setPreviewTest(t)}
                            data-testid={`preview-test-${t.id}`}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>Preview</span>
                          </Button>
                          {t.attemptCount === 0 && t.status !== 'ENDED' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => navigate(`/recruiter/builder/test_${t.id}`)}
                              data-testid={`edit-test-${t.id}`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              <span>Edit</span>
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => navigate(`/recruiter/attempts?testId=${t.id}`)}
                          >
                            Attempts
                          </Button>
                          {t.status === 'DRAFT' && (
                            <Button
                              size="sm"
                              disabled={busyId === t.id}
                              onClick={() => void handlePublish(t.id)}
                            >
                              Publish
                            </Button>
                          )}
                          {t.status === 'PUBLISHED' && (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={busyId === t.id}
                                onClick={() => void handleExtend(t.id, 15)}
                                data-testid={`extend-test-${t.id}`}
                              >
                                <ClockPlus className="h-3.5 w-3.5" />
                                <span>+15m</span>
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                                disabled={busyId === t.id}
                                onClick={() => setConfirmEndId(t.id)}
                                data-testid={`end-test-${t.id}`}
                              >
                                <StopCircle className="h-3.5 w-3.5" />
                                <span>End</span>
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>

      <Dialog
        open={Boolean(previewTest)}
        onOpenChange={(open) => !open && setPreviewTest(null)}
      >
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogTitle>{previewTest?.title}</DialogTitle>
          <DialogDescription>
            {previewTest?.roleTag} · {Math.round((previewTest?.durationSec ?? 0) / 60)} min ·{' '}
            {previewTest?.questionCount ?? 0} questions · {previewTest?.totalMarks ?? 0} total marks
            (Pass: {previewTest?.passingPercent ?? 60}%)
          </DialogDescription>
          {previewTest?.instructions && (
            <div className="mt-3 rounded-control border border-border bg-surface-2 p-3 text-[13px] text-text-2">
              <strong className="text-text block mb-1">Candidate instructions</strong>
              {previewTest.instructions}
            </div>
          )}
          <div className="mt-4 space-y-3">
            {(previewTest?.questions ?? []).map((q) => (
              <div
                key={q.id}
                className="rounded-card border border-border bg-surface-2 p-4 space-y-2"
              >
                <div className="flex items-center justify-between text-[12px] text-text-3">
                  <span>
                    Q{q.order} · {q.type.replace('_', ' ')}
                    {q.difficulty ? ` · ${q.difficulty}` : ''}
                  </span>
                  <span className="font-medium text-text">{q.marks} marks</span>
                </div>
                <p className="text-[14px] font-medium text-text">{q.prompt}</p>
                {q.imageId && <DiagramImage imageId={q.imageId} alt={q.imageAlt} />}
                {q.options && q.options.length > 0 && (
                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[13px] text-text-2 pt-1">
                    {q.options.map((opt, idx) => (
                      <li key={idx} className="rounded border border-border bg-surface px-2.5 py-1.5">
                        {String.fromCharCode(65 + idx)}. {opt}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(confirmEndId)}
        onOpenChange={(open) => !open && setConfirmEndId(null)}
      >
        <DialogContent>
          <DialogTitle>End assessment now?</DialogTitle>
          <DialogDescription>
            All active attempts will freeze immediately. Answers saved prior to
            the cutoff are preserved and scored automatically, and candidates will
            receive an explanation on resume.
          </DialogDescription>
          <div className="mt-6 flex justify-end gap-3">
            <Button variant="secondary" onClick={() => setConfirmEndId(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={!confirmEndId || busyId === confirmEndId}
              onClick={() => confirmEndId && void handleEnd(confirmEndId)}
              data-testid="confirm-end-test-btn"
            >
              End assessment
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </RecruiterShell>
  );
}
