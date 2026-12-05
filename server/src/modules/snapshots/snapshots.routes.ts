import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { snapshotPutSchema } from '@savepoint/shared';
import { prisma } from '../../db/prisma.js';
import { requireAuth, type AuthedRequest } from '../../middleware/auth.js';
import { getIO } from '../../sync/socket.js';
import { expireOverdueAttempts } from '../attempts/attempts.routes.js';

export const snapshotsRouter = Router();

snapshotsRouter.put('/snapshots', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = snapshotPutSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid snapshot' });
    return;
  }

  const userId = req.user!.userId;
  const { deviceId, deviceLabel, workflow, entityId, step, uiState, transient } =
    parsed.data;

  const snapshot = await prisma.sessionSnapshot.upsert({
    where: { userId_deviceId: { userId, deviceId } },
    create: {
      userId,
      deviceId,
      deviceLabel: deviceLabel || 'Web Browser',
      workflow,
      entityId,
      step,
      uiState: uiState as Prisma.InputJsonValue,
      transient: transient as Prisma.InputJsonValue,
    },
    update: {
      deviceLabel: deviceLabel || undefined,
      workflow,
      entityId,
      step,
      uiState: uiState as Prisma.InputJsonValue,
      transient: transient as Prisma.InputJsonValue,
    },
  });

  getIO()?.to(`user:${userId}`).emit('snapshot:updated', {
    deviceId,
    workflow,
    entityId,
    step,
    updatedAt: snapshot.updatedAt.toISOString(),
  });

  res.json({ snapshot });
});

snapshotsRouter.get('/snapshots/latest', requireAuth, async (req: AuthedRequest, res) => {
  await expireOverdueAttempts();
  const userId = req.user!.userId;
  const currentDeviceId = String(req.query.deviceId || '');

  const snapshots = await prisma.sessionSnapshot.findMany({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
  });

  // Prefer newest snapshot from a DIFFERENT device; fall back to same device if none
  const otherDeviceSnapshot = snapshots.find((s) => s.deviceId !== currentDeviceId) ?? null;
  const latest = otherDeviceSnapshot ?? snapshots[0] ?? null;

  if (!latest) {
    res.json({ resumeCandidate: null, snapshots });
    return;
  }

  let attemptMeta: {
    id: string;
    status: string;
    deadlineAt: string;
    activeDeviceId: string;
    sessionEpoch: number;
    testTitle: string;
    totalQuestions: number;
  } | null = null;

  if (latest.workflow === 'attempt' && latest.entityId) {
    const attempt = await prisma.attempt.findUnique({
      where: { id: latest.entityId },
      include: {
        test: {
          select: {
            title: true,
            status: true,
            _count: { select: { questions: true } },
          },
        },
      },
    });
    if (attempt && attempt.status === 'IN_PROGRESS') {
      attemptMeta = {
        id: attempt.id,
        status: attempt.status,
        deadlineAt: attempt.deadlineAt.toISOString(),
        activeDeviceId: attempt.activeDeviceId,
        sessionEpoch: attempt.sessionEpoch,
        testTitle: attempt.test.title,
        totalQuestions: attempt.test._count.questions,
      };
    }
  }

  let resumeCandidate: {
    snapshot: typeof latest;
    fromOtherDevice: boolean;
    attemptMeta: typeof attemptMeta;
  } | null = {
    snapshot: latest,
    fromOtherDevice: latest.deviceId !== currentDeviceId,
    attemptMeta,
  };

  if (latest.workflow === 'attempt' && !attemptMeta) {
    resumeCandidate = null;
  } else if (latest.workflow === 'pre_test' && latest.entityId) {
    const test = await prisma.test.findUnique({
      where: { id: latest.entityId },
      select: {
        status: true,
        windowEnd: true,
        attempts: {
          where: { candidateId: userId },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { status: true },
        },
      },
    });
    const existingStatus = test?.attempts[0]?.status;
    if (
      !test ||
      test.status !== 'PUBLISHED' ||
      test.windowEnd.getTime() < Date.now() ||
      existingStatus === 'IN_PROGRESS'
    ) {
      await prisma.sessionSnapshot.deleteMany({
        where: { userId, workflow: 'pre_test', entityId: latest.entityId },
      });
      resumeCandidate = null;
    }
  }

  res.json({
    resumeCandidate,
    snapshots,
  });
});

snapshotsRouter.delete('/snapshots', requireAuth, async (req: AuthedRequest, res) => {
  const userId = req.user!.userId;
  const entityId = req.query.entityId ? String(req.query.entityId) : undefined;
  await prisma.sessionSnapshot.deleteMany({
    where: {
      userId,
      ...(entityId ? { entityId } : {}),
    },
  });
  res.json({ cleared: true });
});
