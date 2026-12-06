import dotenv from 'dotenv';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { PrismaClient, type QuestionDifficulty, type QuestionType } from '@prisma/client';
import { optimizeAndStoreMediaAsset } from '../modules/media/media.routes.js';
import { renderSeedDiagramPng } from './diagrams.js';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

const prisma = new PrismaClient();

interface SeedQuestionSpec {
  type: QuestionType;
  difficulty: QuestionDifficulty;
  prompt: string;
  options?: string[];
  allowMultiple?: boolean;
  correctOption?: string;
  correctOptions?: string[];
  correctInteger?: number;
  explanation?: string;
  minWords?: number;
  maxWords?: number;
  diagram?: 'architecture' | 'takeover' | 'conflict';
  imageAlt?: string;
  marks: number;
}

interface SeedTestSpec {
  id: string;
  title: string;
  roleTag: string;
  description: string;
  instructions: string;
  coverTone: string;
  durationSec: number;
  passingPercent: number;
  offlineBudgetSec: number;
  graceSec: number;
  questions: SeedQuestionSpec[];
}

const SEED_TESTS: SeedTestSpec[] = [
  {
    id: 'test-frontend-systems',
    title: 'StateSync Web: Architecture, Sync & Recovery',
    roleTag: 'Full-Stack StateSync Architect',
    description:
      'Comprehensive technical assessment evaluating client-side persistence, IndexedDB outbox queuing, cross-device takeover, conflict resolution, server-authoritative timers, and resilient API/DB design.',
    instructions:
      'Read each scenario and architecture diagram carefully. Single-choice questions allow one option; multiple-choice questions may require two or more selections; integer questions expect whole numbers; text responses enforce minimum and maximum word counts. Your work saves automatically offline and resumes across devices.',
    coverTone: 'indigo',
    durationSec: 2700, // 45 minutes (>= 30 min)
    passingPercent: 65,
    offlineBudgetSec: 600,
    graceSec: 30,
    questions: [
      {
        type: 'SINGLE_CHOICE',
        difficulty: 'EASY',
        diagram: 'architecture',
        imageAlt: 'StateSync Web hybrid client-server offline-first architecture diagram',
        prompt:
          'Referring to the StateSync architecture diagram above, why is an IndexedDB outbox preferred over plain localStorage for queuing unsent edits during an offline period?',
        options: [
          'IndexedDB supports asynchronous structured storage and larger quotas without blocking the main thread',
          'localStorage is automatically cleared whenever navigator.onLine becomes false',
          'IndexedDB bypasses same-origin policy across domains',
          'localStorage cannot store JSON strings',
        ],
        correctOption:
          'IndexedDB supports asynchronous structured storage and larger quotas without blocking the main thread',
        explanation:
          'localStorage is synchronous (~5 MB) and blocks the UI thread on writes, whereas IndexedDB operates asynchronously with structured records and larger storage quotas.',
        marks: 2,
      },
      {
        type: 'SINGLE_CHOICE',
        difficulty: 'EASY',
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
        explanation:
          'Server-side deduplication on unique OpsLog.opId guarantees idempotent retries even across flaky networks.',
        marks: 2,
      },
      {
        type: 'SINGLE_CHOICE',
        difficulty: 'MEDIUM',
        prompt:
          'To let a user return after several days and restore their unfinished workflow without compromising short-lived Bearer tokens, how should authentication be structured?',
        options: [
          'Store a permanent unexpiring JWT in localStorage accessible to any script',
          'Pair a short-lived access JWT in memory with an httpOnly multi-day refresh token validated for tokenType on /api/auth/refresh',
          'Embed the user password inside SessionSnapshot.transient',
          'Disable authentication checks on /api/snapshots',
        ],
        correctOption:
          'Pair a short-lived access JWT in memory with an httpOnly multi-day refresh token validated for tokenType on /api/auth/refresh',
        explanation:
          'Keeping access tokens short-lived in memory limits XSS exposure while the httpOnly refresh cookie allows seamless restoration days later.',
        marks: 2,
      },
      {
        type: 'SINGLE_CHOICE',
        difficulty: 'MEDIUM',
        prompt:
          'Which browser lifecycle events capture unsaved UI context (scroll position, focus, cursor selection) right before a tab closes or is backgrounded on mobile?',
        options: [
          'mouseenter and mouseleave',
          'pagehide and visibilitychange',
          'dblclick and contextmenu',
          'animationend and transitionend',
        ],
        correctOption: 'pagehide and visibilitychange',
        explanation:
          'Modern browsers fire visibilitychange and pagehide reliably across desktop, mobile backgrounding, and bfcache transitions.',
        marks: 2,
      },
      {
        type: 'SINGLE_CHOICE',
        difficulty: 'MEDIUM',
        prompt:
          'Why does Safari require persisting the latest SessionSnapshot on the server in addition to IndexedDB?',
        options: [
          'Safari blocks IndexedDB writes in HTTPS contexts',
          'Safari may evict client-side script-writable storage after periods of inactivity, and server snapshots enable recovery on other devices',
          'Safari only supports synchronous WebSQL',
          'IndexedDB cannot store nested objects in Safari',
        ],
        correctOption:
          'Safari may evict client-side script-writable storage after periods of inactivity, and server snapshots enable recovery on other devices',
        explanation:
          'Server snapshots protect against both cross-device switches and browser storage eviction after inactivity.',
        marks: 2,
      },
      {
        type: 'SINGLE_CHOICE',
        difficulty: 'MEDIUM',
        prompt:
          'Where should objective answer keys (correctOption, correctOptions, correctInteger) live during an active IN_PROGRESS assessment?',
        options: [
          'In the client Zustand store for instant offline grading',
          'Inside the Workbox service worker precache manifest',
          'Strictly in the server database, omitted from all candidate-facing payloads until submission/expiry',
          'Inside SessionSnapshot.transient metadata',
        ],
        correctOption:
          'Strictly in the server database, omitted from all candidate-facing payloads until submission/expiry',
        explanation:
          'Never serializing answer keys to candidate endpoints before submission prevents trivial inspection in browser DevTools.',
        marks: 2,
      },
      {
        type: 'SHORT_TEXT',
        difficulty: 'MEDIUM',
        prompt:
          'Explain why per-field optimistic versioning is often a better fit than a full-document CRDT for structured assessments and configuration workflows.',
        minWords: 12,
        maxWords: 120,
        marks: 4,
      },
      {
        type: 'MULTI_CHOICE',
        difficulty: 'MEDIUM',
        allowMultiple: true,
        prompt:
          'Which mechanisms work together to support seamless offline-to-online transitions without data loss or duplicate-tab corruption? (Select all that apply)',
        options: [
          'IndexedDB outbox retaining unsynced field mutations with baseVersion and clientTs',
          'BroadcastChannel detecting when the same attempt is opened in a second tab on the same browser',
          'Workbox Service Worker precaching the app shell and caching question diagrams',
          'Trusting client system clocks to extend server assessment deadlines',
        ],
        correctOptions: [
          'IndexedDB outbox retaining unsynced field mutations with baseVersion and clientTs',
          'BroadcastChannel detecting when the same attempt is opened in a second tab on the same browser',
          'Workbox Service Worker precaching the app shell and caching question diagrams',
        ],
        explanation:
          'Deadlines must always remain server-authoritative; the other three mechanisms power offline resilience and same-device safety.',
        marks: 3,
      },
      {
        type: 'SHORT_TEXT',
        difficulty: 'HARD',
        prompt:
          'A candidate answers questions offline on Laptop A, then opens Tablet B. Describe the exact sequence the platform uses to safely hand off ownership and prevent split-brain overwrites.',
        minWords: 15,
        maxWords: 150,
        marks: 4,
      },
      {
        type: 'MULTI_CHOICE',
        difficulty: 'MEDIUM',
        allowMultiple: true,
        diagram: 'conflict',
        imageAlt: 'Three-way conflict policy decision matrix',
        prompt:
          'Inspect the conflict policy matrix above. Which statements accurately reflect StateSync Web’s conflict handling? (Select all that apply)',
        options: [
          'Candidate profile and recruiter test draft edits trigger PENDING three-way conflicts under user-resolves when baseVersion diverges with different values',
          'Equal concurrent values from two devices converge without bothering the user with a conflict prompt',
          'Server-authoritative fields like deadline_at and score reject client mutations in OpsLog',
          'Stale epochs overwrite active device answers whenever clientTs is higher',
        ],
        correctOptions: [
          'Candidate profile and recruiter test draft edits trigger PENDING three-way conflicts under user-resolves when baseVersion diverges with different values',
          'Equal concurrent values from two devices converge without bothering the user with a conflict prompt',
          'Server-authoritative fields like deadline_at and score reject client mutations in OpsLog',
        ],
        explanation:
          'Client wall-clock timestamps never override newer session epochs; touched fields obey active-device-wins.',
        marks: 3,
      },
      {
        type: 'MULTI_CHOICE',
        difficulty: 'MEDIUM',
        allowMultiple: true,
        prompt:
          'In the database and API layer, what techniques protect concurrent batch synchronization inside POST /api/ops/batch? (Select all that apply)',
        options: [
          'Acquiring a PostgreSQL advisory transaction lock per (entityType, entityId, fieldKey)',
          'Locking the parent Attempt row with SELECT ... FOR UPDATE inside the transaction',
          'Checking OpsLog for existing opId before mutating EntityField',
          'Disabling database transactions so parallel writes resolve randomly',
        ],
        correctOptions: [
          'Acquiring a PostgreSQL advisory transaction lock per (entityType, entityId, fieldKey)',
          'Locking the parent Attempt row with SELECT ... FOR UPDATE inside the transaction',
          'Checking OpsLog for existing opId before mutating EntityField',
        ],
        explanation:
          'Advisory + row-level locks serialize racing updates cleanly while OpsLog guarantees exactly-once effects.',
        marks: 3,
      },
      {
        type: 'MULTI_CHOICE',
        difficulty: 'HARD',
        allowMultiple: true,
        prompt:
          'Which controls are required to secure real-time Socket.IO and REST entity endpoints in an assessment system? (Select all that apply)',
        options: [
          'Verifying access JWTs during Socket.IO handshake and rejecting refresh-only tokens',
          'Validating attempt/test ownership in PostgreSQL before allowing socket.join on join:attempt or join:test',
          'Authorizing GET /api/entities/:entityType/:entityId for attempt entities against candidateId or recruiter ownership',
          'Allowing wildcard CORS credentials across every *.trycloudflare.com subdomain',
        ],
        correctOptions: [
          'Verifying access JWTs during Socket.IO handshake and rejecting refresh-only tokens',
          'Validating attempt/test ownership in PostgreSQL before allowing socket.join on join:attempt or join:test',
          'Authorizing GET /api/entities/:entityType/:entityId for attempt entities against candidateId or recruiter ownership',
        ],
        explanation:
          'Wildcard CORS with credentials opens cross-origin attacks; every REST entity lookup and WebSocket room join must enforce ownership.',
        marks: 3,
      },
      {
        type: 'INTEGER',
        difficulty: 'MEDIUM',
        prompt:
          'A 45-minute assessment has an availability window ending at 10:50. A candidate starts at 10:20 (with 30s grace period excluded from active countdown). How many whole minutes of active test time remain from start until min(startedAt + duration, windowEnd)?',
        correctInteger: 30,
        explanation:
          'min(10:20 + 45m = 11:05, 10:50) = 10:50, which leaves 30 minutes from 10:20.',
        marks: 2,
      },
      {
        type: 'INTEGER',
        difficulty: 'HARD',
        diagram: 'takeover',
        imageAlt: 'Cross-device takeover and stale epoch reconciliation trace',
        prompt:
          'Using the takeover sequence trace above: Q4 had version 0 before Laptop A went offline. After Tablet B takes over (Epoch 2) without touching Q4, Laptop A reconnects (Epoch 1) and flushes Q4="B2". After Q4 auto-merges cleanly, what is the stored version integer of Q4?',
        correctInteger: 1,
        explanation:
          'Because Q4 was untouched during Epoch 2 (updatedByEpoch is unset), the server auto-merges Q4 safely and increments its version from 0 to 1.',
        marks: 2,
      },
      {
        type: 'INTEGER',
        difficulty: 'EASY',
        prompt:
          'A test grants a 600-second offline budget. The server independently measures two disconnected intervals of 420 seconds and 150 seconds before final reconnect. How many seconds of offline budget remain?',
        correctInteger: 30,
        explanation: '600 - (420 + 150) = 30 seconds remaining.',
        marks: 2,
      },
      {
        type: 'SHORT_TEXT',
        difficulty: 'HARD',
        prompt:
          'Explain how SavePoint’s real-time Socket.IO room broadcasts and server-side offline heartbeat tracking should be adapted to scale across multiple backend instances behind a load balancer.',
        minWords: 15,
        maxWords: 160,
        marks: 4,
      },
    ],
  },
  {
    id: 'test-distributed-backend',
    title: 'Distributed Backend & Reliability Systems',
    roleTag: 'Backend Systems Engineer',
    description:
      'Covers server-authoritative clocks, optimistic concurrency, idempotent APIs, database locks, and graceful cross-device recovery.',
    instructions:
      'Answer all 15 questions within the 35-minute limit. Technical diagrams are cached for offline resilience; all timing cutoffs remain server-authoritative.',
    coverTone: 'emerald',
    durationSec: 2100, // 35 minutes
    passingPercent: 60,
    offlineBudgetSec: 600,
    graceSec: 30,
    questions: [
      {
        type: 'SINGLE_CHOICE',
        difficulty: 'EASY',
        prompt:
          'How should an assessment platform compute an attempt deadline when a test has both a duration and an overall closing window?',
        options: [
          'max(started_at + duration, window_end)',
          'min(started_at + duration, window_end)',
          'Client local time plus duration',
          'started_at + duration regardless of window_end',
        ],
        correctOption: 'min(started_at + duration, window_end)',
        marks: 2,
      },
      {
        type: 'SINGLE_CHOICE',
        difficulty: 'EASY',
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
        type: 'SINGLE_CHOICE',
        difficulty: 'MEDIUM',
        diagram: 'takeover',
        imageAlt: 'Session epoch takeover flow',
        prompt: 'What role does session_epoch play during cross-device takeover?',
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
        type: 'SINGLE_CHOICE',
        difficulty: 'MEDIUM',
        prompt:
          'Under optimistic concurrency with baseVersion, what happens when two devices submit divergent edits to a user-resolves field?',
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
        type: 'SINGLE_CHOICE',
        difficulty: 'MEDIUM',
        prompt:
          'How should late or over-budget offline answers be handled so evidence is preserved while keeping default scoring fair?',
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
        type: 'SINGLE_CHOICE',
        difficulty: 'EASY',
        prompt: 'Which database index directly accelerates looking up an idempotent operation by opId?',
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
        type: 'SHORT_TEXT',
        difficulty: 'MEDIUM',
        prompt:
          'What checks should a resume revalidation endpoint perform right after the client restores a saved UI snapshot?',
        minWords: 10,
        maxWords: 120,
        marks: 4,
      },
      {
        type: 'MULTI_CHOICE',
        difficulty: 'MEDIUM',
        allowMultiple: true,
        prompt:
          'Which signals can the server use to independently measure candidate offline time without trusting the client? (Select all that apply)',
        options: [
          'Recording serverOfflineStartedAt when the device socket disconnects',
          'Measuring gaps exceeding the heartbeat threshold between POST /heartbeat calls',
          'Taking Math.max(serverMeasuredOfflineMs, clientReportedOfflineMs) on sync',
          'Accepting negative offlineMs values from the browser',
        ],
        correctOptions: [
          'Recording serverOfflineStartedAt when the device socket disconnects',
          'Measuring gaps exceeding the heartbeat threshold between POST /heartbeat calls',
          'Taking Math.max(serverMeasuredOfflineMs, clientReportedOfflineMs) on sync',
        ],
        marks: 3,
      },
      {
        type: 'INTEGER',
        difficulty: 'MEDIUM',
        prompt:
          'If an attempt has deadline 12:00:00 and grace period 45 seconds, how many seconds past 12:00:00 is the latest moment before status flips to EXPIRED?',
        correctInteger: 45,
        marks: 2,
      },
      {
        type: 'SINGLE_CHOICE',
        difficulty: 'MEDIUM',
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
        type: 'SINGLE_CHOICE',
        difficulty: 'MEDIUM',
        prompt: 'Why should public self-registration reject role: "RECRUITER" payloads on the backend?',
        options: [
          'Frontend form hiding alone cannot stop forged API requests',
          'PostgreSQL cannot store uppercase enums',
          'JWTs only work for CANDIDATE accounts',
          'Bcrypt hashes reject recruiter emails',
        ],
        correctOption: 'Frontend form hiding alone cannot stop forged API requests',
        marks: 2,
      },
      {
        type: 'INTEGER',
        difficulty: 'EASY',
        prompt:
          'How many HTTP 200 idempotent outcomes should occur if the same opId is retried 3 times after already applying once?',
        correctInteger: 3,
        marks: 2,
      },
      {
        type: 'MULTI_CHOICE',
        difficulty: 'HARD',
        allowMultiple: true,
        prompt:
          'When finalizing an attempt score inside a transaction, which rows should be locked or read? (Select all that apply)',
        options: [
          'Row lock on the Attempt via SELECT ... FOR UPDATE',
          'All EntityField rows matching entityType="attempt" and answer. prefix',
          'Question metadata with correctOption/correctOptions/correctInteger',
          'Other candidates’ Conflict rows',
        ],
        correctOptions: [
          'Row lock on the Attempt via SELECT ... FOR UPDATE',
          'All EntityField rows matching entityType="attempt" and answer. prefix',
          'Question metadata with correctOption/correctOptions/correctInteger',
        ],
        marks: 3,
      },
      {
        type: 'SINGLE_CHOICE',
        difficulty: 'HARD',
        prompt:
          'When a recruiter overrides a flagged answer from default-excluded to INCLUDED, what must happen immediately?',
        options: [
          'Only update the UI label in React state',
          'Persist flagOverride="INCLUDED", recompute attempt score in a DB transaction, and log FLAG_OVERRIDE in AttemptEvent',
          'Delete the LATE_ANSWER_FLAGGED event from history',
          'Reset the candidate sessionEpoch to 1',
        ],
        correctOption:
          'Persist flagOverride="INCLUDED", recompute attempt score in a DB transaction, and log FLAG_OVERRIDE in AttemptEvent',
        marks: 2,
      },
      {
        type: 'SHORT_TEXT',
        difficulty: 'HARD',
        prompt:
          'Describe how an automated expiry sweeper and submission handler avoid double-scoring or racing when a deadline passes right as the candidate clicks Submit.',
        minWords: 12,
        maxWords: 140,
        marks: 4,
      },
    ],
  },
  {
    id: 'test-product-engineering',
    title: 'Product Engineering & Resilient UX Craft',
    roleTag: 'Full-Stack Product Engineer',
    description:
      'Tests practical judgment on calm assessment UI design, image optimization, accessibility, validation boundaries, and predictable sync feedback.',
    instructions:
      'Complete all 15 questions in 30 minutes. Pay close attention to accessibility, visual clarity, and offline state communication.',
    coverTone: 'amber',
    durationSec: 1800, // 30 minutes minimum
    passingPercent: 60,
    offlineBudgetSec: 600,
    graceSec: 30,
    questions: [
      {
        type: 'SINGLE_CHOICE',
        difficulty: 'EASY',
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
        type: 'SINGLE_CHOICE',
        difficulty: 'EASY',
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
        type: 'SINGLE_CHOICE',
        difficulty: 'EASY',
        prompt: 'Why should decorative animations be avoided on the active exam screen?',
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
        type: 'SINGLE_CHOICE',
        difficulty: 'EASY',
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
        type: 'SINGLE_CHOICE',
        difficulty: 'EASY',
        prompt:
          'What minimum touch target height makes full-width choice cards comfortable on mobile devices?',
        options: ['24 px', '32 px', '52 px (at least 44 px)', '120 px'],
        correctOption: '52 px (at least 44 px)',
        marks: 2,
      },
      {
        type: 'SINGLE_CHOICE',
        difficulty: 'MEDIUM',
        prompt:
          'Why are equal-height grid cards better than a masonry layout for assessment lists?',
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
        type: 'SHORT_TEXT',
        difficulty: 'MEDIUM',
        prompt:
          'How should a three-way merge screen present conflicting edits so a non-technical user can resolve them confidently?',
        minWords: 10,
        maxWords: 120,
        marks: 4,
      },
      {
        type: 'SINGLE_CHOICE',
        difficulty: 'MEDIUM',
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
        type: 'SINGLE_CHOICE',
        difficulty: 'EASY',
        prompt: 'What four UI states should every application screen support from day one?',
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
        type: 'MULTI_CHOICE',
        difficulty: 'MEDIUM',
        allowMultiple: true,
        prompt:
          'When displaying technical architecture diagrams inside an assessment, which practices maintain clarity on slow networks? (Select all that apply)',
        options: [
          'Serving responsive WebP variants via srcset (480w, 960w, 1440w)',
          'Preserving intrinsic aspect ratio with object-contain and explicit dimensions to prevent layout shift',
          'Using near-lossless compression for text-heavy diagrams and Workbox CacheFirst for offline access',
          'Upscaling blurry 150px thumbnails to full screen',
        ],
        correctOptions: [
          'Serving responsive WebP variants via srcset (480w, 960w, 1440w)',
          'Preserving intrinsic aspect ratio with object-contain and explicit dimensions to prevent layout shift',
          'Using near-lossless compression for text-heavy diagrams and Workbox CacheFirst for offline access',
        ],
        marks: 3,
      },
      {
        type: 'INTEGER',
        difficulty: 'EASY',
        prompt:
          'What is the minimum number of answer options required for Single Choice and Multiple Choice questions in SavePoint?',
        correctInteger: 4,
        marks: 2,
      },
      {
        type: 'INTEGER',
        difficulty: 'EASY',
        prompt:
          'What is the minimum required assessment duration (in minutes) before a recruiter assessment can be published?',
        correctInteger: 30,
        marks: 2,
      },
      {
        type: 'MULTI_CHOICE',
        difficulty: 'MEDIUM',
        allowMultiple: true,
        prompt:
          'Which keyboard ergonomics rules keep exam navigation fast without hijacking text entry? (Select all that apply)',
        options: [
          'Disabling global 1-4, F, and Arrow shortcuts whenever focus is inside a TEXTAREA or INPUT',
          'Applying font-variant-numeric: tabular-nums on timers and score counters',
          'Using role="timer" paired with polite milestone announcements',
          'Submitting the exam automatically whenever Escape is pressed',
        ],
        correctOptions: [
          'Disabling global 1-4, F, and Arrow shortcuts whenever focus is inside a TEXTAREA or INPUT',
          'Applying font-variant-numeric: tabular-nums on timers and score counters',
          'Using role="timer" paired with polite milestone announcements',
        ],
        marks: 3,
      },
      {
        type: 'SINGLE_CHOICE',
        difficulty: 'MEDIUM',
        prompt:
          'Why does offering both Paged View and Single-Column List View improve assessment ergonomics?',
        options: [
          'Candidates can either focus one question at a time or scan all prompts vertically while keeping answers and flags synced',
          'List view disables server validation',
          'Paged view bypasses IndexedDB',
          'List view exposes answer keys to candidates',
        ],
        correctOption:
          'Candidates can either focus one question at a time or scan all prompts vertically while keeping answers and flags synced',
        marks: 2,
      },
      {
        type: 'SHORT_TEXT',
        difficulty: 'MEDIUM',
        prompt:
          'What information should a cross-device Resume Card display so a user immediately trusts that their unfinished work is intact?',
        minWords: 10,
        maxWords: 120,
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

  // Generate & optimize seed technical diagrams into MediaAsset (responsive WebP variants)
  const diagramMap = new Map<'architecture' | 'takeover' | 'conflict', string>();
  const existingMedia = await prisma.mediaAsset.findMany({
    where: { uploadedById: recruiter.id },
    select: { id: true, originalName: true },
  });

  for (const kind of ['architecture', 'takeover', 'conflict'] as const) {
    const fileName = `seed-${kind}.png`;
    const found = existingMedia.find((m) => m.originalName === fileName);
    if (found) {
      diagramMap.set(kind, found.id);
    } else {
      const pngBuffer = await renderSeedDiagramPng(kind);
      const asset = await optimizeAndStoreMediaAsset({
        buffer: pngBuffer,
        originalName: fileName,
        uploadedById: recruiter.id,
      });
      diagramMap.set(kind, asset.id);
    }
  }

  const now = Date.now();
  const windowStart = new Date(now - 24 * 60 * 60 * 1000);
  const windowEnd = new Date(now + 30 * 24 * 60 * 60 * 1000);

  for (const testSpec of SEED_TESTS) {
    const totalMarks = testSpec.questions.reduce((s, q) => s + q.marks, 0);
    const passingScore = Math.ceil((totalMarks * testSpec.passingPercent) / 100);

    const existing = await prisma.test.findUnique({
      where: { id: testSpec.id },
      include: { _count: { select: { attempts: true, questions: true } } },
    });

    const mappedQuestions = testSpec.questions.map((q, idx) => ({
      id: `${testSpec.id}-q${idx + 1}`,
      order: idx + 1,
      type: q.type,
      difficulty: q.difficulty,
      prompt: q.prompt,
      options: q.options ?? undefined,
      allowMultiple: Boolean(q.allowMultiple || q.type === 'MULTI_CHOICE'),
      correctOption: q.correctOption ?? null,
      correctOptions: q.correctOptions ?? undefined,
      correctInteger: q.correctInteger ?? null,
      explanation: q.explanation ?? null,
      minWords: q.minWords ?? null,
      maxWords: q.maxWords ?? null,
      imageId: q.diagram ? diagramMap.get(q.diagram) ?? null : null,
      imageAlt: q.imageAlt ?? null,
      marks: q.marks,
    }));

    if (!existing) {
      await prisma.test.create({
        data: {
          id: testSpec.id,
          title: testSpec.title,
          roleTag: testSpec.roleTag,
          description: testSpec.description,
          instructions: testSpec.instructions,
          coverTone: testSpec.coverTone,
          durationSec: testSpec.durationSec,
          totalMarks,
          passingPercent: testSpec.passingPercent,
          passingScore,
          windowStart,
          windowEnd,
          status: 'PUBLISHED',
          offlineBudgetSec: testSpec.offlineBudgetSec,
          graceSec: testSpec.graceSec,
          maxAttempts: 3,
          createdById: recruiter.id,
          questions: { create: mappedQuestions },
        },
      });
    } else if (existing._count.attempts === 0 && existing._count.questions !== testSpec.questions.length) {
      await prisma.$transaction(async (tx) => {
        await tx.question.deleteMany({ where: { testId: testSpec.id } });
        await tx.test.update({
          where: { id: testSpec.id },
          data: {
            title: testSpec.title,
            roleTag: testSpec.roleTag,
            description: testSpec.description,
            instructions: testSpec.instructions,
            coverTone: testSpec.coverTone,
            durationSec: testSpec.durationSec,
            totalMarks,
            passingPercent: testSpec.passingPercent,
            passingScore,
            status: 'PUBLISHED',
            windowStart,
            windowEnd,
            maxAttempts: 3,
            questions: { create: mappedQuestions },
          },
        });
      });
    } else {
      const keepEnded =
        existing.status === 'ENDED' && process.env.SEED_RESET !== 'true';
      await prisma.test.update({
        where: { id: testSpec.id },
        data: {
          status: keepEnded ? 'ENDED' : 'PUBLISHED',
          windowStart,
          windowEnd,
          totalMarks,
          passingScore,
          maxAttempts: 3,
        },
      });
    }
  }

  console.log('Seeded users:');
  console.log('  Candidate: candidate@savepoint.dev / savepoint123');
  console.log('  Recruiter: recruiter@savepoint.dev / savepoint123');
  console.log('Seeded 3 tests (16 + 15 + 15 questions) with WebP diagrams.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
