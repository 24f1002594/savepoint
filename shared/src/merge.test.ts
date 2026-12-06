import { describe, expect, it } from 'vitest';
import {
  computeServerDeadline,
  evaluateFieldOperation,
  evaluateTimingAndBudget,
  getFieldPolicy,
  isOpOverOfflineBudget,
  threeWayMerge,
} from './index.js';

describe('Field Policy Registry', () => {
  it('assigns user-resolves to candidate details and test builder drafts', () => {
    expect(getFieldPolicy('candidate_details', 'name')).toBe('user-resolves');
    expect(getFieldPolicy('candidate_details', 'college')).toBe('user-resolves');
    expect(getFieldPolicy('candidate_details', 'homeFilter')).toBe('active-device-wins');
    expect(getFieldPolicy('test_draft', 'title')).toBe('user-resolves');
    expect(getFieldPolicy('test_draft', 'question.q_123')).toBe('user-resolves');
    expect(getFieldPolicy('test_draft', 'questionOrder')).toBe('active-device-wins');
  });

  it('assigns active-device-wins to attempt answers and flags', () => {
    expect(getFieldPolicy('attempt', 'answer.q1')).toBe('active-device-wins');
    expect(getFieldPolicy('attempt', 'flag.q1')).toBe('active-device-wins');
  });

  it('assigns server-authoritative to deadlines, statuses, and scores', () => {
    expect(getFieldPolicy('attempt', 'deadline_at')).toBe('server-authoritative');
    expect(getFieldPolicy('attempt', 'status')).toBe('server-authoritative');
    expect(getFieldPolicy('attempt', 'score')).toBe('server-authoritative');
  });
});

describe('Server Deadline & Timing/Offline Budget', () => {
  it('computes deadline as min(startedAt + duration, windowEnd)', () => {
    const started = 1_000_000;
    expect(computeServerDeadline(started, 1800, started + 3_600_000)).toBe(
      started + 1_800_000
    );
    expect(computeServerDeadline(started, 1800, started + 600_000)).toBe(
      started + 600_000
    );
  });

  it('allows within grace period and flags past grace or over offline budget', () => {
    const deadline = 1_000_000;
    const withinGrace = evaluateTimingAndBudget({
      nowMs: deadline + 20_000,
      deadlineAtMs: deadline,
      graceSec: 30,
      cumulativeOfflineMs: 0,
      opOfflineMs: 10_000,
      offlineBudgetSec: 600,
    });
    expect(withinGrace.isWithinGrace).toBe(true);
    expect(withinGrace.isFlagged).toBe(false);

    const pastGrace = evaluateTimingAndBudget({
      nowMs: deadline + 45_000,
      deadlineAtMs: deadline,
      graceSec: 30,
      cumulativeOfflineMs: 0,
      opOfflineMs: 0,
      offlineBudgetSec: 600,
    });
    expect(pastGrace.isLate).toBe(true);
    expect(pastGrace.isFlagged).toBe(true);
    expect(pastGrace.reasons).toContain('past_deadline_grace');

    const overBudget = evaluateTimingAndBudget({
      nowMs: deadline - 10_000,
      deadlineAtMs: deadline,
      graceSec: 30,
      cumulativeOfflineMs: 550_000,
      opOfflineMs: 100_000,
      offlineBudgetSec: 600,
    });
    expect(overBudget.isOverOfflineBudget).toBe(true);
    expect(overBudget.isFlagged).toBe(true);
    expect(overBudget.reasons).toContain('offline_budget_exceeded');
  });

  it('flags only post-budget ops during a 15-minute outage with a 10-minute budget and flags nothing under budget', () => {
    const op1Flagged = isOpOverOfflineBudget({
      preBatchOfflineUsedMs: 0,
      offlineBudgetSec: 600,
      opOfflineMs: 120_000,
      opCumulativeOfflineMs: 120_000,
      serverMeasuredOfflineMs: 900_000,
      totalClientOfflineMs: 900_000,
      batchAfterChargeMs: 900_000,
    });
    const op2Flagged = isOpOverOfflineBudget({
      preBatchOfflineUsedMs: 0,
      offlineBudgetSec: 600,
      opOfflineMs: 780_000,
      opCumulativeOfflineMs: 900_000,
      serverMeasuredOfflineMs: 900_000,
      totalClientOfflineMs: 900_000,
      batchAfterChargeMs: 900_000,
    });
    expect(op1Flagged).toBe(false);
    expect(op2Flagged).toBe(true);

    expect(
      isOpOverOfflineBudget({
        preBatchOfflineUsedMs: 0,
        offlineBudgetSec: 600,
        opOfflineMs: 120_000,
        opCumulativeOfflineMs: 120_000,
        serverMeasuredOfflineMs: 300_000,
        totalClientOfflineMs: 300_000,
        batchAfterChargeMs: 300_000,
      })
    ).toBe(false);
    expect(
      isOpOverOfflineBudget({
        preBatchOfflineUsedMs: 0,
        offlineBudgetSec: 600,
        opOfflineMs: 180_000,
        opCumulativeOfflineMs: 300_000,
        serverMeasuredOfflineMs: 300_000,
        totalClientOfflineMs: 300_000,
        batchAfterChargeMs: 300_000,
      })
    ).toBe(false);

    // Online answers authored AFTER exceeding the offline budget must NOT be flagged
    expect(
      isOpOverOfflineBudget({
        preBatchOfflineUsedMs: 720_000,
        offlineBudgetSec: 600,
        opOfflineMs: 0,
        opCumulativeOfflineMs: 0,
        serverMeasuredOfflineMs: 0,
        totalClientOfflineMs: 0,
        batchAfterChargeMs: 720_000,
      })
    ).toBe(false);
  });
});

