import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { getFieldLabel, type ConflictRecordDTO } from '@savepoint/shared';
import { apiFetch } from '@/engine/api';
import { refreshConflicts } from '@/engine/outbox/outbox';
import { entityCompositeKey, idbPutEntityField } from '@/engine/store/idb';
import { AppHeader } from '@/components/AppHeader';
import { Badge, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/controls';

export function ConflictsPage() {
  const navigate = useNavigate();
  const [conflicts, setConflicts] = useState<ConflictRecordDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const list = await refreshConflicts();
    setConflicts(list);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleResolve = async (
    conflict: ConflictRecordDTO,
    choice: 'CLIENT' | 'SERVER'
  ) => {
    setResolvingId(conflict.id);
    try {
      const res = await apiFetch<{
        conflict: ConflictRecordDTO;
        newVersion: number;
      }>(`/api/conflicts/${conflict.id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ choice }),
      });
      await idbPutEntityField({
        key: entityCompositeKey(
          conflict.entityType,
          conflict.entityId,
          conflict.fieldKey
        ),
        entityType: conflict.entityType,
        entityId: conflict.entityId,
        fieldKey: conflict.fieldKey,
        value:
          choice === 'CLIENT' ? conflict.clientValue : conflict.serverValue,
        version: res.newVersion,
        updatedAt: Date.now(),
      });
      toast.success('Conflict resolved and synced');
      await load();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Unable to resolve conflict'
      );
    } finally {
      setResolvingId(null);
    }
  };

  const pendingUserResolves = conflicts.filter(
    (c) => c.policy === 'user-resolves' && c.resolution === 'PENDING'
  );
  const policyExplained = conflicts.filter(
    (c) => c.policy !== 'user-resolves' || c.resolution !== 'PENDING'
  );

  return (
    <div className="min-h-screen bg-bg">
      <AppHeader />

      <main id="main-content" className="mx-auto max-w-[1000px] px-3.5 sm:px-6 py-5 sm:py-10 space-y-5 sm:space-y-8">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 text-[13px] sm:text-[14px] text-text-2 hover:text-text cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          <span>Back</span>
        </button>

        <div className="space-y-1.5 sm:space-y-2">
          <h1 className="type-h1 text-text">Sync & Conflict Review</h1>
          <p className="text-[14px] sm:text-[15px] text-text-2 max-w-2xl">
            SavePoint uses per-field conflict policies. Profile and test draft
            edits ask you to choose; assessment answers always keep the active
            device session and log older offline edits for clarity.
          </p>
        </div>

        {loading ? (
          <Card className="p-4 sm:p-6 space-y-3 sm:space-y-4">
            <Skeleton className="h-6 w-56" />
            <Skeleton className="h-24 sm:h-28 w-full" />
          </Card>
        ) : conflicts.length === 0 ? (
          <Card className="p-8 sm:p-12 text-center space-y-3">
            <div className="mx-auto flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-pill bg-state-saved-bg text-state-saved-fg">
              <CheckCircle2 className="h-5 w-5" strokeWidth={1.75} />
            </div>
            <h2 className="type-h3 text-text">Everything is in sync</h2>
            <p className="text-[13px] sm:text-[14px] text-text-2">
              No conflicting edits require your attention.
            </p>
          </Card>
        ) : (
          <div className="space-y-6 sm:space-y-8">
            {pendingUserResolves.length > 0 && (
              <section className="space-y-3 sm:space-y-4">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-state-attention-fg" />
                  <h2 className="type-h3 text-text">
                    Needs your decision ({pendingUserResolves.length})
                  </h2>
                </div>

                {pendingUserResolves.map((c) => (
                  <Card
                    key={c.id}
                    className="p-4 sm:p-6 space-y-3.5 sm:space-y-4"
                    data-testid="merge-row"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-[15px] sm:text-[16px] font-semibold text-text">
                          {getFieldLabel(c.entityType, c.fieldKey)}
                        </h3>
                        <p className="text-[12px] sm:text-[13px] text-text-2">
                          {c.explanation || 'Edited on two devices before syncing.'}
                        </p>
                      </div>
                      <Badge tone="attention">user-resolves</Badge>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4">
                      <MergeColumn
                        title="Original"
                        value={formatVal(c.baseValue)}
                        subtle
                      />
                      <MergeColumn
                        title="This device"
                        value={formatVal(c.clientValue)}
                        actionLabel="Use this"
                        disabled={resolvingId === c.id}
                        onChoose={() => void handleResolve(c, 'CLIENT')}
                      />
                      <MergeColumn
                        title="Other device"
                        value={formatVal(c.serverValue)}
                        actionLabel="Use this"
                        disabled={resolvingId === c.id}
                        onChoose={() => void handleResolve(c, 'SERVER')}
                      />
                    </div>
                  </Card>
                ))}
              </section>
            )}

            {policyExplained.length > 0 && (
              <section className="space-y-4">
                <div className="flex items-center gap-2">
                  <Info className="h-4 w-4 text-text-2" />
                  <h2 className="type-h3 text-text">
                    Resolved automatically & audit history
                  </h2>
                </div>

                <div className="space-y-3">
                  {policyExplained.map((c) => (
                    <Card key={c.id} className="p-5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[15px] font-medium text-text">
                          {getFieldLabel(c.entityType, c.fieldKey)}
                        </span>
                        <Badge
                          tone={
                            c.resolution === 'ACTIVE_DEVICE_WINS'
                              ? 'offline'
                              : 'saved'
                          }
                        >
                          {c.policy} · {c.resolution.toLowerCase()}
                        </Badge>
                      </div>
                      <p className="text-[14px] text-text-2">
                        {c.explanation ||
                          'Resolved cleanly according to field conflict policy.'}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-[13px]">
                        <div className="rounded-control bg-surface-2 p-3 border border-border">
                          <span className="text-text-3 block mb-1">Kept value</span>
                          <span className="text-text font-medium break-words">
                            {formatVal(c.resolvedValue ?? c.serverValue)}
                          </span>
                        </div>
                        <div className="rounded-control bg-surface-2 p-3 border border-border">
                          <span className="text-text-3 block mb-1">
                            Discarded / superseded value
                          </span>
                          <span className="text-text-2 break-words">
                            {formatVal(c.clientValue)}
                          </span>
                        </div>
                      </div>
                    </Card>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

function MergeColumn({
  title,
  value,
  actionLabel,
  onChoose,
  disabled,
  subtle,
}: {
  title: string;
  value: string;
  actionLabel?: string;
  onChoose?: () => void;
  disabled?: boolean;
  subtle?: boolean;
}) {
  return (
    <div
      className={`rounded-card border p-4 flex flex-col justify-between gap-4 ${
        subtle ? 'border-border bg-surface-2' : 'border-border-strong bg-surface'
      }`}
    >
      <div className="space-y-1.5">
        <span className="text-[12px] font-medium text-text-3">{title}</span>
        <p className="text-[14px] text-text break-words">{value}</p>
      </div>
      {actionLabel && onChoose && (
        <Button
          size="sm"
          variant="secondary"
          disabled={disabled}
          onClick={onChoose}
        >
          {actionLabel}
        </Button>
      )}
    </div>
  );
}

function formatVal(v: unknown): string {
  if (v === null || v === undefined || v === '') return '— (empty)';
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
}
