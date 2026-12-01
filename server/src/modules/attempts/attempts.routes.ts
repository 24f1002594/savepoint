import { Router } from 'express';
import { Prisma } from '@prisma/client';
import {
  computeServerDeadline,
  flagOverrideSchema,
  manualGradeSchema,
} from '@savepoint/shared';
import { prisma } from '../../db/prisma.js';
import {
  requireAuth,
  requireRole,
  type AuthedRequest,
} from '../../middleware/auth.js';
import { getIO } from '../../sync/socket.js';

export const attemptsRouter = Router();

export async function finalizeAttemptScore(
  attemptId: string,
  nextStatus: 'SUBMITTED' | 'ENDED_BY_RECRUITER' | 'EXPIRED',
  submittedAt: Date,
  tx: Prisma.TransactionClient = prisma
) {
  const attempt = await tx.attempt.findUnique({
    where: { id: attemptId },
    include: {
      test: {
        include: {
          questions: { orderBy: { order: 'asc' } },
        },
      },
    },
  });
  if (!attempt) {
    throw new Error('Attempt not found');
  }

  const fields = await tx.entityField.findMany({
    where: {
      entityType: 'attempt',
      entityId: attemptId,
      fieldKey: { startsWith: 'answer.' },
    },
  });

  const fieldMap = new Map(fields.map((f) => [f.fieldKey, f]));
  let score = 0;
  let maxScore = 0;
  let answeredCount = 0;
  let flaggedCount = 0;
  let shortAnswerCount = 0;

  for (const q of attempt.test.questions) {
    const field = fieldMap.get(`answer.${q.id}`);
    const hasAnswer =
      Boolean(field) &&
      field!.value !== null &&
      field!.value !== undefined &&
      String(field!.value).trim() !== '';

    if (q.type === 'MCQ') {
      maxScore += q.marks;
    } else {
      shortAnswerCount += 1;
      if (field?.manualScore !== null && field?.manualScore !== undefined) {
        maxScore += q.marks;
      }
    }

    if (!hasAnswer) {
      continue;
    }

    answeredCount += 1;
    const isExcluded =
      field!.flagOverride === 'EXCLUDED' ||
      (field!.isFlagged && field!.flagOverride !== 'INCLUDED');

    if (field!.isFlagged) {
      flaggedCount += 1;
    }

    if (isExcluded) {
      continue;
    }

    if (q.type === 'MCQ' && String(field!.value) === String(q.correctOption)) {
      score += q.marks;
    } else if (
      q.type === 'SHORT_TEXT' &&
      field!.manualScore !== null &&
      field!.manualScore !== undefined
    ) {
      score += Math.min(q.marks, Math.max(0, field!.manualScore));
    }
  }

  const updated = await tx.attempt.update({
    where: { id: attemptId },
    data: {
      status: nextStatus,
      submittedAt: attempt.submittedAt ?? submittedAt,
      score,
      maxScore,
      hasFlaggedActivity: attempt.hasFlaggedActivity || flaggedCount > 0,
    },
  });

  return {
    attempt: updated,
    score,
    maxScore,
    answeredCount,
    flaggedCount,
    shortAnswerCount,
    totalQuestions: attempt.test.questions.length,
  };
}

/**
 * Automatically expires abandoned IN_PROGRESS attempts whose deadline + grace period has elapsed.
 */
export async function expireOverdueAttempts(targetAttemptId?: string): Promise<number> {
  const now = new Date();
  const candidates = await prisma.attempt.findMany({
    where: {
      status: 'IN_PROGRESS',
      ...(targetAttemptId ? { id: targetAttemptId } : {}),
    },
    include: {
      test: { select: { graceSec: true, windowEnd: true } },
    },
  });

  let expiredCount = 0;
  for (const att of candidates) {
    const effectiveCutoffMs =
      Math.min(att.deadlineAt.getTime(), att.test.windowEnd.getTime()) +
      att.test.graceSec * 1000;

    if (now.getTime() > effectiveCutoffMs) {
      await prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ status: string }>>`
          SELECT status FROM "Attempt" WHERE id = ${att.id} FOR UPDATE
        `;
        if (locked[0]?.status !== 'IN_PROGRESS') return;

        const summary = await finalizeAttemptScore(att.id, 'EXPIRED', now, tx);
        await tx.attemptEvent.create({
          data: {
            attemptId: att.id,
            type: 'EXPIRED',
            epoch: att.sessionEpoch,
            metadata: {
              expiredAt: now.toISOString(),
              deadlineAt: att.deadlineAt.toISOString(),
              score: summary.score,
              answeredCount: summary.answeredCount,
            },
          },
        });
        expiredCount += 1;
      });
    }
  }

  return expiredCount;
}

