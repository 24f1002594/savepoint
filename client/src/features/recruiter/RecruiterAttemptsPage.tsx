import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { RefreshCw, Search } from 'lucide-react';
import { apiFetch, isEffectivelyOnline } from '@/engine/api';
import { idbGetMeta, idbSetMeta } from '@/engine/store/idb';
import { formatDuration } from '@/lib/utils';
import { Badge, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/controls';
import { Input } from '@/components/ui/input';
import { RecruiterShell } from './RecruiterShell';

interface RecruiterAttemptRow {
  id: string;
  attemptNumber?: number;
  status: string;
  startedAt: string;
  submittedAt: string | null;
  sessionEpoch: number;
  score: number | null;
  maxScore: number | null;
  offlineUsedMs: number;
  hasFlaggedActivity: boolean;
  takeoverCount: number;
  lateFlagCount: number;
  candidate: { id: string; name: string; email: string };
  test: { id: string; title: string; roleTag: string };
}

export function RecruiterAttemptsPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const testIdFilter = searchParams.get('testId');

  const [attempts, setAttempts] = useState<RecruiterAttemptRow[]>([]);
  const [query, setQuery] = useState('');
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const cacheKey = `cachedRecruiterAttempts:${testIdFilter || 'all'}`;
    try {
      if (isEffectivelyOnline()) {
        const url = testIdFilter
          ? `/api/recruiter/attempts?testId=${encodeURIComponent(testIdFilter)}`
          : '/api/recruiter/attempts';
        const data = await apiFetch<{ attempts: RecruiterAttemptRow[] }>(url);
        setAttempts(data.attempts);
        await idbSetMeta(cacheKey, data.attempts);
      } else {
        const cached = await idbGetMeta<RecruiterAttemptRow[]>(cacheKey);
        setAttempts(cached ?? []);
      }
    } catch (err) {
      const cached = await idbGetMeta<RecruiterAttemptRow[]>(cacheKey);
      if (cached && cached.length > 0) {
        setAttempts(cached);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load attempts');
      }
    } finally {
      setLoading(false);
    }
  }, [testIdFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = attempts.filter((a) => {
    if (flaggedOnly && !a.hasFlaggedActivity && a.takeoverCount === 0) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      a.candidate.name.toLowerCase().includes(q) ||
      a.candidate.email.toLowerCase().includes(q) ||
      a.test.title.toLowerCase().includes(q)
    );
  });

  return (
    <RecruiterShell>
      <div className="space-y-4 sm:space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div>
            <h1 className="type-h2 text-text">Candidate Attempts</h1>
            <p className="text-[13px] sm:text-[14px] text-text-2">
              Inspect scores, offline durations, device takeovers, and flagged answers.
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            <RefreshCw className="h-4 w-4" />
            <span>Refresh</span>
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          <div className="relative flex-1 min-w-0 w-full sm:min-w-[240px] sm:max-w-sm">
            <Search className="h-4 w-4 text-text-3 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              className="pl-9"
              placeholder="Search candidate or assessment..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button
            type="button"
            onClick={() => setFlaggedOnly((f) => !f)}
            className={`h-9 sm:h-10 rounded-control border px-3 sm:px-3.5 text-[12px] sm:text-[13px] font-medium cursor-pointer ${
              flaggedOnly
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-border bg-surface text-text-2'
            }`}
          >
            With flags / takeovers only
          </button>
        </div>

        {loading ? (
          <Card className="p-6 space-y-3">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </Card>
        ) : error ? (
          <Card className="p-8 text-center space-y-3">
            <p className="text-[14px] text-state-error-fg">{error}</p>
            <Button variant="secondary" onClick={() => void load()}>
              Retry
            </Button>
          </Card>
        ) : filtered.length === 0 ? (
          <Card className="p-12 text-center text-[14px] text-text-2">
            No matching candidate attempts yet.
          </Card>
        ) : (
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[14px]">
                <thead className="bg-surface-2 border-b border-border text-[12px] font-medium text-text-3">
                  <tr>
                    <th className="py-3 px-4">Candidate</th>
                    <th className="py-3 px-4">Assessment</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Score</th>
                    <th className="py-3 px-4">Offline</th>
                    <th className="py-3 px-4">Flags & Events</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filtered.map((a) => (
                    <tr
                      key={a.id}
                      onClick={() => navigate(`/recruiter/attempts/${a.id}`)}
                      className="hover:bg-surface-2/70 cursor-pointer"
                      data-testid={`attempt-row-${a.id}`}
                    >
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-text">{a.candidate.name}</div>
                        <div className="text-[12px] text-text-3">{a.candidate.email}</div>
                      </td>
                      <td className="py-3.5 px-4 text-text-2">
                        <div>{a.test.title}</div>
                        {a.attemptNumber && (
                          <div className="text-[12px] text-text-3">
                            Attempt #{a.attemptNumber}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <Badge
                          tone={
                            a.status === 'SUBMITTED'
                              ? 'saved'
                              : a.status === 'IN_PROGRESS'
                                ? 'accent'
                                : 'offline'
                          }
                        >
                          {a.status}
                        </Badge>
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums text-text">
                        {a.score !== null ? `${a.score} / ${a.maxScore}` : '—'}
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums text-text-2">
                        {formatDuration(Math.floor(a.offlineUsedMs / 1000))}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap gap-1.5">
                          {a.takeoverCount > 0 && (
                            <Badge tone="attention">
                              {a.takeoverCount} takeover{a.takeoverCount > 1 ? 's' : ''}
                            </Badge>
                          )}
                          {(a.hasFlaggedActivity || a.lateFlagCount > 0) && (
                            <Badge tone="offline">
                              {a.lateFlagCount || 1} late/over-budget
                            </Badge>
                          )}
                          {a.takeoverCount === 0 && !a.hasFlaggedActivity && (
                            <span className="text-text-3">—</span>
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
    </RecruiterShell>
  );
}
