import { Router } from 'express';
import { Prisma, type Role } from '@prisma/client';
import {
  evaluateFieldOperation,
  evaluateTimingAndBudget,
  isOpOverOfflineBudget,
  opsBatchSchema,
  type OpBatchResult,
  type SyncOp,
} from '@savepoint/shared';
import { prisma } from '../../db/prisma.js';
import { apiWriteRateLimiter, requireAuth, type AuthedRequest } from '../../middleware/auth.js';
import { getIO } from '../../sync/socket.js';
import {
  expireOverdueAttempts,
  finalizeAttemptScore,
} from '../attempts/attempts.routes.js';

export const opsRouter = Router();

const MAX_FIELD_JSON_BYTES = 32_768;
const MAX_DRAFT_JSON_BYTES = 131_072;

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function validateAttemptFieldOp(
  fieldKey: string,
  value: unknown,
  questions: Array<{
    id: string;
    type: string;
    allowMultiple: boolean;
    options: Prisma.JsonValue | null;
    maxWords: number | null;
  }>
): string | null {
  const serialized = JSON.stringify(value ?? null) ?? '';
  if (serialized.length > MAX_FIELD_JSON_BYTES) {
    return 'Operation value exceeds the 32 KB field limit.';
  }

  const isAnswer = fieldKey.startsWith('answer.');
  const isFlag = fieldKey.startsWith('flag.');
  if (!isAnswer && !isFlag) {
    return 'Unsupported attempt field key; expected answer.<questionId> or flag.<questionId>.';
  }

  const questionId = fieldKey.slice(fieldKey.indexOf('.') + 1);
  const question = questions.find((q) => q.id === questionId);
  if (!question) {
    return 'Question does not belong to this assessment.';
  }

  if (isFlag) {
    if (typeof value !== 'boolean') {
      return 'Flag value must be a boolean.';
    }
    return null;
  }

  if (value === null || value === '') {
    return null;
  }

  const allowedOptions = Array.isArray(question.options)
    ? question.options.map((opt) => String(opt))
    : [];

  if (
    question.type === 'MULTI_CHOICE' ||
    (question.type === 'MCQ' && question.allowMultiple)
  ) {
    let selected: string[];
    if (Array.isArray(value)) {
      selected = value.map((item) => String(item));
    } else if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value);
        if (!Array.isArray(parsed)) {
          return 'Multi-choice answer must be an array of options.';
        }
        selected = parsed.map((item) => String(item));
      } catch {
        return 'Multi-choice answer must be a valid option list.';
      }
    } else {
      return 'Multi-choice answer must be a string array.';
    }

    if (
      allowedOptions.length > 0 &&
      selected.some((item) => !allowedOptions.includes(item))
    ) {
      return 'Selected option is not valid for this multi-choice question.';
    }
    return null;
  }

  if (question.type === 'SINGLE_CHOICE' || question.type === 'MCQ') {
    if (typeof value !== 'string') {
      return 'Single-choice answer must be a string.';
    }
    if (allowedOptions.length > 0 && !allowedOptions.includes(value)) {
      return 'Selected option is not valid for this question.';
    }
    return null;
  }

  if (question.type === 'INTEGER') {
    if (typeof value === 'number') {
      if (!Number.isInteger(value)) {
        return 'Integer answer must be a whole number.';
      }
      return null;
    }
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed !== '' && !/^-?\d{1,15}$/.test(trimmed)) {
        return 'Integer answer must be a valid whole number.';
      }
      return null;
    }
    return 'Integer answer must be numeric.';
  }

  if (question.type === 'SHORT_TEXT') {
    if (typeof value !== 'string') {
      return 'Short-text answer must be a string.';
    }
    if (question.maxWords !== null && question.maxWords > 0) {
      const words = countWords(value);
      if (words > question.maxWords) {
        return `Answer exceeds the maximum ${question.maxWords} word limit (${words} words).`;
      }
    }
    return null;
  }

  return null;
}