// Candidate: start or retrieve an attempt
attemptsRouter.post('/tests/:testId/start', requireAuth, async (req: AuthedRequest, res) => {
  await expireOverdueAttempts();
  const testId = String(req.params.testId);
  const userId = req.user!.userId;
  const deviceId = String((req.body as { deviceId?: string }).deviceId || 'unknown');

  const test = await prisma.test.findUnique({ where: { id: testId } });
  if (!test) {
    res.status(404).json({ error: 'Assessment not found' });
    return;
  }

  const existing = await prisma.attempt.findUnique({
    where: { candidateId_testId: { candidateId: userId, testId } },
  });

  if (existing) {
    res.json({ attempt: existing });
    return;
  }

  const now = new Date();
  if (test.status !== 'PUBLISHED') {
    res.status(400).json({ error: 'This assessment is not currently open' });
    return;
  }
  if (now.getTime() > test.windowEnd.getTime()) {
    res.status(400).json({ error: 'The assessment window has closed' });
    return;
  }

  const deadlineMs = computeServerDeadline(
    now.getTime(),
    test.durationSec + test.extendedSec,
    test.windowEnd.getTime()
  );

  const attempt = await prisma.attempt.create({
    data: {
      candidateId: userId,
      testId,
      status: 'IN_PROGRESS',
      startedAt: now,
      deadlineAt: new Date(deadlineMs),
      activeDeviceId: deviceId,
      sessionEpoch: 1,
      lastHeartbeatAt: now,
    },
  });

  await prisma.attemptEvent.create({
    data: {
      attemptId: attempt.id,
      type: 'STARTED',
      deviceId,
      epoch: 1,
      metadata: {
        deadlineAt: attempt.deadlineAt.toISOString(),
        durationSec: test.durationSec + test.extendedSec,
      },
    },
  });

  res.status(201).json({ attempt });
});

// Candidate: fetch attempt payload (without answer key) + versioned entity fields
attemptsRouter.get('/attempts/:id', requireAuth, async (req: AuthedRequest, res) => {
  const attemptId = String(req.params.id);
  await expireOverdueAttempts(attemptId);
  const userId = req.user!.userId;

  const attempt = await prisma.attempt.findUnique({
    where: { id: attemptId },
    include: {
      test: {
        select: {
          id: true,
          title: true,
          roleTag: true,
          description: true,
          durationSec: true,
          extendedSec: true,
          windowStart: true,
          windowEnd: true,
          status: true,
          offlineBudgetSec: true,
          graceSec: true,
          createdById: true,
          questions: {
            orderBy: { order: 'asc' },
            select: {
              id: true,
              order: true,
              type: true,
              prompt: true,
              options: true,
              marks: true,
            },
          },
        },
      },
    },
  });

  if (!attempt) {
    res.status(404).json({ error: 'Attempt not found' });
    return;
  }

  const isOwnerCandidate = attempt.candidateId === userId;
  const isOwnerRecruiter =
    req.user!.role === 'RECRUITER' && attempt.test.createdById === userId;

  if (!isOwnerCandidate && !isOwnerRecruiter) {
    res.status(403).json({ error: 'Not authorized to view this attempt' });
    return;
  }

  const fields = await prisma.entityField.findMany({
    where: { entityType: 'attempt', entityId: attemptId },
  });

  const activeDevice = await prisma.device.findUnique({
    where: { id: attempt.activeDeviceId },
    select: { id: true, label: true, lastSeenAt: true },
  });

  const { createdById: _hidden, ...publicTest } = attempt.test;
  res.json({
    attempt: {
      ...attempt,
      test: publicTest,
      activeDeviceLabel: activeDevice?.label ?? 'Another device',
    },
    fields,
  });
});

