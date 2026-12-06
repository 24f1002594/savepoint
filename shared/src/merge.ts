import { getFieldPolicy } from './registry.js';
import type { ConflictPolicy, SyncOp } from './types.js';

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;

  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, idx) => deepEqual(item, b[idx]));
  }

  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;

  return keysA.every(
    (k) => Object.prototype.hasOwnProperty.call(objB, k) && deepEqual(objA[k], objB[k])
  );
}

/**
 * Server-authoritative deadline calculation:
 * deadline = min(startedAt + duration, testWindowEnd)
 */
export function computeServerDeadline(
  startedAtMs: number,
  durationSec: number,
  windowEndMs: number
): number {
  const durationDeadline = startedAtMs + durationSec * 1000;
  return Math.min(durationDeadline, windowEndMs);
}

export interface TimingBudgetInput {
  nowMs: number;
  deadlineAtMs: number;
  graceSec: number;
  cumulativeOfflineMs: number;
  opOfflineMs: number;
  offlineBudgetSec: number;
}

export interface TimingBudgetResult {
  isPastDeadline: boolean;
  isWithinGrace: boolean;
  isLate: boolean;
  isOverOfflineBudget: boolean;
  isFlagged: boolean;
  nextCumulativeOfflineMs: number;
  reasons: string[];
}

export function evaluateTimingAndBudget(
  input: TimingBudgetInput
): TimingBudgetResult {
  const graceCutoffMs = input.deadlineAtMs + input.graceSec * 1000;
  const isPastDeadline = input.nowMs > input.deadlineAtMs;
  const isWithinGrace = isPastDeadline && input.nowMs <= graceCutoffMs;
  const isLate = input.nowMs > graceCutoffMs;

  const nextCumulativeOfflineMs =
    input.cumulativeOfflineMs + Math.max(0, input.opOfflineMs);
  const budgetMs = input.offlineBudgetSec * 1000;
  const isOverOfflineBudget =
    input.opOfflineMs > 0 && nextCumulativeOfflineMs > budgetMs;

  const reasons: string[] = [];
  if (isLate) reasons.push('past_deadline_grace');
  if (isOverOfflineBudget) reasons.push('offline_budget_exceeded');

  return {
    isPastDeadline,
    isWithinGrace,
    isLate,
    isOverOfflineBudget,
    isFlagged: reasons.length > 0,
    nextCumulativeOfflineMs,
    reasons,
  };
}

/**
 * Evaluates whether an individual operation in a reconnect batch should be flagged
 * as exceeding the offline allowance, preserving early within-budget answers while
 * flagging post-budget edits and resisting client underreporting.
 */
export function isOpOverOfflineBudget(params: {
  preBatchOfflineUsedMs: number;
  offlineBudgetSec: number;
  opOfflineMs: number;
  opCumulativeOfflineMs: number;
  serverMeasuredOfflineMs: number;
  totalClientOfflineMs: number;
  batchAfterChargeMs: number;
}): boolean {
  const budgetMs = params.offlineBudgetSec * 1000;
  const clientUnderreported =
    params.serverMeasuredOfflineMs > 25_000 &&
    params.totalClientOfflineMs < params.serverMeasuredOfflineMs * 0.85;
  if (clientUnderreported) {
    return params.batchAfterChargeMs > budgetMs;
  }
  const effectiveAtOp = params.preBatchOfflineUsedMs + params.opCumulativeOfflineMs;
  const hasOfflineActivity =
    params.opOfflineMs > 0 ||
    params.serverMeasuredOfflineMs > 0 ||
    params.preBatchOfflineUsedMs > budgetMs;
  return hasOfflineActivity && effectiveAtOp > budgetMs;
}

export interface FieldEvaluationInput {
  op: SyncOp;
  currentVersion: number;
  currentValue: unknown;
  currentActiveEpoch: number;
  currentActiveDeviceId?: string;
  currentUpdatedByEpoch?: number;
}

export interface FieldEvaluationOutcome {
  action: 'APPLY' | 'CONFLICT_USER_RESOLVE' | 'CONFLICT_ACTIVE_DEVICE_WINS' | 'REJECT_SERVER_AUTH';
  policy: ConflictPolicy;
  nextVersion: number;
  nextValue: unknown;
  autoMergedFromStaleEpoch?: boolean;
  reason?: string;
}

export function evaluateFieldOperation(
  input: FieldEvaluationInput
): FieldEvaluationOutcome {
  const {
    op,
    currentVersion,
    currentValue,
    currentActiveEpoch,
    currentUpdatedByEpoch,
  } = input;
  const policy = getFieldPolicy(op.entityType, op.fieldKey);

  if (policy === 'server-authoritative') {
    return {
      action: 'REJECT_SERVER_AUTH',
      policy,
      nextVersion: currentVersion,
      nextValue: currentValue,
      reason: 'This field is controlled by the server.',
    };
  }

  if (policy === 'active-device-wins') {
    if (op.epoch < currentActiveEpoch) {
      // Auto-merge only when NO epoch strictly newer than op.epoch has modified this field.
      const untouchedByNewerEpoch =
        currentVersion === 0 ||
        currentUpdatedByEpoch === undefined ||
        currentUpdatedByEpoch <= op.epoch;

      if (untouchedByNewerEpoch) {
        return {
          action: 'APPLY',
          policy,
          nextVersion: currentVersion + 1,
          nextValue: op.value,
          autoMergedFromStaleEpoch: true,
          reason: `Automatically merged untouched field from earlier session (epoch ${op.epoch}).`,
        };
      }

      const blockingEpoch = currentUpdatedByEpoch ?? currentActiveEpoch;
      // Newer epoch already edited this field -> active/newer device wins.
      return {
        action: 'CONFLICT_ACTIVE_DEVICE_WINS',
        policy,
        nextVersion: currentVersion,
        nextValue: currentValue,
        reason: `Submitted from an older session (epoch ${op.epoch}); newer session epoch ${blockingEpoch} answer takes precedence.`,
      };
    }

    // Active device wins — increment version cleanly.
    return {
      action: 'APPLY',
      policy,
      nextVersion: currentVersion + 1,
      nextValue: op.value,
    };
  }

  // Policy: user-resolves
  if (op.baseVersion === currentVersion) {
    return {
      action: 'APPLY',
      policy,
      nextVersion: currentVersion + 1,
      nextValue: op.value,
    };
  }

  // Version mismatch, but values converge identically — auto-resolve cleanly.
  if (deepEqual(op.value, currentValue)) {
    return {
      action: 'APPLY',
      policy,
      nextVersion: currentVersion,
      nextValue: currentValue,
    };
  }

  return {
    action: 'CONFLICT_USER_RESOLVE',
    policy,
    nextVersion: currentVersion,
    nextValue: currentValue,
    reason: 'Edited on another device since your last sync. Choose which version to keep.',
  };
}

export interface ThreeWayResult {
  status: 'identical' | 'auto_local' | 'auto_remote' | 'conflict';
  resolvedValue?: unknown;
}

export function threeWayMerge(
  base: unknown,
  local: unknown,
  remote: unknown
): ThreeWayResult {
  if (deepEqual(local, remote)) {
    return { status: 'identical', resolvedValue: local };
  }
  if (deepEqual(base, local)) {
    return { status: 'auto_remote', resolvedValue: remote };
  }
  if (deepEqual(base, remote)) {
    return { status: 'auto_local', resolvedValue: local };
  }
  return { status: 'conflict' };
}
