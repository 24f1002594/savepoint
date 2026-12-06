import { Router } from 'express';
import {
  computeServerDeadline,
  createTestSchema,
  extendTestSchema,
} from '@savepoint/shared';
import { prisma } from '../../db/prisma.js';
import {
  requireAuth,
  requireRole,
  type AuthedRequest,
} from '../../middleware/auth.js';
import { getIO } from '../../sync/socket.js';
import {
  expireOverdueAttempts,
  finalizeAttemptScore,
} from '../attempts/attempts.routes.js';

export const testsRouter = Router();

// Candidate: list published tests (and any ended test where candidate has an attempt).
// Answer key (`correctOption`) is NEVER selected or returned.
testsRouter.get('/tests', requireAuth, async (req: AuthedRequest, res) => {
  const userId = req.user!.userId;
  await expireOverdueAttempts(undefined, userId);
  const tests = await prisma.test.findMany({
    where: {
      OR: [
        { status: 'PUBLISHED' },
        { attempts: { some: { candidateId: userId } } },
      ],
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      title: true,
      roleTag: true,
      description: true,
      coverTone: true,
      instructions: true,
      durationSec: true,
      extendedSec: true,
      totalMarks: true,
      passingScore: true,
      passingPercent: true,
      windowStart: true,
      windowEnd: true,
      status: true,
      offlineBudgetSec: true,
      graceSec: true,
      maxAttempts: true,
      _count: { select: { questions: true } },
      attempts: {
        where: { candidateId: userId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          attemptNumber: true,
          status: true,
          startedAt: true,
          deadlineAt: true,
          submittedAt: true,
          activeDeviceId: true,
          sessionEpoch: true,
          score: true,
          maxScore: true,
          hasFlaggedActivity: true,
        },
      },
    },
  });

  const payload = tests.map((t) => ({
    id: t.id,
    title: t.title,
    roleTag: t.roleTag,
    description: t.description,
    instructions: t.instructions,
    coverTone: t.coverTone,
    durationSec: t.durationSec + t.extendedSec,
    totalMarks: t.totalMarks,
    passingScore: t.passingScore,
    passingPercent: t.passingPercent,
    windowStart: t.windowStart,
    windowEnd: t.windowEnd,
    status: t.status,
    offlineBudgetSec: t.offlineBudgetSec,
    graceSec: t.graceSec,
    maxAttempts: t.maxAttempts,
    questionCount: t._count.questions,
    attempt: t.attempts[0] ?? null,
    attemptCount: t.attempts.length,
    attemptHistory: t.attempts,
  }));

  res.json({ tests: payload });
});

// Recruiter: list ONLY tests created by this recruiter
testsRouter.get(
  '/recruiter/tests',
  requireAuth,
  requireRole('RECRUITER'),
  async (req: AuthedRequest, res) => {
    const tests = await prisma.test.findMany({
      where: { createdById: req.user!.userId },
      orderBy: { updatedAt: 'desc' },
      include: {
        questions: {
          orderBy: { order: 'asc' },
        },
        _count: {
          select: { attempts: true, questions: true },
        },
        attempts: {
          select: {
            id: true,
            status: true,
            hasFlaggedActivity: true,
          },
        },
      },
    });

    res.json({
      tests: tests.map((t) => ({
        ...t,
        durationSec: t.durationSec + t.extendedSec,
        questionCount: t._count.questions,
        attemptCount: t._count.attempts,
        activeAttemptCount: t.attempts.filter((a) => a.status === 'IN_PROGRESS').length,
        flaggedAttemptCount: t.attempts.filter((a) => a.hasFlaggedActivity).length,
      })),
    });
  }
);