// Candidate: independent server-side heartbeat to track active vs offline intervals
attemptsRouter.post('/attempts/:id/heartbeat', requireAuth, async (req: AuthedRequest, res) => {
  const attemptId = String(req.params.id);
  await expireOverdueAttempts(attemptId);

  const userId = req.user!.userId;
  const deviceId = String((req.body as { deviceId?: string }).deviceId || '');
  const now = new Date();

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Attempt" WHERE id = ${attemptId} FOR UPDATE`;
    const attempt = await tx.attempt.findUnique({
      where: { id: attemptId },
    });
    if (!attempt || attempt.candidateId !== userId) {
      return { status: 404 as const };
    }
    if (attempt.status !== 'IN_PROGRESS' || attempt.activeDeviceId !== deviceId) {
      return {
        status: 200 as const,
        attemptStatus: attempt.status,
        deadlineAt: attempt.deadlineAt.toISOString(),
        offlineUsedMs: attempt.offlineUsedMs,
      };
    }

    let addedOfflineMs = 0;
    if (attempt.serverOfflineStartedAt) {
      addedOfflineMs = Math.max(
        0,
        now.getTime() - attempt.serverOfflineStartedAt.getTime()
      );
    } else if (attempt.lastHeartbeatAt) {
      const gapMs = now.getTime() - attempt.lastHeartbeatAt.getTime();
      if (gapMs > 25_000) {
        addedOfflineMs = gapMs;
      }
    }

    const updated = await tx.attempt.update({
      where: { id: attemptId },
      data: {
        offlineUsedMs: attempt.offlineUsedMs + addedOfflineMs,
        serverOfflineStartedAt: null,
        lastHeartbeatAt: now,
      },
    });

    return {
      status: 200 as const,
      attemptStatus: updated.status,
      deadlineAt: updated.deadlineAt.toISOString(),
      offlineUsedMs: updated.offlineUsedMs,
    };
  });

  if (result.status === 404) {
    res.status(404).json({ error: 'Attempt not found' });
    return;
  }

  res.json({ ...result, serverTimeMs: now.getTime() });
});

// Candidate: explicit cross-device takeover confirming new session_epoch (row-locked)
attemptsRouter.post('/attempts/:id/takeover', requireAuth, async (req: AuthedRequest, res) => {
  const attemptId = String(req.params.id);
  await expireOverdueAttempts(attemptId);

  const userId = req.user!.userId;
  const deviceId = String((req.body as { deviceId?: string }).deviceId || '');
  const deviceLabel = String((req.body as { deviceLabel?: string }).deviceLabel || 'This device');

  if (!deviceId) {
    res.status(400).json({ error: 'deviceId is required for takeover' });
    return;
  }

  const outcome = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Attempt" WHERE id = ${attemptId} FOR UPDATE`;
    const attempt = await tx.attempt.findUnique({ where: { id: attemptId } });
    if (!attempt || attempt.candidateId !== userId) {
      return { kind: 'not_found' as const };
    }
    if (attempt.status !== 'IN_PROGRESS') {
      return { kind: 'not_in_progress' as const, status: attempt.status };
    }
    if (attempt.activeDeviceId === deviceId) {
      return { kind: 'already_active' as const, attempt };
    }

    const previousDeviceId = attempt.activeDeviceId;
    const previousEpoch = attempt.sessionEpoch;
    const nextEpoch = previousEpoch + 1;

    const updated = await tx.attempt.update({
      where: { id: attemptId },
      data: {
        activeDeviceId: deviceId,
        sessionEpoch: nextEpoch,
        serverOfflineStartedAt: null,
        lastHeartbeatAt: new Date(),
      },
    });

    await tx.attemptEvent.create({
      data: {
        attemptId,
        type: 'TAKEOVER',
        deviceId,
        epoch: nextEpoch,
        metadata: {
          fromDeviceId: previousDeviceId,
          toDeviceId: deviceId,
          toDeviceLabel: deviceLabel,
          previousEpoch,
          newEpoch: nextEpoch,
        },
      },
    });

    return {
      kind: 'took_over' as const,
      attempt: updated,
      previousDeviceId,
      nextEpoch,
    };
  });

  if (outcome.kind === 'not_found') {
    res.status(404).json({ error: 'Attempt not found' });
    return;
  }
  if (outcome.kind === 'not_in_progress') {
    res.status(409).json({
      error: 'Attempt is no longer in progress',
      status: outcome.status,
    });
    return;
  }
  if (outcome.kind === 'already_active') {
    res.json({ attempt: outcome.attempt, tookOver: false });
    return;
  }

  const io = getIO();
  io?.to(`device:${userId}:${outcome.previousDeviceId}`)
    .to(`attempt:${attemptId}`)
    .emit('attempt:superseded', {
      attemptId,
      newActiveDeviceId: deviceId,
      newActiveDeviceLabel: deviceLabel,
      newEpoch: outcome.nextEpoch,
    });

  res.json({ attempt: outcome.attempt, tookOver: true });
});