opsRouter.get(
  '/entities/:entityType/:entityId',
  requireAuth,
  async (req: AuthedRequest, res) => {
    const entityType = String(req.params.entityType);
    const entityId = String(req.params.entityId);

    if (entityType === 'candidate_details') {
      if (entityId !== req.user!.userId) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    } else if (entityType === 'test_draft') {
      if (
        req.user!.role !== 'RECRUITER' ||
        !entityId.startsWith(`${req.user!.userId}:`)
      ) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    } else if (entityType === 'attempt') {
      const attempt = await prisma.attempt.findUnique({
        where: { id: entityId },
        select: {
          candidateId: true,
          test: { select: { createdById: true } },
        },
      });
      if (!attempt) {
        res.status(404).json({ error: 'Attempt not found' });
        return;
      }
      const isCandidateOwner = attempt.candidateId === req.user!.userId;
      const isRecruiterOwner =
        req.user!.role === 'RECRUITER' &&
        attempt.test.createdById === req.user!.userId;
      if (!isCandidateOwner && !isRecruiterOwner) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    } else {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const fields = await prisma.entityField.findMany({
      where: { entityType, entityId },
      orderBy: { updatedAt: 'asc' },
    });

    res.json({ fields });
  }
);

opsRouter.delete(
  '/entities/:entityType/:entityId',
  requireAuth,
  async (req: AuthedRequest, res) => {
    const entityType = String(req.params.entityType);
    const entityId = String(req.params.entityId);

    if (
      entityType !== 'test_draft' ||
      req.user!.role !== 'RECRUITER' ||
      !entityId.startsWith(`${req.user!.userId}:`)
    ) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    await prisma.entityField.deleteMany({
      where: { entityType, entityId },
    });

    res.json({ cleared: true });
  }
);

interface OpBroadcast {
  entityType: 'attempt' | 'candidate_details' | 'test_draft';
  entityId: string;
  fieldKey: string;
  value: unknown;
  version: number;
  updatedByDevice: string;
  flagged: boolean;
}

interface BatchProcessContext {
  userId: string;
  userRole: Role;
  batchClientOfflineByKey: Map<string, number>;
  chargedOfflineForBatchKey: Set<string>;
  preBatchOfflineByAttempt: Map<string, number>;
  runningClientOfflineByKey: Map<string, number>;
  serverMeasuredByKey: Map<string, number>;
  batchAfterChargeByKey: Map<string, number>;
  offlineBatchLoggedForAttempt: Set<string>;
  expiredAttemptsToFinalize: Set<string>;
}

const TRANSIENT_PRISMA_CODES = new Set([
  'P1001',
  'P1002',
  'P1008',
  'P1017',
  'P2024',
  'P2034',
]);
const TRANSIENT_PG_CODES = new Set(['40001', '40P01', '53300', '55P03', '57P01']);
const DETERMINISTIC_DATA_PG_CODES = new Set(['22P05', '22021', '22001', '22P02']);
const DETERMINISTIC_PRISMA_CODES = new Set(['P2000']);

function getErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const rec = err as { code?: unknown; meta?: { code?: unknown } };
  if (typeof rec.code === 'string') return rec.code;
  if (typeof rec.meta?.code === 'string') return rec.meta.code;
  return '';
}

function isTransientDatabaseError(err: unknown): boolean {
  const code = getErrorCode(err);
  if (TRANSIENT_PRISMA_CODES.has(code) || TRANSIENT_PG_CODES.has(code)) return true;
  if (code.startsWith('08')) return true;
  const msg = err instanceof Error ? err.message : '';
  return /(ECONNRESET|ECONNREFUSED|ETIMEDOUT|timeout|connection|deadlock|could not serialize)/i.test(
    msg
  );
}