function mapQuestionCreateData(
  questions: Array<{
    type: 'MCQ' | 'SINGLE_CHOICE' | 'MULTI_CHOICE' | 'INTEGER' | 'SHORT_TEXT';
    difficulty?: 'EASY' | 'MEDIUM' | 'HARD';
    prompt: string;
    options?: string[];
    allowMultiple?: boolean;
    correctOption?: string;
    correctOptions?: string[];
    correctInteger?: number | null;
    explanation?: string;
    minWords?: number | null;
    maxWords?: number | null;
    imageId?: string | null;
    imageAlt?: string | null;
    marks: number;
  }>
) {
  return questions.map((q, idx) => {
    const isMulti = q.type === 'MULTI_CHOICE' || (q.type === 'MCQ' && Boolean(q.allowMultiple));
    const isChoice = isMulti || q.type === 'SINGLE_CHOICE' || q.type === 'MCQ';
    return {
      order: idx + 1,
      type: q.type,
      difficulty: q.difficulty ?? 'MEDIUM',
      prompt: q.prompt,
      options: isChoice ? (q.options ?? []) : undefined,
      allowMultiple: isMulti,
      correctOption:
        isChoice && !isMulti ? (q.correctOption ?? q.options?.[0] ?? '') : null,
      correctOptions: isMulti ? (q.correctOptions ?? []) : undefined,
      correctInteger: q.type === 'INTEGER' ? (q.correctInteger ?? null) : null,
      explanation: q.explanation?.trim() || null,
      minWords: q.type === 'SHORT_TEXT' ? (q.minWords ?? null) : null,
      maxWords: q.type === 'SHORT_TEXT' ? (q.maxWords ?? null) : null,
      imageId: q.imageId || null,
      imageAlt: q.imageAlt?.trim() || null,
      marks: q.marks,
    };
  });
}

// Recruiter: fetch a single owned test (for editing/previewing)
testsRouter.get(
  '/recruiter/tests/:id',
  requireAuth,
  requireRole('RECRUITER'),
  async (req: AuthedRequest, res) => {
    const testId = String(req.params.id);
    const test = await prisma.test.findUnique({
      where: { id: testId },
      include: {
        questions: {
          orderBy: { order: 'asc' },
          include: {
            image: {
              select: { id: true, width: true, height: true, originalName: true },
            },
          },
        },
        _count: { select: { attempts: true } },
      },
    });
    if (!test) {
      res.status(404).json({ error: 'Test not found' });
      return;
    }
    if (test.createdById !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    res.json({ test });
  }
);

// Recruiter: create a test (draft or immediate publish)
testsRouter.post(
  '/recruiter/tests',
  requireAuth,
  requireRole('RECRUITER'),
  async (req: AuthedRequest, res) => {
    const parsed = createTestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid test data' });
      return;
    }

    const data = parsed.data;
    const publish = Boolean(data.publish);
    const coverTone = data.coverTone || 'indigo';
    const totalMarks = data.questions.reduce((sum, q) => sum + q.marks, 0);
    const passingPercent = data.passingPercent ?? 60;
    const passingScore = Math.ceil((totalMarks * passingPercent) / 100);

    const test = await prisma.test.create({
      data: {
        title: data.title,
        roleTag: data.roleTag,
        description: data.description,
        instructions: data.instructions?.trim() || null,
        coverTone,
        durationSec: data.durationSec,
        totalMarks,
        passingPercent,
        passingScore,
        windowStart: new Date(data.windowStart),
        windowEnd: new Date(data.windowEnd),
        status: publish ? 'PUBLISHED' : 'DRAFT',
        offlineBudgetSec: data.offlineBudgetSec,
        graceSec: data.graceSec,
        maxAttempts: data.maxAttempts ?? 1,
        createdById: req.user!.userId,
        questions: {
          create: mapQuestionCreateData(data.questions),
        },
      },
      include: { questions: { orderBy: { order: 'asc' } } },
    });

    res.status(201).json({ test });
  }
);

