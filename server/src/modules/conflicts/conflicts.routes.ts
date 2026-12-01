import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { resolveConflictSchema } from '@savepoint/shared';
import { prisma } from '../../db/prisma.js';
import { requireAuth, type AuthedRequest } from '../../middleware/auth.js';
import { getIO } from '../../sync/socket.js';

export const conflictsRouter = Router();

conflictsRouter.get('/conflicts', requireAuth, async (req: AuthedRequest, res) => {
  const userId = req.user!.userId;
  const conflicts = await prisma.conflict.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  const pendingCount = conflicts.filter((c) => c.resolution === 'PENDING').length;
  res.json({ conflicts, pendingCount });
});

conflictsRouter.post(
  '/conflicts/:id/resolve',
  requireAuth,
  async (req: AuthedRequest, res) => {
    const conflictId = String(req.params.id);
    const parsed = resolveConflictSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid resolution payload' });
      return;
    }

    const conflict = await prisma.conflict.findUnique({
      where: { id: conflictId },
    });

    if (!conflict || conflict.userId !== req.user!.userId) {
      res.status(404).json({ error: 'Conflict not found' });
      return;
    }

    const { choice, customValue } = parsed.data;
    const chosenValue =
      choice === 'CLIENT'
        ? conflict.clientValue
        : choice === 'SERVER'
          ? conflict.serverValue
          : customValue;

    const { updated, nextVersion } = await prisma.$transaction(async (tx) => {
      const lockKey = `${conflict.entityType}:${conflict.entityId}:${conflict.fieldKey}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

      const existingField = await tx.entityField.findUnique({
        where: {
          entityType_entityId_fieldKey: {
            entityType: conflict.entityType,
            entityId: conflict.entityId,
            fieldKey: conflict.fieldKey,
          },
        },
      });

      const nextVer = (existingField?.version ?? 0) + 1;

      await tx.entityField.upsert({
        where: {
          entityType_entityId_fieldKey: {
            entityType: conflict.entityType,
            entityId: conflict.entityId,
            fieldKey: conflict.fieldKey,
          },
        },
        create: {
          entityType: conflict.entityType,
          entityId: conflict.entityId,
          fieldKey: conflict.fieldKey,
          value: (chosenValue ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          version: nextVer,
          updatedByDevice: conflict.deviceId,
          updatedByEpoch: conflict.epoch,
        },
        update: {
          value: (chosenValue ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          version: nextVer,
          updatedByDevice: conflict.deviceId,
          updatedByEpoch: conflict.epoch,
        },
      });

      if (
        conflict.entityType === 'candidate_details' &&
        (conflict.fieldKey === 'name' ||
          conflict.fieldKey === 'college' ||
          conflict.fieldKey === 'branch')
      ) {
        await tx.user.update({
          where: { id: req.user!.userId },
          data: { [conflict.fieldKey]: String(chosenValue ?? '') },
        });
      }

      const resolutionStatus =
        choice === 'SERVER' ? 'SERVER_CHOSEN' : 'CLIENT_CHOSEN';

      const updatedConflict = await tx.conflict.update({
        where: { id: conflictId },
        data: {
          resolvedValue: (chosenValue ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          resolution: resolutionStatus,
          resolvedAt: new Date(),
        },
      });

      return { updated: updatedConflict, nextVersion: nextVer };
    });

    getIO()?.to(`user:${req.user!.userId}`).emit('conflict:resolved', {
      conflictId,
      entityType: conflict.entityType,
      entityId: conflict.entityId,
      fieldKey: conflict.fieldKey,
      value: chosenValue,
      version: nextVersion,
    });

    res.json({ conflict: updated, newVersion: nextVersion });
  }
);
