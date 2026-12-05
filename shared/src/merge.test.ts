import { describe, expect, it } from 'vitest';
import {
  computeServerDeadline,
  evaluateFieldOperation,
  evaluateTimingAndBudget,
  getFieldPolicy,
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
});