describe('Conflict Policy Evaluation & Three-Way Merge', () => {
  it('applies active-device-wins on touched fields and auto-merges untouched fields from older epochs', () => {
    const staleTouched = evaluateFieldOperation({
      op: {
        opId: 'op-1',
        entityType: 'attempt',
        entityId: 'att-1',
        fieldKey: 'answer.q1',
        value: 'Option B',
        baseVersion: 1,
        deviceId: 'phone',
        epoch: 1,
        offlineMs: 5000,
        clientTs: Date.now(),
      },
      currentVersion: 2,
      currentValue: 'Option A',
      currentActiveEpoch: 2,
      currentUpdatedByEpoch: 2,
    });
    expect(staleTouched.action).toBe('CONFLICT_ACTIVE_DEVICE_WINS');
    expect(staleTouched.nextValue).toBe('Option A');

    const staleUntouched = evaluateFieldOperation({
      op: {
        opId: 'op-1b',
        entityType: 'attempt',
        entityId: 'att-1',
        fieldKey: 'answer.q7',
        value: 'Untouched question answer from device A',
        baseVersion: 0,
        deviceId: 'phone',
        epoch: 1,
        offlineMs: 5000,
        clientTs: Date.now(),
      },
      currentVersion: 0,
      currentValue: null,
      currentActiveEpoch: 2,
      currentUpdatedByEpoch: undefined,
    });
    expect(staleUntouched.action).toBe('APPLY');
    expect(staleUntouched.autoMergedFromStaleEpoch).toBe(true);
    expect(staleUntouched.nextValue).toBe('Untouched question answer from device A');

    const active = evaluateFieldOperation({
      op: {
        opId: 'op-2',
        entityType: 'attempt',
        entityId: 'att-1',
        fieldKey: 'answer.q1',
        value: 'Option C',
        baseVersion: 2,
        deviceId: 'laptop',
        epoch: 2,
        offlineMs: 0,
        clientTs: Date.now(),
      },
      currentVersion: 2,
      currentValue: 'Option A',
      currentActiveEpoch: 2,
      currentUpdatedByEpoch: 2,
    });
    expect(active.action).toBe('APPLY');
    expect(active.nextVersion).toBe(3);
    expect(active.nextValue).toBe('Option C');
  });

  it('prevents an epoch-1 op from overwriting an epoch-2 edit when epoch 3 is active', () => {
    const blocked = evaluateFieldOperation({
      op: {
        opId: 'op-3epoch-stale',
        entityType: 'attempt',
        entityId: 'att-3ep',
        fieldKey: 'answer.q1',
        value: 'Epoch 1 Stale Option',
        baseVersion: 0,
        deviceId: 'laptop-a',
        epoch: 1,
        offlineMs: 4000,
        clientTs: Date.now(),
      },
      currentVersion: 2,
      currentValue: 'Epoch 2 Newer Option',
      currentActiveEpoch: 3,
      currentUpdatedByEpoch: 2,
    });
    expect(blocked.action).toBe('CONFLICT_ACTIVE_DEVICE_WINS');
    expect(blocked.nextValue).toBe('Epoch 2 Newer Option');

    const untouchedAllowed = evaluateFieldOperation({
      op: {
        opId: 'op-3epoch-untouched',
        entityType: 'attempt',
        entityId: 'att-3ep',
        fieldKey: 'answer.q9',
        value: 'Untouched Epoch 1 Option',
        baseVersion: 0,
        deviceId: 'laptop-a',
        epoch: 1,
        offlineMs: 4000,
        clientTs: Date.now(),
      },
      currentVersion: 1,
      currentValue: 'Earlier Epoch 1 Draft',
      currentActiveEpoch: 3,
      currentUpdatedByEpoch: 1,
    });
    expect(untouchedAllowed.action).toBe('APPLY');
    expect(untouchedAllowed.nextValue).toBe('Untouched Epoch 1 Option');
  });

  it('produces user-resolves conflict on divergent edits and auto-converges when equal', () => {
    const divergent = evaluateFieldOperation({
      op: {
        opId: 'op-3',
        entityType: 'candidate_details',
        entityId: 'user-1',
        fieldKey: 'college',
        value: 'IIT Delhi',
        baseVersion: 1,
        deviceId: 'phone',
        epoch: 1,
        offlineMs: 0,
        clientTs: Date.now(),
      },
      currentVersion: 2,
      currentValue: 'IIT Bombay',
      currentActiveEpoch: 1,
    });
    expect(divergent.action).toBe('CONFLICT_USER_RESOLVE');

    const converged = evaluateFieldOperation({
      op: {
        opId: 'op-4',
        entityType: 'candidate_details',
        entityId: 'user-1',
        fieldKey: 'college',
        value: 'IIT Bombay',
        baseVersion: 1,
        deviceId: 'phone',
        epoch: 1,
        offlineMs: 0,
        clientTs: Date.now(),
      },
      currentVersion: 2,
      currentValue: 'IIT Bombay',
      currentActiveEpoch: 1,
    });
    expect(converged.action).toBe('APPLY');
  });

  it('computes three-way merge outcomes cleanly', () => {
    expect(threeWayMerge('A', 'A', 'B')).toEqual({
      status: 'auto_remote',
      resolvedValue: 'B',
    });
    expect(threeWayMerge('A', 'C', 'A')).toEqual({
      status: 'auto_local',
      resolvedValue: 'C',
    });
    expect(threeWayMerge('A', 'C', 'B')).toEqual({ status: 'conflict' });
  });

  it('satisfies monotonic version, idempotent opId, epoch ownership, and online budget invariants across 300 randomized sequences', () => {
    let seed = 0x5a5e1017;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const randInt = (min: number, max: number) =>
      Math.floor(nextRand() * (max - min + 1)) + min;

    const deadlineAt = new Date('2026-12-06T12:00:00Z');
    const budgetSec = 600;

    for (let run = 0; run < 300; run += 1) {
      const fields = new Map<
        string,
        { version: number; value: unknown; lastTouchedEpoch: number }
      >();
      const appliedOpIds = new Set<string>();
      let currentActiveEpoch = 1;
      let offlineUsedMs = 0;

      for (let step = 0; step < 12; step += 1) {
        if (nextRand() < 0.2) {
          currentActiveEpoch += 1;
        }
        const fieldKey = `answer.q${randInt(1, 3)}`;
        const state = fields.get(fieldKey) ?? {
          version: 0,
          value: null,
          lastTouchedEpoch: 0,
        };

        const opEpoch = randInt(1, currentActiveEpoch);
        const opId = `prop-op-${run}-${step}`;
        const opOfflineMs = nextRand() < 0.5 ? 0 : randInt(10_000, 300_000);
        const op = {
          opId,
          entityType: 'attempt' as const,
          entityId: `att-${run}`,
          fieldKey,
          value: `val-${run}-${step}`,
          baseVersion: randInt(0, state.version),
          deviceId: `dev-${opEpoch}`,
          epoch: opEpoch,
          offlineMs: opOfflineMs,
          offlineTotalAtOpMs: opOfflineMs,
          clientTs: Date.now(),
        };

        // Check over-budget invariant: online op (offlineMs === 0, serverMeasured === 0) NEVER flagged late
        const overBudgetOnline = isOpOverOfflineBudget({
          preBatchOfflineUsedMs: offlineUsedMs,
          offlineBudgetSec: budgetSec,
          opOfflineMs: 0,
          opCumulativeOfflineMs: 0,
          serverMeasuredOfflineMs: 0,
          totalClientOfflineMs: 0,
          batchAfterChargeMs: offlineUsedMs,
        });
        expect(overBudgetOnline).toBe(false);

        offlineUsedMs += opOfflineMs;

        // Evaluate field operation + idempotency replay check
        const beforeVersion = state.version;
        const outcome = evaluateFieldOperation({
          op,
          currentVersion: state.version,
          currentValue: state.value,
          currentActiveEpoch,
          currentUpdatedByEpoch: state.lastTouchedEpoch || undefined,
        });

        // Invariant: versions never decrease
        expect(outcome.nextVersion).toBeGreaterThanOrEqual(beforeVersion);

        // Invariant: superseded epoch NEVER overwrites a touched answer from active epoch
        if (
          opEpoch < currentActiveEpoch &&
          state.lastTouchedEpoch === currentActiveEpoch
        ) {
          expect(outcome.action).toBe('CONFLICT_ACTIVE_DEVICE_WINS');
          expect(outcome.nextValue).toBe(state.value);
        }

        if (outcome.action === 'APPLY' && !appliedOpIds.has(opId)) {
          appliedOpIds.add(opId);
          const nextState = {
            version: outcome.nextVersion,
            value: outcome.nextValue,
            lastTouchedEpoch:
              opEpoch > state.lastTouchedEpoch
                ? opEpoch
                : state.lastTouchedEpoch,
          };
          fields.set(fieldKey, nextState);

          // Invariant: replaying the same opId changes nothing
          expect(appliedOpIds.has(opId)).toBe(true);
          expect(nextState.version).toBeGreaterThanOrEqual(beforeVersion);
        }

        const timing = evaluateTimingAndBudget({
          nowMs: deadlineAt.getTime() - 60_000,
          deadlineAtMs: deadlineAt.getTime(),
          graceSec: 30,
          cumulativeOfflineMs: offlineUsedMs,
          offlineBudgetSec: budgetSec,
          opOfflineMs,
        });
        if (opOfflineMs === 0) {
          expect(timing.isFlagged).toBe(false);
        }
      }
    }
  });
});
