import { Router } from 'express';
import { Prisma } from '@prisma/client';
import {
  evaluateFieldOperation,
  evaluateTimingAndBudget,
  opsBatchSchema,
  type OpBatchResult,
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

opsRouter.post('/ops/batch', apiWriteRateLimiter, requireAuth, async (req: AuthedRequest, res) => {
  const parsed = opsBatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid operations batch' });
    return;
  }

  const userId = req.user!.userId;
  const userRole = req.user!.role;
  const results: OpBatchResult[] = [];
  const io = getIO();
  const offlineBatchLoggedForAttempt = new Set<string>();
  const chargedOfflineForBatchKey = new Set<string>();

  // Expire overdue attempts once per distinct attempt in this batch
  const distinctAttemptIds = Array.from(
    new Set(
      parsed.data.ops
        .filter((item) => item.entityType === 'attempt')
        .map((item) => item.entityId)
    )
  );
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

  for (const rawOp of parsed.data.ops) {
    const op = { ...rawOp, value: rawOp.value ?? null };
    const attemptBatchKey = `${op.entityId}:${op.deviceId}`;

    const txOutcome = await prisma.$transaction(async (tx) => {
      // Acquire PostgreSQL advisory lock per (entityType, entityId, fieldKey) to prevent concurrent lost updates
      const lockKey = `${op.entityType}:${op.entityId}:${op.fieldKey}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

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

      // 2. Entity-specific authorization, validation, locking, and independent server offline tracking
      if (op.entityType === 'attempt') {
        await tx.$queryRaw`SELECT id FROM "Attempt" WHERE id = ${op.entityId} FOR UPDATE`;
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
        // Independently compute server-observed disconnect duration once per (attemptId, deviceId) batch
        let serverMeasuredOfflineMs = 0;
        const shouldChargeBatchOffline = !chargedOfflineForBatchKey.has(attemptBatchKey);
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
        }

        const totalClientOfflineMs =
          batchClientOfflineByKey.get(attemptBatchKey) ?? op.offlineMs;
        // Charge max(serverMeasuredOfflineMs, sum(clientOfflineMs)) once per reconnect batch
        const opOfflineToChargeMs = shouldChargeBatchOffline
          ? Math.max(serverMeasuredOfflineMs, totalClientOfflineMs)
          : 0;
        if (shouldChargeBatchOffline) {
          chargedOfflineForBatchKey.add(attemptBatchKey);
        }

        const timing = evaluateTimingAndBudget({
          nowMs,
          deadlineAtMs: attempt.deadlineAt.getTime(),
          graceSec: attempt.test.graceSec,
          cumulativeOfflineMs: attempt.offlineUsedMs,
          opOfflineMs: opOfflineToChargeMs,
          offlineBudgetSec: attempt.test.offlineBudgetSec,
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
          !offlineBatchLoggedForAttempt.has(attempt.id)
        ) {
          offlineBatchLoggedForAttempt.add(attempt.id);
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

        if (timing.isFlagged || attemptExpiredAfterDeadline) {
          isFlagged = true;
          const reasons = Array.from(
            new Set([
              ...timing.reasons,
              ...(attemptExpiredAfterDeadline ? ['past_deadline_grace'] : []),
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
                offlineMs: Math.round(opOfflineToChargeMs),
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

      // 4. APPLY operation atomically inside row-locked transaction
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
        await finalizeAttemptScore(op.entityId, 'EXPIRED', new Date(), tx);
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
    });

    if (txOutcome.broadcast) {
      io?.to(`user:${userId}`).emit('op:applied', txOutcome.broadcast);
    }
    results.push(txOutcome.result);
  }

  res.json({ results, serverTime: new Date().toISOString() });
});
