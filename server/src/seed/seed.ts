import dotenv from 'dotenv';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

const prisma = new PrismaClient();

const SEED_TESTS = [
  {
    id: 'test-frontend-systems',
    title: 'Frontend Systems & State Architecture',
    roleTag: 'Senior Frontend Engineer',
    description:
      'Evaluates browser storage, offline synchronization, rendering resilience, and accessible interaction patterns.',
    coverTone: 'indigo',
    durationSec: 1800,
    offlineBudgetSec: 600,
    graceSec: 30,
    questions: [
      {
        type: 'MCQ' as const,
        prompt:
          'Why is an IndexedDB outbox preferred over plain localStorage for queuing unsent edits during an offline period?',
        options: [
          'IndexedDB supports asynchronous structured storage and larger quotas without blocking the main thread',
          'localStorage is automatically cleared whenever navigator.onLine becomes false',
          'IndexedDB bypasses same-origin policy across domains',
          'localStorage cannot store JSON strings',
        ],
        correctOption:
          'IndexedDB supports asynchronous structured storage and larger quotas without blocking the main thread',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'When replaying queued operations after a network outage, what ensures a retried request does not apply the same mutation twice?',
        options: [
          'Disabling HTTP keep-alive headers',
          'Attaching a unique client-generated opId checked against a server ops log',
          'Using a shorter debounce interval on the client',
          'Relying on browser cache-control headers',
        ],
        correctOption:
          'Attaching a unique client-generated opId checked against a server ops log',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'Which browser API detects whether the same assessment attempt is already open in a second tab on the same device?',
        options: [
          'IntersectionObserver',
          'BroadcastChannel',
          'ResizeObserver',
          'PerformanceNavigationTiming',
        ],
        correctOption: 'BroadcastChannel',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'How should a live assessment countdown behave for screen-reader users without overwhelming assistive technology?',
        options: [
          'Use role="alert" on every second tick',
          'Use role="timer" for the display and announce only key milestones in a polite live region',
          'Hide the timer from assistive technologies with aria-hidden="true"',
          'Move keyboard focus to the timer every minute',
        ],
        correctOption:
          'Use role="timer" for the display and announce only key milestones in a polite live region',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'What prevents a flash of the wrong color theme before React hydrates?',
        options: [
          'Running a tiny synchronous inline script in index.html that sets data-theme before first paint',
          'Fetching the user theme preference from an external API inside useEffect',
          'Wrapping the root component in React.Suspense',
          'Adding transition-duration: 500ms to body',
        ],
        correctOption:
          'Running a tiny synchronous inline script in index.html that sets data-theme before first paint',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'Why should font-variant-numeric: tabular-nums be applied to live countdown timers?',
        options: [
          'It reduces font file download size by half',
          'It keeps digit widths uniform so the layout does not jitter as seconds tick down',
          'It automatically formats timestamps into local time zones',
          'It enables hardware acceleration on SVG icons',
        ],
        correctOption:
          'It keeps digit widths uniform so the layout does not jitter as seconds tick down',
        marks: 2,
      },
      {
        type: 'SHORT_TEXT' as const,
        prompt:
          'In 2–3 sentences, explain why per-field versioning is a better fit than a full-document CRDT for structured assessment forms.',
        marks: 4,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'Which event reliably captures unsaved UI context right as a user switches away from or closes a mobile browser tab?',
        options: [
          'mouseenter',
          'pagehide and visibilitychange',
          'dblclick',
          'animationend',
        ],
        correctOption: 'pagehide and visibilitychange',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'Why does Safari require keeping the latest session snapshot on the server in addition to IndexedDB?',
        options: [
          'Safari blocks IndexedDB writes in HTTPS contexts',
          'Safari may evict client-side script-writable storage after periods of inactivity',
          'Safari only supports synchronous WebSQL',
          'IndexedDB cannot store nested objects in Safari',
        ],
        correctOption:
          'Safari may evict client-side script-writable storage after periods of inactivity',
        marks: 2,
      },
      {
        type: 'SHORT_TEXT' as const,
        prompt:
          'Describe how you would preserve keyboard ergonomics during an exam without breaking text input typing.',
        marks: 4,
      },
    ],
  },
  {
    id: 'test-distributed-backend',
    title: 'Distributed Backend & Reliability',
    roleTag: 'Backend Systems Engineer',
    description:
      'Covers server-authoritative clocks, optimistic concurrency, idempotent APIs, and graceful state recovery.',
    coverTone: 'emerald',
    durationSec: 2100,
    offlineBudgetSec: 600,
    graceSec: 30,
    questions: [
      {
        type: 'MCQ' as const,
        prompt:
          'How should an assessment platform compute an attempt deadline when a test has both a 30-minute duration and an overall closing window?',
        options: [
          'max(started_at + duration, window_end)',
          'min(started_at + duration, window_end)',
          'Client local time plus 30 minutes',
          'started_at + duration regardless of window_end',
        ],
        correctOption: 'min(started_at + duration, window_end)',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'Why should a server measure clock offset for display while never trusting client timestamps for cutoff enforcement?',
        options: [
          'Client clocks can be skewed by timezones, drift, or manual tampering',
          'JavaScript Date.now() returns seconds on some browsers and milliseconds on others',
          'Servers cannot parse ISO-8601 strings sent from browsers',
          'Clock offset reduces PostgreSQL query latency',
        ],
        correctOption:
          'Client clocks can be skewed by timezones, drift, or manual tampering',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'What role does session_epoch play during cross-device takeover?',
        options: [
          'It compresses WebSocket payloads',
          'It monotonically versions active ownership so stale devices cannot overwrite newer sessions',
          'It encrypts JWT tokens without a secret key',
          'It resets the candidate countdown timer',
        ],
        correctOption:
          'It monotonically versions active ownership so stale devices cannot overwrite newer sessions',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'Under optimistic concurrency with baseVersion, what happens when two devices submit conflicting edits to a user-resolves field?',
        options: [
          'Both edits are silently discarded',
          'The server detects baseVersion !== currentVersion and records a pending three-way conflict for explicit resolution',
          'The alphabetically larger string automatically wins',
          'The database drops the table index',
        ],
        correctOption:
          'The server detects baseVersion !== currentVersion and records a pending three-way conflict for explicit resolution',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'How should late or over-budget offline answers be handled so evidence is never lost while keeping default scoring fair?',
        options: [
          'Delete them immediately with HTTP 500',
          'Store and flag them in the audit trail while excluding them from the default automated score',
          'Add them to the default score without telling the recruiter',
          'Convert them into draft tests',
        ],
        correctOption:
          'Store and flag them in the audit trail while excluding them from the default automated score',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'Where should MCQ answer keys live in a secure assessment architecture?',
        options: [
          'Inside the client bundle for offline grading',
          'In Redux/Zustand store hydrated at attempt start',
          'Strictly on the server database; never serialized to candidate responses',
          'Inside service worker cache metadata',
        ],
        correctOption:
          'Strictly on the server database; never serialized to candidate responses',
        marks: 2,
      },
      {
        type: 'SHORT_TEXT' as const,
        prompt:
          'Explain how a single-instance Socket.IO backend can scale horizontally across multiple Node processes without losing cross-device push updates.',
        marks: 4,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'Which database index directly accelerates looking up an idempotent operation by opId?',
        options: [
          'Index on ops_log(created_at)',
          'Unique index on ops_log(op_id)',
          'Composite index on tests(title, status)',
          'Full-text index on users(name)',
        ],
        correctOption: 'Unique index on ops_log(op_id)',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'What should happen when a recruiter ends an active assessment early?',
        options: [
          'In-progress candidates lose all unsaved and saved answers',
          'Answers saved before cutoff are preserved and scored, and candidates receive an explanation on resume',
          'Only candidates on desktop are submitted',
          'The server deletes all attempt_events',
        ],
        correctOption:
          'Answers saved before cutoff are preserved and scored, and candidates receive an explanation on resume',
        marks: 2,
      },
      {
        type: 'SHORT_TEXT' as const,
        prompt:
          'What checks should a resume revalidation endpoint perform right after the client restores a saved UI snapshot?',
        marks: 4,
      },
    ],
  },
  {
    id: 'test-product-engineering',
    title: 'Product Engineering & UX Craft',
    roleTag: 'Full-Stack Product Engineer',
    description:
      'Tests practical judgment on calm UI design, validation boundaries, and predictable state feedback.',
    coverTone: 'amber',
    durationSec: 1500,
    offlineBudgetSec: 600,
    graceSec: 30,
    questions: [
      {
        type: 'MCQ' as const,
        prompt:
          'Why should color never be the sole indicator of save status, offline state, or question completion?',
        options: [
          'CSS variables do not work in dark mode',
          'Users with color-vision deficiency and screen readers need explicit icons, shapes, and labels',
          'Color takes longer for browsers to paint than SVG paths',
          'Tailwind strips color utilities in production',
        ],
        correctOption:
          'Users with color-vision deficiency and screen readers need explicit icons, shapes, and labels',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'What is the recommended feedback pattern when a candidate goes offline mid-assessment?',
        options: [
          'Block the screen with an uncloseable modal',
          'Show a calm slim banner and updated header State Pill confirming answers remain saved locally',
          'Redirect immediately to the sign-in screen',
          'Play an audio alarm every 5 seconds',
        ],
        correctOption:
          'Show a calm slim banner and updated header State Pill confirming answers remain saved locally',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'Why should decorative animations be disabled on the active exam screen?',
        options: [
          'To keep the workspace calm and distraction-free under time pressure',
          'Because React cannot render CSS transitions inside forms',
          'To disable browser scrolling',
          'Because dark mode breaks keyframe animations',
        ],
        correctOption:
          'To keep the workspace calm and distraction-free under time pressure',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'When loading an assessment list, what loading indicator maintains layout stability best?',
        options: [
          'A full-page blocking spinner',
          'Skeleton cards matching the final equal-height grid geometry',
          'An empty white screen until all images decode',
          'Browser alert() popup',
        ],
        correctOption:
          'Skeleton cards matching the final equal-height grid geometry',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'What minimum touch target height makes full-width MCQ radio cards comfortable on mobile devices?',
        options: ['24 px', '32 px', '56 px (at least 44 px)', '120 px'],
        correctOption: '56 px (at least 44 px)',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'Why are equal-height grid cards better than a Pinterest masonry layout for assessment lists?',
        options: [
          'Masonry is for variable-aspect images; uniform text cards scan faster vertically and horizontally',
          'CSS Grid does not support responsive columns',
          'Equal-height cards cannot have rounded corners',
          'Masonry requires WebGL',
        ],
        correctOption:
          'Masonry is for variable-aspect images; uniform text cards scan faster vertically and horizontally',
        marks: 2,
      },
      {
        type: 'SHORT_TEXT' as const,
        prompt:
          'How should a three-way merge screen present conflicting candidate profile edits so a non-technical user can resolve them confidently?',
        marks: 4,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'Which optimization keeps the candidate exam bundle small when the app also contains a rich recruiter dashboard?',
        options: [
          'Putting both roles into a single eager main chunk',
          'Route-level code splitting with React.lazy for the recruiter area',
          'Inlining all recruiter tables inside index.html',
          'Using PNG screenshots instead of tables',
        ],
        correctOption:
          'Route-level code splitting with React.lazy for the recruiter area',
        marks: 2,
      },
      {
        type: 'MCQ' as const,
        prompt:
          'What four UI states should every application screen support from day one?',
        options: [
          'Hover, focus, active, visited',
          'Loading, empty, error, and success',
          'Desktop, tablet, mobile, print',
          'Draft, beta, staging, production',
        ],
        correctOption: 'Loading, empty, error, and success',
        marks: 2,
      },
      {
        type: 'SHORT_TEXT' as const,
        prompt:
          'What information should a cross-device Resume Card display so a candidate trusts that their work is intact?',
        marks: 4,
      },
    ],
  },
];