// Candidate: revalidation after restoring local/remote snapshot
attemptsRouter.post('/attempts/:id/revalidate', requireAuth, async (req: AuthedRequest, res) => {
  const attemptId = String(req.params.id);
  await expireOverdueAttempts(attemptId);

  const userId = req.user!.userId;
  const { deviceId, knownEpoch, knownDeadlineAt } = (req.body || {}) as {
    deviceId?: string;
    knownEpoch?: number;
    knownDeadlineAt?: string;
  };

  const attempt = await prisma.attempt.findUnique({
    where: { id: attemptId },
    include: { test: true },
  });

  if (!attempt || attempt.candidateId !== userId) {
    res.json({
      result: 'test_unavailable',
      message: 'This assessment attempt is no longer available.',
    });
    return;
  }

  const savedAnswersCount = await prisma.entityField.count({
    where: {
      entityType: 'attempt',
      entityId: attemptId,
      fieldKey: { startsWith: 'answer.' },
    },
  });

  const activeDevice = await prisma.device.findUnique({
    where: { id: attempt.activeDeviceId },
    select: { label: true },
  });

  if (attempt.status === 'ENDED_BY_RECRUITER' || attempt.test.status === 'ENDED') {
    const timeLabel = (attempt.submittedAt ?? attempt.test.windowEnd).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    res.json({
      result: 'attempt_closed',
      attemptStatus: attempt.status,
      endedAt: (attempt.submittedAt ?? attempt.test.windowEnd).toISOString(),
      savedAnswersCount,
      message: `Test ended by the recruiter at ${timeLabel}. Your ${savedAnswersCount} saved answers were submitted.`,
    });
    return;
  }

  if (attempt.status === 'EXPIRED') {
    res.json({
      result: 'attempt_closed',
      attemptStatus: attempt.status,
      savedAnswersCount,
      message: `The deadline elapsed and this attempt expired automatically. Your ${savedAnswersCount} saved pre-deadline answers were scored.`,
    });
    return;
  }

  if (attempt.status === 'SUBMITTED') {
    res.json({
      result: 'attempt_closed',
      attemptStatus: attempt.status,
      savedAnswersCount,
      message: `This attempt has already been submitted. Your ${savedAnswersCount} saved answers are preserved.`,
    });
    return;
  }

  if (
    deviceId &&
    attempt.activeDeviceId !== deviceId &&
    (!knownEpoch || knownEpoch <= attempt.sessionEpoch)
  ) {
    res.json({
      result: 'superseded',
      attemptStatus: attempt.status,
      activeDeviceId: attempt.activeDeviceId,
      activeDeviceLabel: activeDevice?.label ?? 'another device',
      sessionEpoch: attempt.sessionEpoch,
      deadlineAt: attempt.deadlineAt.toISOString(),
      savedAnswersCount,
      message: `This attempt is currently active on ${activeDevice?.label ?? 'another device'}. Confirm takeover to continue here.`,
    });
    return;
  }

  if (
    knownDeadlineAt &&
    Math.abs(new Date(knownDeadlineAt).getTime() - attempt.deadlineAt.getTime()) > 2000
  ) {
    res.json({
      result: 'deadline_changed',
      attemptStatus: attempt.status,
      deadlineAt: attempt.deadlineAt.toISOString(),
      sessionEpoch: attempt.sessionEpoch,
      savedAnswersCount,
      message: 'The recruiter updated the assessment deadline. Your timer has been adjusted.',
    });
    return;
  }

  res.json({
    result: 'ok',
    attemptStatus: attempt.status,
    deadlineAt: attempt.deadlineAt.toISOString(),
    activeDeviceId: attempt.activeDeviceId,
    activeDeviceLabel: activeDevice?.label ?? 'This device',
    sessionEpoch: attempt.sessionEpoch,
    savedAnswersCount,
    message: 'Session verified and synchronized.',
  });
});