// Recruiter: update an existing draft/published test (strict ownership)
testsRouter.put(
  '/recruiter/tests/:id',
  requireAuth,
  requireRole('RECRUITER'),
  async (req: AuthedRequest, res) => {
    const testId = String(req.params.id);
    const parsed = createTestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid test data' });
      return;
    }

    const existing = await prisma.test.findUnique({
      where: { id: testId },
      include: { _count: { select: { attempts: true } } },
    });
    if (!existing) {
      res.status(404).json({ error: 'Test not found' });
      return;
    }
    if (existing.createdById !== req.user!.userId) {
      res.status(403).json({ error: 'Not authorized to modify another recruiter’s test' });
      return;
    }
    if (existing._count.attempts > 0) {
      res.status(409).json({
        error:
          'Cannot overwrite questions on an assessment that already has candidate attempts.',
      });
      return;
    }

    const data = parsed.data;
    const coverTone = data.coverTone || existing.coverTone;
    const totalMarks = data.questions.reduce((sum, q) => sum + q.marks, 0);
    const passingPercent = data.passingPercent ?? existing.passingPercent;
    const passingScore = Math.ceil((totalMarks * passingPercent) / 100);
    const nextStatus =
      data.publish === true
        ? 'PUBLISHED'
        : data.publish === false
          ? 'DRAFT'
          : existing.status;

    const updated = await prisma.$transaction(async (tx) => {
      await tx.question.deleteMany({ where: { testId } });
      return tx.test.update({
        where: { id: testId },
        data: {
          title: data.title,
          roleTag: data.roleTag,
          description: data.description,
          instructions: data.instructions?.trim() || null,
          coverTone,
          durationSec: data.durationSec,
          totalMarks,
          passingPercent,
          passingScore,
          status: nextStatus,
          windowStart: new Date(data.windowStart),
          windowEnd: new Date(data.windowEnd),
          offlineBudgetSec: data.offlineBudgetSec,
          graceSec: data.graceSec,
          maxAttempts: data.maxAttempts ?? existing.maxAttempts,
          questions: {
            create: mapQuestionCreateData(data.questions),
          },
        },
        include: { questions: { orderBy: { order: 'asc' } } },
      });
    });

    res.json({ test: updated });
  }
);

