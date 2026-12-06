import { describe, expect, it } from 'vitest';
import {
  computeServerDeadline,
  evaluateFieldOperation,
  evaluateTimingAndBudget,
} from '@savepoint/shared';

describe('Server Engine Invariants', () => {
  it('never allows a stale session epoch to overwrite an active device answer on a touched field', () => {
    const outcome = evaluateFieldOperation({
      op: {
        opId: 'op-stale-1',
        entityType: 'attempt',
        entityId: 'attempt-123',
        fieldKey: 'answer.q1',
        value: 'Stale Offline Answer',
        baseVersion: 1,
        deviceId: 'phone-1',
        epoch: 1,
        offlineMs: 12_000,
        clientTs: Date.now(),
      },
      currentVersion: 3,
      currentValue: 'Active Laptop Answer',
      currentActiveEpoch: 2,
      currentUpdatedByEpoch: 2,
    });

    expect(outcome.action).toBe('CONFLICT_ACTIVE_DEVICE_WINS');
    expect(outcome.nextValue).toBe('Active Laptop Answer');
    expect(outcome.nextVersion).toBe(3);
  });

  it('throws in production when JWT_SECRET is missing or weak', async () => {
    const { getJwtSecret } = await import('../middleware/auth.js');
    const prevEnv = process.env.NODE_ENV;
    const prevSecret = process.env.JWT_SECRET;
    try {
      process.env.NODE_ENV = 'production';
      process.env.JWT_SECRET = 'short-secret';
      expect(() => getJwtSecret()).toThrow(/JWT_SECRET/);
    } finally {
      process.env.NODE_ENV = prevEnv;
      process.env.JWT_SECRET = prevSecret;
    }
  });

  it('rejects client mutations to server-authoritative fields', () => {
    const outcome = evaluateFieldOperation({
      op: {
        opId: 'op-cheat-1',
        entityType: 'attempt',
        entityId: 'attempt-123',
        fieldKey: 'deadline_at',
        value: '2099-01-01T00:00:00.000Z',
        baseVersion: 1,
        deviceId: 'phone-1',
        epoch: 1,
        offlineMs: 0,
        clientTs: Date.now(),
      },
      currentVersion: 1,
      currentValue: '2026-12-01T10:00:00.000Z',
      currentActiveEpoch: 1,
    });

    expect(outcome.action).toBe('REJECT_SERVER_AUTH');
  });

  it('caps attempt deadline to test window end', () => {
    const start = 1_700_000_000_000;
    const windowEnd = start + 15 * 60 * 1000;
    const deadline = computeServerDeadline(start, 3600, windowEnd);
    expect(deadline).toBe(windowEnd);
  });

  it('flags answers when cumulative offline time exceeds test offline budget', () => {
    const deadline = 1_700_001_800_000;
    const check = evaluateTimingAndBudget({
      nowMs: deadline - 60_000,
      deadlineAtMs: deadline,
      graceSec: 30,
      cumulativeOfflineMs: 580_000,
      opOfflineMs: 40_000,
      offlineBudgetSec: 600,
    });
    expect(check.isOverOfflineBudget).toBe(true);
    expect(check.isFlagged).toBe(true);
    expect(check.reasons).toEqual(['offline_budget_exceeded']);
  });

  it('does not exceed budget when a single 5-minute outage batch splits across subsequent zero-delta ops', () => {
    const deadline = 1_700_001_800_000;
    const firstOp = evaluateTimingAndBudget({
      nowMs: deadline - 60_000,
      deadlineAtMs: deadline,
      graceSec: 30,
      cumulativeOfflineMs: 0,
      opOfflineMs: 300_000,
      offlineBudgetSec: 600,
    });
    expect(firstOp.nextCumulativeOfflineMs).toBe(300_000);
    expect(firstOp.isFlagged).toBe(false);

    const secondOpInSameBatch = evaluateTimingAndBudget({
      nowMs: deadline - 60_000,
      deadlineAtMs: deadline,
      graceSec: 30,
      cumulativeOfflineMs: firstOp.nextCumulativeOfflineMs,
      opOfflineMs: 0,
      offlineBudgetSec: 600,
    });
    expect(secondOpInSameBatch.nextCumulativeOfflineMs).toBe(300_000);
    expect(secondOpInSameBatch.isFlagged).toBe(false);
  });

  it('separates refresh tokens from short-lived access tokens cleanly', async () => {
    const { signToken, signRefreshToken, verifyToken, verifyRefreshToken } =
      await import('../middleware/auth.js');
    const payload = {
      userId: 'u-1',
      email: 'user@savepoint.dev',
      role: 'CANDIDATE' as const,
    };
    const access = signToken(payload);
    const refresh = signRefreshToken(payload);

    expect(verifyToken(access).userId).toBe('u-1');
    expect(verifyRefreshToken(refresh).userId).toBe('u-1');
    expect(() => verifyToken(refresh)).toThrow(/Refresh token/);
    expect(() => verifyRefreshToken(access)).toThrow(/Access token/);
  });
});