// Candidate: submit attempt with strict server-side deadline + grace enforcement
attemptsRouter.post('/attempts/:id/submit', requireAuth, async (req: AuthedRequest, res) => {
  const attemptId = String(req.params.id);
  const userId = req.user!.userId;
  const deviceId = String((req.body as { deviceId?: string }).deviceId || 'unknown');
  const now = new Date();

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Attempt" WHERE id = ${attemptId} FOR UPDATE`;
    const attempt = await tx.attempt.findUnique({
      where: { id: attemptId },
      include: { test: true },
    });
    if (!attempt || attempt.candidateId !== userId) {
      return { kind: 'not_found' as const };
    }

    if (attempt.status !== 'IN_PROGRESS') {
      const existingFields = await tx.entityField.count({
        where: {
          entityType: 'attempt',
          entityId: attemptId,
          fieldKey: { startsWith: 'answer.' },
        },
      });
      const questionCount = await tx.question.count({
        where: { testId: attempt.testId },
      });
      const shortAnswerCount = await tx.question.count({
        where: { testId: attempt.testId, type: 'SHORT_TEXT' },
      });
      return {
        kind: 'already_finalized' as const,
        summary: {
          attempt,
          score: attempt.score ?? 0,
          maxScore: attempt.maxScore ?? 0,
          answeredCount: existingFields,
          shortAnswerCount,
          totalQuestions: questionCount,
          flaggedCount: 0,
          expired: attempt.status === 'EXPIRED',
        },
      };
    }

    const effectiveCutoffMs =
      Math.min(attempt.deadlineAt.getTime(), attempt.test.windowEnd.getTime()) +
      attempt.test.graceSec * 1000;

    const isPastDeadline = now.getTime() > effectiveCutoffMs;
    const finalStatus = isPastDeadline ? 'EXPIRED' : 'SUBMITTED';
    const summary = await finalizeAttemptScore(attemptId, finalStatus, now, tx);

    await tx.attemptEvent.create({
      data: {
        attemptId,
        type: isPastDeadline ? 'EXPIRED' : 'SUBMITTED',
        deviceId,
        epoch: attempt.sessionEpoch,
        metadata: {
          score: summary.score,
          maxScore: summary.maxScore,
          answeredCount: summary.answeredCount,
          flaggedCount: summary.flaggedCount,
          pastDeadline: isPastDeadline,
        },
      },
    });

    return {
      kind: 'finalized' as const,
      summary: {
        ...summary,
        expired: isPastDeadline,
      },
    };
  });

  if (result.kind === 'not_found') {
    res.status(404).json({ error: 'Attempt not found' });
    return;
  }

  res.json(result.summary);
});

