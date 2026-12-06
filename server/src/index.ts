import dotenv from 'dotenv';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { initSocketServer } from './sync/socket.js';
import { authRouter, cleanupExpiredRefreshSessions } from './modules/auth/auth.routes.js';
import { testsRouter } from './modules/tests/tests.routes.js';
import { attemptsRouter } from './modules/attempts/attempts.routes.js';
import { opsRouter } from './modules/entities/ops.routes.js';
import { snapshotsRouter } from './modules/snapshots/snapshots.routes.js';
import { conflictsRouter } from './modules/conflicts/conflicts.routes.js';
import { mediaRouter } from './modules/media/media.routes.js';
import { expireOverdueAttempts } from './modules/attempts/attempts.routes.js';
import { getJwtSecret } from './middleware/auth.js';
import { prisma } from './db/prisma.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

const app = express();
app.set('trust proxy', 1);
const httpServer = createServer(app);

const clientOrigin = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
const configuredOrigins = new Set(
  clientOrigin
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);
if (process.env.PUBLIC_URL) {
  configuredOrigins.add(process.env.PUBLIC_URL.trim());
}
if (process.env.RENDER_EXTERNAL_URL) {
  configuredOrigins.add(process.env.RENDER_EXTERNAL_URL.trim());
}

function isAllowedOrigin(
  origin: string | undefined,
  requestHost?: string
): boolean {
  if (!origin) return true;
  if (configuredOrigins.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (
      process.env.NODE_ENV !== 'production' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    if (requestHost && parsed.host === requestHost) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

const staticWsOrigins = Array.from(configuredOrigins).flatMap((orig) => {
  try {
    const u = new URL(orig);
    return [`${u.protocol === 'https:' ? 'wss:' : 'ws:'}//${u.host}`];
  } catch {
    return [];
  }
});

app.use((req, res, next) => {
  const reqHost = (req.headers['x-forwarded-host'] || req.headers.host) as
    | string
    | undefined;
  const proto =
    req.headers['x-forwarded-proto'] === 'https' || req.secure ? 'wss:' : 'ws:';
  const connectSources = Array.from(
    new Set([
      "'self'",
      ...staticWsOrigins,
      ...(reqHost ? [`${proto}//${reqHost}`, `wss://${reqHost}`] : []),
      ...(process.env.NODE_ENV !== 'production'
        ? ['ws://localhost:4000', 'ws://localhost:5173', 'http://localhost:4000']
        : []),
    ])
  );
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: connectSources,
        workerSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'self'"],
        upgradeInsecureRequests: null,
      },
    },
  })(req, res, next);
});
app.use(
  cors((req, cb) => {
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] || req.headers.host) as
      | string
      | undefined;
    if (isAllowedOrigin(origin, host)) {
      cb(null, { origin: true, credentials: true });
    } else {
      cb(new Error(`Origin ${origin} not allowed by CORS`));
    }
  })
);
app.use(express.json({ limit: '10mb' }));

// Health & readiness endpoints (verifies live DB connectivity)
async function handleHealthCheck(_req: express.Request, res: express.Response) {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, db: 'connected', serverTime: new Date().toISOString() });
  } catch {
    res.status(503).json({
      ok: false,
      db: 'unreachable',
      serverTime: new Date().toISOString(),
    });
  }
}

app.get('/api/health', (req, res) => {
  void handleHealthCheck(req, res);
});

app.get('/api/ready', (req, res) => {
  void handleHealthCheck(req, res);
});

app.get('/api/time', (_req, res) => {
  res.json({ serverTimeMs: Date.now(), serverTime: new Date().toISOString() });
});

// API Routes
app.use('/api/auth', authRouter);
app.use('/api', testsRouter);
app.use('/api', attemptsRouter);
app.use('/api', opsRouter);
app.use('/api', snapshotsRouter);
app.use('/api', conflictsRouter);
app.use('/api', mediaRouter);

// Serve built client static files in single-service production mode
const clientDistDir = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDistDir)) {
  app.use(express.static(clientDistDir));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
      next();
      return;
    }
    res.sendFile(path.join(clientDistDir, 'index.html'));
  });
}

// Error handler
app.use(
  (
    err: Error,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    console.error('[SavePoint Server Error]', err);
    res.status(500).json({ error: 'Internal server error' });
  }
);

// Fail fast in production if JWT_SECRET is not configured properly
getJwtSecret();

initSocketServer(httpServer, isAllowedOrigin);

// Periodically expire abandoned attempts and prune old refresh sessions
const expiryInterval = setInterval(() => {
  void expireOverdueAttempts().catch((err) => {
    console.error('[SavePoint Expiry Sweeper]', err);
  });
  void cleanupExpiredRefreshSessions().catch((err) => {
    console.error('[SavePoint Session Cleaner]', err);
  });
}, 30_000);
expiryInterval.unref();

const PORT = Number(process.env.PORT || 4000);
httpServer.listen(PORT, () => {
  console.log(`SavePoint server listening on http://localhost:${PORT}`);
});
