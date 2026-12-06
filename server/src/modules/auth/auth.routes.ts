import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { demoLoginSchema, loginSchema, registerSchema } from '@savepoint/shared';
import { prisma } from '../../db/prisma.js';
import {
  authRateLimiter,
  hashToken,
  requireAuth,
  signMediaToken,
  signRefreshToken,
  signToken,
  verifyRefreshToken,
  type AuthedRequest,
} from '../../middleware/auth.js';

export const authRouter = Router();

const REFRESH_COOKIE = 'savepoint_refresh';
const MEDIA_COOKIE = 'savepoint_media';

function setAuthCookies(
  req: Request,
  res: Response,
  refreshToken: string,
  mediaToken: string
) {
  const isHttps =
    req.secure || req.headers['x-forwarded-proto'] === 'https';
  const maxAge = 7 * 24 * 60 * 60 * 1000;
  res.cookie(REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    maxAge,
    path: '/api/auth',
  });
  res.cookie(MEDIA_COOKIE, mediaToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    maxAge,
    path: '/api/media',
  });
}

async function issueAuthSession(
  req: Request,
  res: Response,
  user: { id: string; email: string; role: 'CANDIDATE' | 'RECRUITER' }
): Promise<string> {
  const token = signToken({ userId: user.id, email: user.email, role: user.role });
  const refreshToken = signRefreshToken({
    userId: user.id,
    email: user.email,
    role: user.role,
  });
  const mediaToken = signMediaToken({
    userId: user.id,
    email: user.email,
    role: user.role,
  });
  await prisma.refreshSession.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });
  setAuthCookies(req, res, refreshToken, mediaToken);
  return token;
}

function readCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

async function upsertDevice(
  userId: string,
  deviceId: string,
  deviceLabel?: string,
  userAgent?: string
) {
  await prisma.device.upsert({
    where: { id: deviceId },
    create: {
      id: deviceId,
      userId,
      label: deviceLabel || 'Web Browser',
      userAgent: userAgent || null,
      lastSeenAt: new Date(),
    },
    update: {
      userId,
      label: deviceLabel || undefined,
      userAgent: userAgent || undefined,
      lastSeenAt: new Date(),
    },
  });
}

async function seedCandidateDetailFields(
  userId: string,
  deviceId: string,
  fields: { name: string; college?: string | null; branch?: string | null }
) {
  const entries = [
    ['name', fields.name],
    ['college', fields.college ?? ''],
    ['branch', fields.branch ?? ''],
  ] as const;

  for (const [fieldKey, value] of entries) {
    await prisma.entityField.upsert({
      where: {
        entityType_entityId_fieldKey: {
          entityType: 'candidate_details',
          entityId: userId,
          fieldKey,
        },
      },
      create: {
        entityType: 'candidate_details',
        entityId: userId,
        fieldKey,
        value,
        version: 1,
        updatedByDevice: deviceId,
      },
      update: {},
    });
  }
}

authRouter.post('/login', authRateLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
    return;
  }

  const { email, password, deviceId, deviceLabel } = parsed.data;
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  if (!user) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  await upsertDevice(user.id, deviceId, deviceLabel, req.headers['user-agent']);
  if (user.role === 'CANDIDATE') {
    await seedCandidateDetailFields(user.id, deviceId, user);
  }

  const token = await issueAuthSession(req, res, user);
  res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      college: user.college,
      branch: user.branch,
    },
  });
});

authRouter.post('/register', authRateLimiter, async (req, res) => {
  // Reject explicit privilege escalation attempts to register as RECRUITER
  if (
    req.body &&
    typeof req.body === 'object' &&
    'role' in req.body &&
    String((req.body as { role?: unknown }).role).toUpperCase() === 'RECRUITER'
  ) {
    res.status(403).json({
      error: 'Recruiter accounts cannot be created via public self-registration.',
    });
    return;
  }

  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
    return;
  }

  const { email, password, name, college, branch, deviceId, deviceLabel } =
    parsed.data;
  const existing = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
  });
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await prisma.user.create({
    data: {
      email: email.toLowerCase(),
      passwordHash,
      name,
      role: 'CANDIDATE',
      college: college ?? null,
      branch: branch ?? null,
    },
  });

  await upsertDevice(user.id, deviceId, deviceLabel, req.headers['user-agent']);
  await seedCandidateDetailFields(user.id, deviceId, user);

  const token = await issueAuthSession(req, res, user);
  res.status(201).json({
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      college: user.college,
      branch: user.branch,
    },
  });
});