// Recruiter: list attempts strictly for tests owned by the signed-in recruiter
attemptsRouter.get(
  '/recruiter/attempts',
  requireAuth,
  requireRole('RECRUITER'),
  async (req: AuthedRequest, res) => {
    await expireOverdueAttempts();
    const testId = req.query.testId ? String(req.query.testId) : undefined;
    const attempts = await prisma.attempt.findMany({
      where: {
        test: { createdById: req.user!.userId },
        ...(testId ? { testId } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      include: {
        candidate: {
          select: { id: true, name: true, email: true, college: true, branch: true },
        },
        test: {
          select: { id: true, title: true, roleTag: true, offlineBudgetSec: true },
        },
        events: {
          select: { type: true },
        },
      },
    });

    const payload = attempts.map((a) => ({
      id: a.id,
      status: a.status,
      startedAt: a.startedAt,
      deadlineAt: a.deadlineAt,
      submittedAt: a.submittedAt,
      sessionEpoch: a.sessionEpoch,
      score: a.score,
      maxScore: a.maxScore,
      offlineUsedMs: a.offlineUsedMs,
      hasFlaggedActivity: a.hasFlaggedActivity,
      candidate: a.candidate,
      test: a.test,
      takeoverCount: a.events.filter((e) => e.type === 'TAKEOVER').length,
      lateFlagCount: a.events.filter((e) => e.type === 'LATE_ANSWER_FLAGGED').length,
    }));

    res.json({ attempts: payload });
  }
);

// Recruiter: attempt detail (strictly scoped to tests owned by this recruiter)
attemptsRouter.get(
  '/recruiter/attempts/:id',
  requireAuth,
  requireRole('RECRUITER'),
  async (req: AuthedRequest, res) => {
    const attemptId = String(req.params.id);
    await expireOverdueAttempts(attemptId);

    const attempt = await prisma.attempt.findUnique({
      where: { id: attemptId },
      include: {
        candidate: {
          select: { id: true, name: true, email: true, college: true, branch: true },
        },
        test: {
          include: {
            questions: { orderBy: { order: 'asc' } },
          },
        },
        events: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!attempt) {
      res.status(404).json({ error: 'Attempt not found' });
      return;
    }

    if (attempt.test.createdById !== req.user!.userId) {
      res.status(403).json({ error: 'Not authorized to access another recruiter’s attempt' });
      return;
    }

    const fields = await prisma.entityField.findMany({
      where: { entityType: 'attempt', entityId: attemptId },
    });

    const conflicts = await prisma.conflict.findMany({
      where: { entityType: 'attempt', entityId: attemptId },
      orderBy: { createdAt: 'desc' },
    });

    const opsCount = await prisma.opsLog.count({
      where: { entityType: 'attempt', entityId: attemptId },
    });

    res.json({
      attempt,
      fields,
      conflicts,
      opsCount,
    });
  }
);

// Recruiter: include or exclude a flagged answer and recompute score
attemptsRouter.post(
  '/recruiter/attempts/:attemptId/fields/:fieldKey/override',
  requireAuth,
  requireRole('RECRUITER'),
  async (req: AuthedRequest, res) => {
    const attemptId = String(req.params.attemptId);
    const fieldKey = String(req.params.fieldKey);
    const parsed = flagOverrideSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid override value' });
      return;
    }

    const attempt = await prisma.attempt.findUnique({
      where: { id: attemptId },
      include: { test: { select: { createdById: true } } },
    });
    if (!attempt) {
      res.status(404).json({ error: 'Attempt not found' });
      return;
    }
    if (attempt.test.createdById !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const summary = await prisma.$transaction(async (tx) => {
      await tx.entityField.update({
        where: {
          entityType_entityId_fieldKey: {
            entityType: 'attempt',
            entityId: attemptId,
            fieldKey,
          },
        },
        data: { flagOverride: parsed.data.override },
      });

      const nextStatus =
        attempt.status === 'IN_PROGRESS'
          ? 'SUBMITTED'
          : (attempt.status as 'SUBMITTED' | 'ENDED_BY_RECRUITER' | 'EXPIRED');

      const rescored =
        attempt.status === 'IN_PROGRESS'
          ? await computeLiveScoreOnly(attemptId, tx)
          : await finalizeAttemptScore(
              attemptId,
              nextStatus,
              attempt.submittedAt ?? new Date(),
              tx
            );

      await tx.attemptEvent.create({
        data: {
          attemptId,
          type: 'FLAG_OVERRIDE',
          epoch: attempt.sessionEpoch,
          metadata: {
            fieldKey,
            override: parsed.data.override,
            newScore: rescored.score,
            maxScore: rescored.maxScore,
          },
        },
      });

      return rescored;
    });

    res.json({
      override: parsed.data.override,
      score: summary.score,
      maxScore: summary.maxScore,
    });
  }
);

// Recruiter: manually grade a short-text answer and recompute attempt score
attemptsRouter.post(
  '/recruiter/attempts/:attemptId/questions/:questionId/grade',
  requireAuth,
  requireRole('RECRUITER'),
  async (req: AuthedRequest, res) => {
    const attemptId = String(req.params.attemptId);
    const questionId = String(req.params.questionId);
    const parsed = manualGradeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid grade' });
      return;
    }

    const attempt = await prisma.attempt.findUnique({
      where: { id: attemptId },
      include: {
        test: {
          include: { questions: true },
        },
      },
    });
    if (!attempt) {
      res.status(404).json({ error: 'Attempt not found' });
      return;
    }
    if (attempt.test.createdById !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const question = attempt.test.questions.find((q) => q.id === questionId);
    if (!question || question.type !== 'SHORT_TEXT') {
      res.status(404).json({ error: 'Short-text question not found in this assessment' });
      return;
    }
    if (parsed.data.score > question.marks) {
      res.status(400).json({ error: `Score cannot exceed ${question.marks} marks` });
      return;
    }

    const fieldKey = `answer.${questionId}`;
    const summary = await prisma.$transaction(async (tx) => {
      await tx.entityField.upsert({
        where: {
          entityType_entityId_fieldKey: {
            entityType: 'attempt',
            entityId: attemptId,
            fieldKey,
          },
        },
        create: {
          entityType: 'attempt',
          entityId: attemptId,
          fieldKey,
          value: '',
          version: 1,
          updatedByDevice: 'recruiter-grader',
          updatedByEpoch: attempt.sessionEpoch,
          manualScore: parsed.data.score,
          graderNote: parsed.data.note ?? null,
        },
        update: {
          manualScore: parsed.data.score,
          graderNote: parsed.data.note ?? null,
        },
      });

      const rescored =
        attempt.status === 'IN_PROGRESS'
          ? await computeLiveScoreOnly(attemptId, tx)
          : await finalizeAttemptScore(
              attemptId,
              attempt.status as 'SUBMITTED' | 'ENDED_BY_RECRUITER' | 'EXPIRED',
              attempt.submittedAt ?? new Date(),
              tx
            );

      await tx.attemptEvent.create({
        data: {
          attemptId,
          type: 'MANUAL_GRADED',
          epoch: attempt.sessionEpoch,
          metadata: {
            questionId,
            awardedMarks: parsed.data.score,
            maxMarks: question.marks,
            note: parsed.data.note ?? null,
            newScore: rescored.score,
            maxScore: rescored.maxScore,
          },
        },
      });

      return rescored;
    });

    res.json({
      questionId,
      manualScore: parsed.data.score,
      graderNote: parsed.data.note ?? null,
      score: summary.score,
      maxScore: summary.maxScore,
    });
  }
);

async function computeLiveScoreOnly(
  attemptId: string,
  tx: Prisma.TransactionClient
) {
  const attempt = await tx.attempt.findUnique({
    where: { id: attemptId },
    include: { test: { include: { questions: true } } },
  });
  if (!attempt) throw new Error('Attempt not found');
  const fields = await tx.entityField.findMany({
    where: { entityType: 'attempt', entityId: attemptId, fieldKey: { startsWith: 'answer.' } },
  });
  const fieldMap = new Map(fields.map((f) => [f.fieldKey, f]));
  let score = 0;
  let maxScore = 0;
  for (const q of attempt.test.questions) {
    const f = fieldMap.get(`answer.${q.id}`);
    if (q.type === 'MCQ') maxScore += q.marks;
    else if (f?.manualScore !== null && f?.manualScore !== undefined) maxScore += q.marks;
    if (!f) continue;
    const isExcluded =
      f.flagOverride === 'EXCLUDED' || (f.isFlagged && f.flagOverride !== 'INCLUDED');
    if (isExcluded) continue;
    if (q.type === 'MCQ' && String(f.value) === String(q.correctOption)) score += q.marks;
    if (q.type === 'SHORT_TEXT' && f.manualScore !== null && f.manualScore !== undefined) {
      score += Math.min(q.marks, Math.max(0, f.manualScore));
    }
  }
  await tx.attempt.update({ where: { id: attemptId }, data: { score, maxScore } });
  return { score, maxScore };
}
