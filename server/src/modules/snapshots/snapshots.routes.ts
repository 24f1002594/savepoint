import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { snapshotPutSchema } from '@savepoint/shared';
import { prisma } from '../../db/prisma.js';
import { apiWriteRateLimiter, requireAuth, type AuthedRequest } from '../../middleware/auth.js';
import { getIO } from '../../sync/socket.js';
import { expireOverdueAttempts } from '../attempts/attempts.routes.js';

export const snapshotsRouter = Router();

snapshotsRouter.put('/snapshots', apiWriteRateLimiter, requireAuth, async (req: AuthedRequest, res) => {
  const parsed = snapshotPutSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid snapshot' });
    return;
  }

  const userId = req.user!.userId;
  const { deviceId, deviceLabel, workflow, entityId, step, uiState, transient } =
    parsed.data;

  const snapshot = await prisma.sessionSnapshot.upsert({
    where: {
      userId_deviceId_workflow_entityId: {
        userId,
        deviceId,
        workflow,
        entityId,
      },
    },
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
  const userId = req.user!.userId;
  await expireOverdueAttempts(undefined, userId);
  const currentDeviceId = String(req.query.deviceId || '');

  const snapshots = await prisma.sessionSnapshot.findMany({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
  });

  if (snapshots.length === 0) {
    res.json({ resumeCandidate: null, snapshots });
    return;
  }

  // Prioritize active workflows (in-progress attempts > builder drafts > pre-test confirmations),
  // preferring snapshots originated on another device within each tier.
  const workflowPriority: Record<string, number> = {
    attempt: 0,
    test_builder: 1,
    pre_test: 2,
  };
  const prioritized = [...snapshots].sort((a, b) => {
    const pDiff =
      (workflowPriority[a.workflow] ?? 9) - (workflowPriority[b.workflow] ?? 9);
    if (pDiff !== 0) return pDiff;
    const aOther = a.deviceId !== currentDeviceId ? 0 : 1;
    const bOther = b.deviceId !== currentDeviceId ? 0 : 1;
    if (aOther !== bOther) return aOther - bOther;
    return b.updatedAt.getTime() - a.updatedAt.getTime();
  });

  let resumeCandidate: {
    snapshot: (typeof snapshots)[number];
    fromOtherDevice: boolean;
    attemptMeta: {
      id: string;
      status: string;
      deadlineAt: string;
      activeDeviceId: string;
      sessionEpoch: number;
      testTitle: string;
      totalQuestions: number;
    } | null;
  } | null = null;

  for (const candidate of prioritized) {
    if (candidate.workflow === 'attempt' && candidate.entityId) {
      const attempt = await prisma.attempt.findUnique({
        where: { id: candidate.entityId },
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
      if (attempt && attempt.candidateId === userId && attempt.status === 'IN_PROGRESS') {
        resumeCandidate = {
          snapshot: candidate,
          fromOtherDevice: candidate.deviceId !== currentDeviceId,
          attemptMeta: {
            id: attempt.id,
            status: attempt.status,
            deadlineAt: attempt.deadlineAt.toISOString(),
            activeDeviceId: attempt.activeDeviceId,
            sessionEpoch: attempt.sessionEpoch,
            testTitle: attempt.test.title,
            totalQuestions: attempt.test._count.questions,
          },
        };
        break;
      }
      continue;
    }

    if (candidate.workflow === 'test_builder' && candidate.entityId) {
      resumeCandidate = {
        snapshot: candidate,
        fromOtherDevice: candidate.deviceId !== currentDeviceId,
        attemptMeta: null,
      };
      break;
    }

    if (candidate.workflow === 'pre_test' && candidate.entityId) {
      const test = await prisma.test.findUnique({
        where: { id: candidate.entityId },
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
          where: { userId, workflow: 'pre_test', entityId: candidate.entityId },
        });
        continue;
      }
      resumeCandidate = {
        snapshot: candidate,
        fromOtherDevice: candidate.deviceId !== currentDeviceId,
        attemptMeta: null,
      };
      break;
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
