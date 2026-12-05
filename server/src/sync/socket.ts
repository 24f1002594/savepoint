import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { prisma } from '../db/prisma.js';
import { verifyToken } from '../middleware/auth.js';

let ioInstance: SocketIOServer | null = null;
const activeSocketsPerDevice = new Map<string, number>();

function deviceKey(userId: string, deviceId: string): string {
  return `${userId}:${deviceId}`;
}

export function initSocketServer(
  httpServer: HttpServer,
  allowOriginCheck: (origin: string | undefined, requestHost?: string) => boolean
): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: true,
      credentials: true,
    },
    allowRequest: (req, callback) => {
      const origin = req.headers.origin as string | undefined;
      const host = (req.headers['x-forwarded-host'] || req.headers.host) as
        | string
        | undefined;
      if (allowOriginCheck(origin, host)) {
        callback(null, true);
      } else {
        callback(`Origin ${origin ?? ''} not allowed`, false);
      }
    },
    transports: ['websocket', 'polling'],
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    const deviceId = socket.handshake.auth?.deviceId as string | undefined;
    if (!token) {
      return next(new Error('Unauthorized'));
    }
    try {
      const payload = verifyToken(token);
      socket.data.userId = payload.userId;
      socket.data.role = payload.role;
      socket.data.deviceId = deviceId || 'unknown';
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', async (socket) => {
    const userId = socket.data.userId as string;
    const deviceId = socket.data.deviceId as string;
    const key = deviceKey(userId, deviceId);
    activeSocketsPerDevice.set(key, (activeSocketsPerDevice.get(key) ?? 0) + 1);

    socket.join(`user:${userId}`);
    socket.join(`device:${userId}:${deviceId}`);

    // If active attempt on this device had an open server offline timer, close it cleanly
    try {
      const now = new Date();
      const pendingOfflineAttempts = await prisma.attempt.findMany({
        where: {
          candidateId: userId,
          activeDeviceId: deviceId,
          status: 'IN_PROGRESS',
          serverOfflineStartedAt: { not: null },
        },
      });
      for (const att of pendingOfflineAttempts) {
        if (!att.serverOfflineStartedAt) continue;
        const deltaMs = Math.max(
          0,
          now.getTime() - att.serverOfflineStartedAt.getTime()
        );
        await prisma.attempt.update({
          where: { id: att.id },
          data: {
            offlineUsedMs: att.offlineUsedMs + deltaMs,
            serverOfflineStartedAt: null,
            lastHeartbeatAt: now,
          },
        });
      }
    } catch {
      // Non-fatal presence tracking error
    }

    socket.on('join:attempt', async (attemptId: string) => {
      if (typeof attemptId !== 'string' || !attemptId) return;
      try {
        const attempt = await prisma.attempt.findUnique({
          where: { id: attemptId },
          select: {
            candidateId: true,
            activeDeviceId: true,
            status: true,
            test: { select: { createdById: true } },
          },
        });
        const isCandidateOwner = attempt?.candidateId === userId;
        const isRecruiterOwner =
          socket.data.role === 'RECRUITER' &&
          attempt?.test.createdById === userId;
        if (!isCandidateOwner && !isRecruiterOwner) {
          socket.emit('socket:error', { error: 'Unauthorized room join' });
          return;
        }
        socket.join(`attempt:${attemptId}`);
        if (
          isCandidateOwner &&
          attempt.activeDeviceId === deviceId &&
          attempt.status === 'IN_PROGRESS'
        ) {
          await prisma.attempt.update({
            where: { id: attemptId },
            data: { lastHeartbeatAt: new Date(), serverOfflineStartedAt: null },
          });
        }
      } catch {
        // Non-fatal room check error
      }
    });

    socket.on('leave:attempt', (attemptId: string) => {
      if (typeof attemptId === 'string' && attemptId) {
        socket.leave(`attempt:${attemptId}`);
      }
    });

    socket.on('join:test', async (testId: string) => {
      if (typeof testId !== 'string' || !testId) return;
      try {
        const test = await prisma.test.findUnique({
          where: { id: testId },
          select: { status: true, createdById: true },
        });
        if (!test) return;
        const canJoin =
          test.status === 'PUBLISHED' ||
          (socket.data.role === 'RECRUITER' && test.createdById === userId);
        if (canJoin) {
          socket.join(`test:${testId}`);
        }
      } catch {
        // Non-fatal room check error
      }
    });

    socket.on('disconnect', async () => {
      const remaining = (activeSocketsPerDevice.get(key) ?? 1) - 1;
      if (remaining > 0) {
        activeSocketsPerDevice.set(key, remaining);
        return;
      }
      activeSocketsPerDevice.delete(key);

      // Independently start server-side offline tracking if an attempt is active on this device
      try {
        const now = new Date();
        const activeAttempts = await prisma.attempt.findMany({
          where: {
            candidateId: userId,
            activeDeviceId: deviceId,
            status: 'IN_PROGRESS',
            serverOfflineStartedAt: null,
          },
        });
        for (const att of activeAttempts) {
          await prisma.attempt.update({
            where: { id: att.id },
            data: { serverOfflineStartedAt: now },
          });
          await prisma.attemptEvent.create({
            data: {
              attemptId: att.id,
              type: 'OFFLINE_START',
              deviceId,
              epoch: att.sessionEpoch,
              metadata: { detectedBy: 'socket_disconnect' },
            },
          });
        }
      } catch {
        // Non-fatal
      }
    });
  });

  ioInstance = io;
  return io;
}

export function getIO(): SocketIOServer | null {
  return ioInstance;
}
