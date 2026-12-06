import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Bookmark, Moon, Sun } from 'lucide-react';
import type { PillSyncState } from '@/engine/store/useEngineStore';
import { getTheme, setTheme } from '@/lib/utils';
import { QuestionNavigator } from '@/components/QuestionNavigator';
import { StatePill } from '@/components/StatePill';
import { TimerDisplay } from '@/components/TimerDisplay';
import { Badge, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Checkbox, Progress, Switch } from '@/components/ui/controls';
import { Input, RadioCard, Textarea } from '@/components/ui/input';

const PILL_STATES: PillSyncState[] = [
  'saved',
  'saving',
  'syncing',
  'offline',
  'reconnecting',
  'needs_attention',
  'error',
];

export function DesignSystemPage() {
  const [theme, setLocalTheme] = useState<'light' | 'dark'>(() => getTheme());
  const [selectedOpt, setSelectedOpt] = useState('Option A');
  const [checked, setChecked] = useState(true);
  const [switched, setSwitched] = useState(true);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    setLocalTheme(next);
  };

  const sampleDeadline = new Date(Date.now() + 18 * 60 * 1000).toISOString();

  return (
    <div className="min-h-screen bg-bg">
      <header className="sticky top-0 z-30 border-b border-border bg-bg/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 sm:h-16 max-w-[1200px] items-center justify-between px-3.5 sm:px-6 gap-2">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <span className="flex h-7 w-7 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-control bg-accent text-white">
              <Bookmark className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2} />
            </span>
            <div className="min-w-0">
              <h1 className="text-[14px] sm:text-[15px] font-semibold text-text truncate">
                SavePoint Design System
              </h1>
              <p className="hidden sm:block text-[12px] text-text-3">
                Tokens, typography, State Pill & primitives
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <Link
              to="/signin"
              className="inline-flex items-center gap-1.5 text-[13px] sm:text-[14px] text-text-2 hover:text-text"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>App</span>
            </Link>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-control border border-border bg-surface text-text-2 hover:text-text cursor-pointer"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <Moon className="h-4 w-4" strokeWidth={1.75} />
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-3.5 sm:px-6 py-6 sm:py-10 space-y-8 sm:space-y-12">
        {/* 1. State System */}
        <section className="space-y-4">
          <h2 className="type-h2 text-text">Signature State Pill (All 7 States)</h2>
          <p className="text-[14px] text-text-2">
            Every state pairs color with an icon and clear text—never color alone.
          </p>
          <Card className="p-6 flex flex-wrap gap-3">
            {PILL_STATES.map((st) => (
              <StatePill key={st} demoState={st} />
            ))}
          </Card>
        </section>

        {/* 2. Tokens */}
        <section className="space-y-4">
          <h2 className="type-h2 text-text">Color & Surface Tokens</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4">
            {[
              ['--bg', 'Page Background'],
              ['--surface', 'Card Surface'],
              ['--surface-2', 'Sunken Surface'],
              ['--border', 'Hairline Border'],
              ['--accent', 'Primary Accent'],
              ['--state-saved-fg', 'Saved'],
              ['--state-offline-fg', 'Offline'],
              ['--state-attention-fg', 'Needs Review'],
              ['--state-error-fg', 'Error'],
            ].map(([varName, label]) => (
              <Card key={varName} className="p-3 space-y-2">
                <div
                  className="h-12 rounded-control border border-border"
                  style={{ backgroundColor: `var(${varName})` }}
                />
                <div className="text-[13px] font-medium text-text">{label}</div>
                <div className="font-mono text-[12px] text-text-3">{varName}</div>
              </Card>
            ))}
          </div>
        </section>

        {/* 3. Typography */}
        <section className="space-y-4">
          <h2 className="type-h2 text-text">Typography (Geist Sans & Mono)</h2>
          <Card className="p-6 space-y-5">
            <div>
              <span className="text-[12px] font-mono text-text-3">Display · 56/60 · 600</span>
              <div className="type-display text-text">Assessments that never lose your place.</div>
            </div>
            <div>
              <span className="text-[12px] font-mono text-text-3">H1 · 36/40 · 600</span>
              <div className="type-h1 text-text">Frontend Systems & State Architecture</div>
            </div>
            <div>
              <span className="text-[12px] font-mono text-text-3">H2 · 28/34 · 600</span>
              <div className="type-h2 text-text">Review and submit</div>
            </div>
            <div>
              <span className="text-[12px] font-mono text-text-3">Question · 20/30 · 500</span>
              <div className="type-question text-text">
                Why is an IndexedDB outbox preferred over plain localStorage?
              </div>
            </div>
            <div className="flex items-center gap-4">
              <span className="text-[12px] font-mono text-text-3">Timer · 20/24 mono · tabular-nums</span>
              <TimerDisplay deadlineAtIso={sampleDeadline} />
            </div>
          </Card>
        </section>

        {/* 4. Controls & Exam Primitives */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="p-6 space-y-5">
            <h3 className="type-h3 text-text">Buttons, Badges & Inputs</h3>
            <div className="flex flex-wrap gap-2.5">
              <Button variant="primary">Primary</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="ghost">Ghost</Button>
              <Button variant="destructive">Destructive</Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge tone="neutral">Neutral</Badge>
              <Badge tone="accent">Accent</Badge>
              <Badge tone="saved">Saved</Badge>
              <Badge tone="offline">Offline</Badge>
              <Badge tone="attention">Attention</Badge>
              <Badge tone="error">Error</Badge>
            </div>
            <Input placeholder="Candidate full name" defaultValue="Riya Sharma" />
            <Textarea rows={2} placeholder="Short-answer response..." />
            <div className="flex items-center gap-6">
              <label className="flex items-center gap-2 text-[14px]">
                <Checkbox
                  checked={checked}
                  onCheckedChange={(v) => setChecked(Boolean(v))}
                />
                <span>Consent verified</span>
              </label>
              <label className="flex items-center gap-2 text-[14px]">
                <Switch checked={switched} onCheckedChange={setSwitched} />
                <span>Live sync</span>
              </label>
            </div>
            <Progress value={68} />
          </Card>

          <Card className="p-6 space-y-5">
            <h3 className="type-h3 text-text">Exam RadioCards & Navigator</h3>
            <div className="space-y-2.5" role="radiogroup" aria-label="Demo options">
              {['Option A', 'Option B', 'Option C'].map((opt, idx) => (
                <RadioCard
                  key={opt}
                  checked={selectedOpt === opt}
                  label={opt}
                  shortcutKey={String(idx + 1)}
                  onSelect={() => setSelectedOpt(opt)}
                />
              ))}
            </div>
            <QuestionNavigator
              currentIndex={2}
              onSelect={() => {}}
              questions={[
                { id: '1', order: 1, answered: true, flagged: false },
                { id: '2', order: 2, answered: true, flagged: true },
                { id: '3', order: 3, answered: false, flagged: false },
                { id: '4', order: 4, answered: false, flagged: true },
                { id: '5', order: 5, answered: false, flagged: false },
              ]}
            />
          </Card>
        </section>
      </main>
    </div>
  );
}