async function main() {
  console.log('Seeding SavePoint database...');

  const candidateHash = await bcrypt.hash('savepoint123', 10);
  const recruiterHash = await bcrypt.hash('savepoint123', 10);

  const recruiter = await prisma.user.upsert({
    where: { email: 'recruiter@savepoint.dev' },
    create: {
      email: 'recruiter@savepoint.dev',
      passwordHash: recruiterHash,
      name: 'Aarav Mehta',
      role: 'RECRUITER',
    },
    update: {
      name: 'Aarav Mehta',
      passwordHash: recruiterHash,
    },
  });

  const candidate = await prisma.user.upsert({
    where: { email: 'candidate@savepoint.dev' },
    create: {
      email: 'candidate@savepoint.dev',
      passwordHash: candidateHash,
      name: 'Riya Sharma',
      role: 'CANDIDATE',
      college: 'NIT Trichy',
      branch: 'Computer Science & Engineering',
    },
    update: {
      name: 'Riya Sharma',
      passwordHash: candidateHash,
      college: 'NIT Trichy',
      branch: 'Computer Science & Engineering',
    },
  });

  // Seed candidate_details versioned fields
  for (const [fieldKey, value] of [
    ['name', candidate.name],
    ['college', candidate.college ?? ''],
    ['branch', candidate.branch ?? ''],
  ]) {
    await prisma.entityField.upsert({
      where: {
        entityType_entityId_fieldKey: {
          entityType: 'candidate_details',
          entityId: candidate.id,
          fieldKey,
        },
      },
      create: {
        entityType: 'candidate_details',
        entityId: candidate.id,
        fieldKey,
        value,
        version: 1,
        updatedByDevice: 'seed',
      },
      update: {},
    });
  }

  const now = Date.now();
  const windowStart = new Date(now - 24 * 60 * 60 * 1000);
  const windowEnd = new Date(now + 30 * 24 * 60 * 60 * 1000);

  for (const testSpec of SEED_TESTS) {
    const existing = await prisma.test.findUnique({ where: { id: testSpec.id } });
    if (!existing) {
      await prisma.test.create({
        data: {
          id: testSpec.id,
          title: testSpec.title,
          roleTag: testSpec.roleTag,
          description: testSpec.description,
          coverTone: testSpec.coverTone,
          durationSec: testSpec.durationSec,
          windowStart,
          windowEnd,
          status: 'PUBLISHED',
          offlineBudgetSec: testSpec.offlineBudgetSec,
          graceSec: testSpec.graceSec,
          createdById: recruiter.id,
          questions: {
            create: testSpec.questions.map((q, idx) => ({
              id: `${testSpec.id}-q${idx + 1}`,
              order: idx + 1,
              type: q.type,
              prompt: q.prompt,
              options: q.type === 'MCQ' ? q.options : undefined,
              correctOption: q.type === 'MCQ' ? q.correctOption : null,
              marks: q.marks,
            })),
          },
        },
      });
    } else {
      await prisma.test.update({
        where: { id: testSpec.id },
        data: {
          status: 'PUBLISHED',
          windowStart,
          windowEnd,
        },
      });
    }
  }

  console.log('Seeded users:');
  console.log('  Candidate: candidate@savepoint.dev / savepoint123');
  console.log('  Recruiter: recruiter@savepoint.dev / savepoint123');
  console.log('Seeded 3 tests x 10 questions.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