authRouter.post('/demo-login', authRateLimiter, async (req, res) => {
  if (process.env.NODE_ENV === 'production' && process.env.ENABLE_DEMO_AUTH === 'false') {
    res.status(403).json({ error: 'Demo login is disabled in this environment' });
    return;
  }
  const parsed = demoLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid demo login request' });
    return;
  }

  const { role, deviceId, deviceLabel } = parsed.data;
  const demoEmail =
    role === 'CANDIDATE' ? 'candidate@savepoint.dev' : 'recruiter@savepoint.dev';

  const user = await prisma.user.findUnique({ where: { email: demoEmail } });
  if (!user) {
    res.status(404).json({ error: 'Demo account not seeded yet' });
    return;
  }

  await upsertDevice(user.id, deviceId, deviceLabel, req.headers['user-agent']);
  if (user.role === 'CANDIDATE') {
    await seedCandidateDetailFields(user.id, deviceId, user);
  }

  const token = await issueAuthSession(req, res, user);
  res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      college: user.college,
      branch: user.branch,
    },
  });
});

authRouter.get('/me', requireAuth, async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.userId },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      college: true,
      branch: true,
    },
  });
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  const detailFields = await prisma.entityField.findMany({
    where: { entityType: 'candidate_details', entityId: user.id },
  });

  res.json({ user, detailFields });
});

authRouter.post('/refresh', async (req, res) => {
  const cookieToken = readCookie(req.headers.cookie, REFRESH_COOKIE);
  if (!cookieToken) {
    res.json({ authenticated: false, token: null, user: null });
    return;
  }
  try {
    const payload = verifyRefreshToken(cookieToken);
    const tokenHash = hashToken(cookieToken);
    const session = await prisma.refreshSession.findUnique({
      where: { tokenHash },
    });
    const withinRotationGrace =
      session?.revokedReason === 'ROTATED' &&
      session.revokedAt !== null &&
      Date.now() - session.revokedAt.getTime() < 4_000;

    if (
      !session ||
      (session.revokedAt !== null && !withinRotationGrace) ||
      session.expiresAt.getTime() <= Date.now()
    ) {
      res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
      res.clearCookie(MEDIA_COOKIE, { path: '/api/media' });
      res.json({ authenticated: false, token: null, user: null });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        college: true,
        branch: true,
      },
    });
    if (!user) {
      res.json({ authenticated: false, token: null, user: null });
      return;
    }

    const freshToken = signToken({
      userId: user.id,
      email: user.email,
      role: user.role,
    });
    const freshRefreshToken = signRefreshToken({
      userId: user.id,
      email: user.email,
      role: user.role,
    });
    const freshMediaToken = signMediaToken({
      userId: user.id,
      email: user.email,
      role: user.role,
    });

    await prisma.$transaction([
      prisma.refreshSession.update({
        where: { id: session.id },
        data: { revokedAt: new Date(), revokedReason: 'ROTATED' },
      }),
      prisma.refreshSession.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(freshRefreshToken),
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
      }),
    ]);

    setAuthCookies(req, res, freshRefreshToken, freshMediaToken);
    res.json({ authenticated: true, token: freshToken, user });
  } catch {
    res.json({ authenticated: false, token: null, user: null });
  }
});

authRouter.post('/logout', async (req, res) => {
  const cookieToken = readCookie(req.headers.cookie, REFRESH_COOKIE);
  if (cookieToken) {
    try {
      await prisma.refreshSession.updateMany({
        where: { tokenHash: hashToken(cookieToken), revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'LOGOUT' },
      });
    } catch {
      // Non-fatal logout cleanup
    }
  }
  res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
  res.clearCookie(MEDIA_COOKIE, { path: '/api/media' });
  res.json({ ok: true });
});

export async function cleanupExpiredRefreshSessions(): Promise<number> {
  const revokedCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const res = await prisma.refreshSession.deleteMany({
    where: {
      OR: [
        { expiresAt: { lt: new Date() } },
        { revokedAt: { lt: revokedCutoff } },
      ],
    },
  });
  return res.count;
}