// Recruiter: publish a draft test (strict ownership + minimum rules enforcement)
testsRouter.post(
  '/recruiter/tests/:id/publish',
  requireAuth,
  requireRole('RECRUITER'),
  async (req: AuthedRequest, res) => {
    const testId = String(req.params.id);
    const existing = await prisma.test.findUnique({
      where: { id: testId },
      include: { questions: { orderBy: { order: 'asc' } } },
    });
    if (!existing) {
      res.status(404).json({ error: 'Test not found' });
      return;
    }
    if (existing.createdById !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    if (existing.durationSec < 1800) {
      res.status(400).json({ error: 'Minimum assessment duration is 30 minutes before publishing' });
      return;
    }
    if (existing.questions.length < 15) {
      res.status(400).json({ error: 'Assessment must contain at least 15 questions before publishing' });
      return;
    }

    const totalMarks = existing.questions.reduce((s, q) => s + q.marks, 0);
    const passingScore = Math.ceil((totalMarks * existing.passingPercent) / 100);

    const test = await prisma.test.update({
      where: { id: testId },
      data: { status: 'PUBLISHED', totalMarks, passingScore },
    });
    res.json({ test });
  }
);

// Recruiter: extend test duration & window using unified server deadline formula
testsRouter.post(
  '/recruiter/tests/:id/extend',
  requireAuth,
  requireRole('RECRUITER'),
  async (req: AuthedRequest, res) => {
    const testId = String(req.params.id);
    const parsed = extendTestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid extension minutes' });
      return;
    }

    const test = await prisma.test.findUnique({ where: { id: testId } });
    if (!test) {
      res.status(404).json({ error: 'Test not found' });
      return;
    }
    if (test.createdById !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    if (test.status === 'ENDED') {
      res.status(400).json({ error: 'Cannot extend an already ended test' });
      return;
    }

    const addSec = parsed.data.addMinutes * 60;
    const addMs = addSec * 1000;
    const nowMs = Date.now();
    const newWindowEnd = new Date(Math.max(test.windowEnd.getTime(), nowMs) + addMs);
    const nextExtendedSec = test.extendedSec + addSec;

    const updatedTest = await prisma.test.update({
      where: { id: testId },
      data: {
        windowEnd: newWindowEnd,
        extendedSec: nextExtendedSec,
      },
    });

    // Recompute deadline for IN_PROGRESS attempts (and reopen recently EXPIRED ones if new deadline > now)
    const candidateAttempts = await prisma.attempt.findMany({
      where: {
        testId,
        status: { in: ['IN_PROGRESS', 'EXPIRED'] },
      },
    });

    const io = getIO();
    let updatedCount = 0;

    for (const attempt of candidateAttempts) {
      const ruleDeadlineMs = computeServerDeadline(
        attempt.startedAt.getTime(),
        test.durationSec + nextExtendedSec,
        newWindowEnd.getTime()
      );
      if (attempt.status === 'EXPIRED' && ruleDeadlineMs <= nowMs) {
        continue;
      }
      const nextDeadline = new Date(ruleDeadlineMs);
      await prisma.attempt.update({
        where: { id: attempt.id },
        data: {
          deadlineAt: nextDeadline,
          ...(attempt.status === 'EXPIRED'
            ? { status: 'IN_PROGRESS', submittedAt: null }
            : {}),
        },
      });
      await prisma.attemptEvent.create({
        data: {
          attemptId: attempt.id,
          type: 'EXTENDED',
          epoch: attempt.sessionEpoch,
          metadata: {
            addMinutes: parsed.data.addMinutes,
            previousDeadlineAt: attempt.deadlineAt.toISOString(),
            newDeadlineAt: nextDeadline.toISOString(),
            totalExtendedSec: nextExtendedSec,
          },
        },
      });
      updatedCount += 1;
      io?.to(`attempt:${attempt.id}`).to(`user:${attempt.candidateId}`).emit('test:extended', {
        testId,
        attemptId: attempt.id,
        addMinutes: parsed.data.addMinutes,
        newDeadlineAt: nextDeadline.toISOString(),
      });
    }

    res.json({
      test: updatedTest,
      extendedAttempts: updatedCount,
    });
  }
);

// Recruiter: end test immediately (strict ownership)
testsRouter.post(
  '/recruiter/tests/:id/end',
  requireAuth,
  requireRole('RECRUITER'),
  async (req: AuthedRequest, res) => {
    const testId = String(req.params.id);
    const endedAt = new Date();

    const test = await prisma.test.findUnique({ where: { id: testId } });
    if (!test) {
      res.status(404).json({ error: 'Test not found' });
      return;
    }
    if (test.createdById !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const updatedTest = await prisma.test.update({
      where: { id: testId },
      data: { status: 'ENDED', windowEnd: endedAt },
    });

    const activeAttempts = await prisma.attempt.findMany({
      where: { testId, status: 'IN_PROGRESS' },
    });

    const io = getIO();
    for (const attempt of activeAttempts) {
      const summary = await finalizeAttemptScore(
        attempt.id,
        'ENDED_BY_RECRUITER',
        endedAt
      );
      await prisma.attemptEvent.create({
        data: {
          attemptId: attempt.id,
          type: 'ENDED',
          epoch: attempt.sessionEpoch,
          metadata: {
            endedAt: endedAt.toISOString(),
            savedAnswersCount: summary.answeredCount,
            score: summary.score,
          },
        },
      });
      io?.to(`attempt:${attempt.id}`).to(`user:${attempt.candidateId}`).emit('test:ended', {
        testId,
        attemptId: attempt.id,
        endedAt: endedAt.toISOString(),
        savedAnswersCount: summary.answeredCount,
      });
    }

    res.json({
      test: updatedTest,
      endedAttempts: activeAttempts.length,
    });
  }
);