function isDeterministicDataError(err: unknown): boolean {
  if (isTransientDatabaseError(err)) return false;
  const code = getErrorCode(err);
  if (DETERMINISTIC_DATA_PG_CODES.has(code) || DETERMINISTIC_PRISMA_CODES.has(code)) {
    return true;
  }
  const msg = err instanceof Error ? err.message : '';
  return /(invalid byte sequence|unsupported Unicode escape|22P05|22021|value too long)/i.test(
    msg
  );
}

async function processOpInTransaction(
  tx: Prisma.TransactionClient,
  op: SyncOp & { value: unknown },
  ctx: BatchProcessContext
): Promise<{ result: OpBatchResult; broadcast?: OpBroadcast }> {
  const { userId, userRole } = ctx;
  const attemptBatchKey = `${op.entityId}:${op.deviceId}`;

  // 1. Idempotency check via ops_log
  const existingOp = await tx.opsLog.findUnique({
    where: { opId: op.opId },
  });
  if (existingOp) {
    return {
      result: {
        opId: op.opId,
        entityType: op.entityType,
        entityId: op.entityId,
        fieldKey: op.fieldKey,
        status: 'DUPLICATE' as const,
        appliedVersion: existingOp.appliedVersion,
        flagged: existingOp.flagged,
        reason: existingOp.reason ?? undefined,
      },
    };
  }

  const existingField = await tx.entityField.findUnique({
    where: {
      entityType_entityId_fieldKey: {
        entityType: op.entityType,
        entityId: op.entityId,
        fieldKey: op.fieldKey,
      },
    },
  });

  const currentVersion = existingField?.version ?? 0;
  const currentValue = existingField?.value ?? null;
  let currentActiveEpoch = op.epoch;
  let currentActiveDeviceId = op.deviceId;
  let isFlagged = false;
  let flagReason: string | undefined;
  let attemptExpiredAfterDeadline = false;

  // 2. Entity-specific authorization, validation, and independent server offline tracking
  if (op.entityType === 'attempt') {
    const attempt = await tx.attempt.findUnique({
      where: { id: op.entityId },
      include: {
        test: {
          include: {
            questions: {
              select: {
                id: true,
                type: true,
                allowMultiple: true,
                options: true,
                maxWords: true,
              },
            },
          },
        },
      },
    });

    if (!attempt || attempt.candidateId !== userId) {
      return {
        result: {
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          fieldKey: op.fieldKey,
          status: 'REJECTED' as const,
          appliedVersion: currentVersion,
          reason: 'Attempt not found or unauthorized.',
        },
      };
    }

    // Freeze strictly on SUBMITTED or ENDED_BY_RECRUITER
    if (
      attempt.status === 'SUBMITTED' ||
      attempt.status === 'ENDED_BY_RECRUITER'
    ) {
      await tx.opsLog.create({
        data: {
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          fieldKey: op.fieldKey,
          value: (op.value ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          baseVersion: op.baseVersion,
          appliedVersion: currentVersion,
          status: 'REJECTED',
          reason: `Attempt is ${attempt.status.toLowerCase()} and frozen.`,
          deviceId: op.deviceId,
          epoch: op.epoch,
          offlineMs: Math.round(op.offlineMs),
        },
      });
      return {
        result: {
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          fieldKey: op.fieldKey,
          status: 'REJECTED' as const,
          appliedVersion: currentVersion,
          reason: 'Attempt is frozen and no longer accepts edits.',
        },
      };
    }

    const validationError = validateAttemptFieldOp(
      op.fieldKey,
      op.value,
      attempt.test.questions
    );
    if (validationError) {
      await tx.opsLog.create({
        data: {
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          fieldKey: op.fieldKey,
          value: (op.value ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          baseVersion: op.baseVersion,
          appliedVersion: currentVersion,
          status: 'REJECTED',
          reason: validationError,
          deviceId: op.deviceId,
          epoch: op.epoch,
          offlineMs: Math.round(op.offlineMs),
        },
      });
      return {
        result: {
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          fieldKey: op.fieldKey,
          status: 'REJECTED' as const,
          appliedVersion: currentVersion,
          reason: validationError,
        },
      };
    }

    if (attempt.status === 'EXPIRED') {
      attemptExpiredAfterDeadline = true;
    }

    currentActiveEpoch = attempt.sessionEpoch;
    currentActiveDeviceId = attempt.activeDeviceId;

    const nowMs = Date.now();
    if (!ctx.preBatchOfflineByAttempt.has(attempt.id)) {
      ctx.preBatchOfflineByAttempt.set(attempt.id, attempt.offlineUsedMs);
    }
    const preBatchOfflineUsedMs =
      ctx.preBatchOfflineByAttempt.get(attempt.id) ?? attempt.offlineUsedMs;

    // Track client running offline duration across valid ops in this (attemptId, deviceId) batch
    const nextRunningClientOffline =
      (ctx.runningClientOfflineByKey.get(attemptBatchKey) ?? 0) + op.offlineMs;
    ctx.runningClientOfflineByKey.set(attemptBatchKey, nextRunningClientOffline);
    const opCumulativeOfflineMs = op.offlineTotalAtOpMs ?? nextRunningClientOffline;

    // Independently compute server-observed disconnect duration once per (attemptId, deviceId) batch
    let serverMeasuredOfflineMs = ctx.serverMeasuredByKey.get(attemptBatchKey) ?? 0;
    const shouldChargeBatchOffline = !ctx.chargedOfflineForBatchKey.has(attemptBatchKey);
    if (shouldChargeBatchOffline && attempt.activeDeviceId === op.deviceId) {
      if (attempt.serverOfflineStartedAt) {
        serverMeasuredOfflineMs = Math.max(
          0,
          nowMs - attempt.serverOfflineStartedAt.getTime()
        );
      } else if (attempt.lastHeartbeatAt) {
        const gapMs = nowMs - attempt.lastHeartbeatAt.getTime();
        if (gapMs > 25_000) {
          serverMeasuredOfflineMs = gapMs;
        }
      }
      ctx.serverMeasuredByKey.set(attemptBatchKey, serverMeasuredOfflineMs);
    }

    const totalClientOfflineMs =
      ctx.batchClientOfflineByKey.get(attemptBatchKey) ?? op.offlineMs;
    const opOfflineToChargeMs = shouldChargeBatchOffline
      ? Math.max(serverMeasuredOfflineMs, totalClientOfflineMs)
      : 0;
    if (shouldChargeBatchOffline) {
      ctx.chargedOfflineForBatchKey.add(attemptBatchKey);
    }

    const timing = evaluateTimingAndBudget({
      nowMs,
      deadlineAtMs: attempt.deadlineAt.getTime(),
      graceSec: attempt.test.graceSec,
      cumulativeOfflineMs: attempt.offlineUsedMs,
      opOfflineMs: opOfflineToChargeMs,
      offlineBudgetSec: attempt.test.offlineBudgetSec,
    });

    const batchAfterChargeMs = shouldChargeBatchOffline
      ? timing.nextCumulativeOfflineMs
      : (ctx.batchAfterChargeByKey.get(attemptBatchKey) ?? attempt.offlineUsedMs);
    ctx.batchAfterChargeByKey.set(attemptBatchKey, batchAfterChargeMs);

    const overBudgetThisOp = isOpOverOfflineBudget({
      preBatchOfflineUsedMs,
      offlineBudgetSec: attempt.test.offlineBudgetSec,
      opOfflineMs: op.offlineMs,
      opCumulativeOfflineMs,
      serverMeasuredOfflineMs,
      totalClientOfflineMs,
      batchAfterChargeMs,
    });

    await tx.attempt.update({
      where: { id: attempt.id },
      data: {
        ...(shouldChargeBatchOffline
          ? { offlineUsedMs: timing.nextCumulativeOfflineMs }
          : {}),
        ...(attempt.activeDeviceId === op.deviceId
          ? { serverOfflineStartedAt: null, lastHeartbeatAt: new Date(nowMs) }
          : {}),
      },
    });

    if (
      shouldChargeBatchOffline &&
      opOfflineToChargeMs >= 1500 &&
      !ctx.offlineBatchLoggedForAttempt.has(attempt.id)
    ) {
      ctx.offlineBatchLoggedForAttempt.add(attempt.id);
      await tx.attemptEvent.create({
        data: {
          attemptId: attempt.id,
          type: 'OFFLINE_END',
          deviceId: op.deviceId,
          epoch: op.epoch,
          metadata: {
            clientReportedMs: Math.round(totalClientOfflineMs),
            serverMeasuredMs: Math.round(serverMeasuredOfflineMs),
            effectiveOfflineMs: Math.round(opOfflineToChargeMs),
            cumulativeOfflineMs: timing.nextCumulativeOfflineMs,
          },
        },
      });
    }

    const opFlaggedLate = timing.isLate || attemptExpiredAfterDeadline;
    if (opFlaggedLate || overBudgetThisOp) {
      isFlagged = true;
      const reasons = Array.from(
        new Set([
          ...(opFlaggedLate ? ['past_deadline_grace'] : []),
          ...(overBudgetThisOp ? ['offline_budget_exceeded'] : []),
        ])
      );
      flagReason = reasons.join(', ');
      await tx.attempt.update({
        where: { id: attempt.id },
        data: { hasFlaggedActivity: true },
      });
      await tx.attemptEvent.create({
        data: {
          attemptId: attempt.id,
          type: 'LATE_ANSWER_FLAGGED',
          deviceId: op.deviceId,
          epoch: op.epoch,
          metadata: {
            fieldKey: op.fieldKey,
            reasons,
            offlineMs: Math.round(op.offlineMs || opOfflineToChargeMs),
            cumulativeAtOpMs: Math.round(preBatchOfflineUsedMs + opCumulativeOfflineMs),
          },
        },
      });
    }
  } else if (op.entityType === 'candidate_details') {
    if (op.entityId !== userId) {
      return {
        result: {
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          fieldKey: op.fieldKey,
          status: 'REJECTED' as const,
          appliedVersion: currentVersion,
          reason: 'Cannot modify another user details.',
        },
      };
    }
    if ((JSON.stringify(op.value ?? null) ?? '').length > MAX_FIELD_JSON_BYTES) {
      return {
        result: {
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          fieldKey: op.fieldKey,
          status: 'REJECTED' as const,
          appliedVersion: currentVersion,
          reason: 'Operation value exceeds the 32 KB field limit.',
        },
      };
    }
  } else if (op.entityType === 'test_draft') {
    if (userRole !== 'RECRUITER' || !op.entityId.startsWith(`${userId}:`)) {
      return {
        result: {
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          fieldKey: op.fieldKey,
          status: 'REJECTED' as const,
          appliedVersion: currentVersion,
          reason: 'Recruiter ownership required for this test draft.',
        },
      };
    }
    if ((JSON.stringify(op.value ?? null) ?? '').length > MAX_DRAFT_JSON_BYTES) {
      return {
        result: {
          opId: op.opId,
          entityType: op.entityType,
          entityId: op.entityId,
          fieldKey: op.fieldKey,
          status: 'REJECTED' as const,
          appliedVersion: currentVersion,
          reason: 'Test draft field exceeds the 128 KB limit.',
        },
      };
    }
  }

  // 3. Evaluate conflict policy from shared registry
  const outcome = evaluateFieldOperation({
    op,
    currentVersion,
    currentValue,
    currentActiveEpoch,
    currentActiveDeviceId,
    currentUpdatedByEpoch: existingField?.updatedByEpoch,
  });

  if (outcome.action === 'REJECT_SERVER_AUTH') {
    await tx.opsLog.create({
      data: {
        opId: op.opId,
        entityType: op.entityType,
        entityId: op.entityId,
        fieldKey: op.fieldKey,
        value: (op.value ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        baseVersion: op.baseVersion,
        appliedVersion: currentVersion,
        status: 'REJECTED',
        reason: outcome.reason,
        deviceId: op.deviceId,
        epoch: op.epoch,
        offlineMs: Math.round(op.offlineMs),
      },
    });
    return {
      result: {
        opId: op.opId,
        entityType: op.entityType,
        entityId: op.entityId,
        fieldKey: op.fieldKey,
        status: 'REJECTED' as const,
        appliedVersion: currentVersion,
        policy: outcome.policy,
        serverValue: currentValue,
        reason: outcome.reason,
      },
    };
  }

  if (outcome.action === 'CONFLICT_ACTIVE_DEVICE_WINS') {
    const conflict = await tx.conflict.create({
      data: {
        userId,
        entityType: op.entityType,
        entityId: op.entityId,
        fieldKey: op.fieldKey,
        policy: outcome.policy,
        baseValue: Prisma.JsonNull,
        serverValue: (currentValue ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        clientValue: (op.value ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        resolvedValue: (currentValue ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        resolution: 'ACTIVE_DEVICE_WINS',
        deviceId: op.deviceId,
        epoch: op.epoch,
        explanation: outcome.reason,
        resolvedAt: new Date(),
      },
    });

    await tx.opsLog.create({
      data: {
        opId: op.opId,
        entityType: op.entityType,
        entityId: op.entityId,
        fieldKey: op.fieldKey,
        value: (op.value ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        baseVersion: op.baseVersion,
        appliedVersion: currentVersion,
        status: 'CONFLICT',
        reason: outcome.reason,
        deviceId: op.deviceId,
        epoch: op.epoch,
        offlineMs: Math.round(op.offlineMs),
        flagged: isFlagged,
      },
    });

    return {
      result: {
        opId: op.opId,
        entityType: op.entityType,
        entityId: op.entityId,
        fieldKey: op.fieldKey,
        status: 'CONFLICT' as const,
        appliedVersion: currentVersion,
        policy: outcome.policy,
        serverValue: currentValue,
        conflictId: conflict.id,
        reason: outcome.reason,
      },
    };
  }

  if (outcome.action === 'CONFLICT_USER_RESOLVE') {
    const baseOp = await tx.opsLog.findFirst({
      where: {
        entityType: op.entityType,
        entityId: op.entityId,
        fieldKey: op.fieldKey,
        appliedVersion: op.baseVersion,
        status: 'APPLIED',
      },
      orderBy: { createdAt: 'desc' },
    });

    const conflict = await tx.conflict.create({
      data: {
        userId,
        entityType: op.entityType,
        entityId: op.entityId,
        fieldKey: op.fieldKey,
        policy: outcome.policy,
        baseValue: (baseOp?.value ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        serverValue: (currentValue ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        clientValue: (op.value ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        resolution: 'PENDING',
        deviceId: op.deviceId,
        epoch: op.epoch,
        explanation: outcome.reason,
      },
    });

    await tx.opsLog.create({
      data: {
        opId: op.opId,
        entityType: op.entityType,
        entityId: op.entityId,
        fieldKey: op.fieldKey,
        value: (op.value ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        baseVersion: op.baseVersion,
        appliedVersion: currentVersion,
        status: 'CONFLICT',
        reason: outcome.reason,
        deviceId: op.deviceId,
        epoch: op.epoch,
        offlineMs: Math.round(op.offlineMs),
      },
    });

    return {
      result: {
        opId: op.opId,
        entityType: op.entityType,
        entityId: op.entityId,
        fieldKey: op.fieldKey,
        status: 'CONFLICT' as const,
        appliedVersion: currentVersion,
        policy: outcome.policy,
        serverValue: currentValue,
        conflictId: conflict.id,
        reason: outcome.reason,
      },
    };
  }

  // 4. APPLY operation atomically inside the shared batch transaction
  await tx.entityField.upsert({
    where: {
      entityType_entityId_fieldKey: {
        entityType: op.entityType,
        entityId: op.entityId,
        fieldKey: op.fieldKey,
      },
    },
    create: {
      entityType: op.entityType,
      entityId: op.entityId,
      fieldKey: op.fieldKey,
      value: (outcome.nextValue ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      version: outcome.nextVersion,
      updatedByDevice: op.deviceId,
      updatedByEpoch: op.epoch,
      isFlagged,
      flagReason: flagReason ?? null,
    },
    update: {
      value: (outcome.nextValue ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      version: outcome.nextVersion,
      updatedByDevice: op.deviceId,
      updatedByEpoch: op.epoch,
      isFlagged: isFlagged || undefined,
      flagReason: flagReason ?? undefined,
    },
  });

  if (
    op.entityType === 'candidate_details' &&
    (op.fieldKey === 'name' ||
      op.fieldKey === 'college' ||
      op.fieldKey === 'branch')
  ) {
    await tx.user.update({
      where: { id: userId },
      data: { [op.fieldKey]: String(outcome.nextValue ?? '') },
    });
  }

  await tx.opsLog.create({
    data: {
      opId: op.opId,
      entityType: op.entityType,
      entityId: op.entityId,
      fieldKey: op.fieldKey,
      value: (outcome.nextValue ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      baseVersion: op.baseVersion,
      appliedVersion: outcome.nextVersion,
      status: 'APPLIED',
      deviceId: op.deviceId,
      epoch: op.epoch,
      offlineMs: Math.round(op.offlineMs),
      flagged: isFlagged,
      reason: outcome.reason ?? flagReason ?? null,
    },
  });

  if (attemptExpiredAfterDeadline) {
    ctx.expiredAttemptsToFinalize.add(op.entityId);
  }

  return {
    broadcast: {
      entityType: op.entityType,
      entityId: op.entityId,
      fieldKey: op.fieldKey,
      value: outcome.nextValue,
      version: outcome.nextVersion,
      updatedByDevice: op.deviceId,
      flagged: isFlagged,
    },
    result: {
      opId: op.opId,
      entityType: op.entityType,
      entityId: op.entityId,
      fieldKey: op.fieldKey,
      status: 'APPLIED' as const,
      appliedVersion: outcome.nextVersion,
      policy: outcome.policy,
      flagged: isFlagged,
      reason: outcome.reason ?? flagReason,
    },
  };
}

opsRouter.post('/ops/batch', requireAuth, apiWriteRateLimiter, async (req: AuthedRequest, res) => {
  const allowDemoFaults =
    process.env.ENABLE_DEMO_AUTH === 'true' || process.env.NODE_ENV !== 'production';
  if (allowDemoFaults && req.query?.__demoForce503 === '1') {
    res.status(503).json({ error: 'Something went wrong. Please try again.' });
    return;
  }

  const parsed = opsBatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid operations batch' });
    return;
  }

  const userId = req.user!.userId;
  const userRole = req.user!.role;
  const io = getIO();

  // Expire overdue attempts once per distinct attempt in this batch
  const distinctAttemptIds = Array.from(
    new Set(
      parsed.data.ops
        .filter((item) => item.entityType === 'attempt')
        .map((item) => item.entityId)
    )
  ).sort();
  for (const attemptId of distinctAttemptIds) {
    await expireOverdueAttempts(attemptId);
  }

  // Sum client-reported offline durations per (attemptId, deviceId) across the batch
  // so multi-op reconnect flushes compare sum(clientOfflineMs) against serverMeasuredOfflineMs once.
  const batchClientOfflineByKey = new Map<string, number>();
  for (const rawOp of parsed.data.ops) {
    if (rawOp.entityType === 'attempt') {
      const batchKey = `${rawOp.entityId}:${rawOp.deviceId}`;
      batchClientOfflineByKey.set(
        batchKey,
        (batchClientOfflineByKey.get(batchKey) ?? 0) + rawOp.offlineMs
      );
    }
  }

  const sortedLockKeys = Array.from(
    new Set(parsed.data.ops.map((item) => `${item.entityType}:${item.entityId}:${item.fieldKey}`))
  ).sort();

  let results: OpBatchResult[];
  let broadcasts: OpBroadcast[];
  try {
    const txOut = await prisma.$transaction(
      async (tx) => {
        // Acquire advisory field locks and attempt row locks in deterministic sorted order upfront
        // so the entire multi-op batch executes atomically in a single DB transaction without deadlocks.
        for (const lockKey of sortedLockKeys) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
        }
        for (const attemptId of distinctAttemptIds) {
          await tx.$queryRaw`SELECT id FROM "Attempt" WHERE id = ${attemptId} FOR UPDATE`;
        }

        const ctx: BatchProcessContext = {
          userId,
          userRole,
          batchClientOfflineByKey,
          chargedOfflineForBatchKey: new Set<string>(),
          preBatchOfflineByAttempt: new Map<string, number>(),
          runningClientOfflineByKey: new Map<string, number>(),
          serverMeasuredByKey: new Map<string, number>(),
          batchAfterChargeByKey: new Map<string, number>(),
          offlineBatchLoggedForAttempt: new Set<string>(),
          expiredAttemptsToFinalize: new Set<string>(),
        };

        const txResults: OpBatchResult[] = [];
        const txBroadcasts: OpBroadcast[] = [];

        for (const rawOp of parsed.data.ops) {
          const op = { ...rawOp, value: rawOp.value ?? null };
          // Isolate deterministic per-op data errors inside a Postgres SAVEPOINT so one bad op
          // returns REJECTED without rolling back valid ops; transient DB errors abort so client retries.
          await tx.$executeRawUnsafe('SAVEPOINT sp_op');
          try {
            if (allowDemoFaults && req.query?.__testForcePoison === '1') {
              throw new Error('Synthetic non-whitelisted failure');
            }
            const outcome = await processOpInTransaction(tx, op, ctx);
            await tx.$executeRawUnsafe('RELEASE SAVEPOINT sp_op');
            txResults.push(outcome.result);
            if (outcome.broadcast) {
              txBroadcasts.push(outcome.broadcast);
            }
          } catch (opErr) {
            if (isTransientDatabaseError(opErr)) {
              throw opErr;
            }
            const isSingleOpBatch = parsed.data.ops.length === 1;
            const deterministic = isDeterministicDataError(opErr);
            if (!deterministic && !isSingleOpBatch) {
              throw opErr;
            }
            console.error('[SavePoint Op Rejected]', { opId: op.opId, fieldKey: op.fieldKey, opErr });
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_op');
            await tx.$executeRawUnsafe('RELEASE SAVEPOINT sp_op');
            txResults.push({
              opId: op.opId,
              entityType: op.entityType,
              entityId: op.entityId,
              fieldKey: op.fieldKey,
              status: 'REJECTED',
              appliedVersion: 0,
              reason: deterministic
                ? 'Response contains unsupported formatting or characters. Please review and try again.'
                : 'This change could not be processed and was isolated so later edits remain safe.',
            });
          }
        }

        for (const expiredAttemptId of ctx.expiredAttemptsToFinalize) {
          await finalizeAttemptScore(expiredAttemptId, 'EXPIRED', new Date(), tx);
        }

        return { results: txResults, broadcasts: txBroadcasts };
      },
      { timeout: 30_000 }
    );
    results = txOut.results;
    broadcasts = txOut.broadcasts;
  } catch (err) {
    console.error('[SavePoint Ops Batch Error]', err);
    res
      .status(isTransientDatabaseError(err) ? 503 : 500)
      .json({ error: 'Something went wrong. Please try again.' });
    return;
  }

  for (const broadcast of broadcasts) {
    io?.to(`user:${userId}`).emit('op:applied', broadcast);
  }

  res.json({ results, serverTime: new Date().toISOString() });
});
