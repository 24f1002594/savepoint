export type Role = 'CANDIDATE' | 'RECRUITER';

export type ConflictPolicy =
  | 'user-resolves'
  | 'active-device-wins'
  | 'server-authoritative';

export type EntityType = 'attempt' | 'candidate_details' | 'test_draft';

export type AttemptStatus =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'SUBMITTED'
  | 'EXPIRED'
  | 'ENDED_BY_RECRUITER';

export type TestStatus = 'DRAFT' | 'PUBLISHED' | 'ENDED';

export type QuestionType =
  | 'MCQ'
  | 'SINGLE_CHOICE'
  | 'MULTI_CHOICE'
  | 'INTEGER'
  | 'SHORT_TEXT';

export type QuestionDifficulty = 'EASY' | 'MEDIUM' | 'HARD';

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export type AttemptEventType =
  | 'STARTED'
  | 'OFFLINE_START'
  | 'OFFLINE_END'
  | 'TAKEOVER'
  | 'LATE_ANSWER_FLAGGED'
  | 'EXTENDED'
  | 'ENDED'
  | 'EXPIRED'
  | 'SUBMITTED'
  | 'FLAG_OVERRIDE'
  | 'MANUAL_GRADED';

export type RevalidationResult =
  | 'ok'
  | 'deadline_changed'
  | 'attempt_closed'
  | 'superseded'
  | 'test_unavailable';

export interface SyncOp {
  opId: string;
  entityType: EntityType;
  entityId: string;
  fieldKey: string;
  value?: unknown;
  baseVersion: number;
  deviceId: string;
  epoch: number;
  offlineMs: number;
  /** Running cumulative offline duration (ms) in this outage up to when this op was authored. */
  offlineTotalAtOpMs?: number;
  clientTs: number;
}

export interface OpBatchResult {
  opId: string;
  entityType: EntityType;
  entityId: string;
  fieldKey: string;
  status: 'APPLIED' | 'CONFLICT' | 'REJECTED' | 'DUPLICATE';
  appliedVersion: number;
  serverValue?: unknown;
  policy?: ConflictPolicy;
  conflictId?: string;
  flagged?: boolean;
  reason?: string;
}

export interface SnapshotUiState {
  route: string;
  scrollY: number;
  focusedField?: string;
  cursorStart?: number;
  cursorEnd?: number;
  navigatorOpen?: boolean;
  activeTab?: string;
  viewStyle?: 'paged' | 'list';
}

export interface SnapshotTransientState {
  testTitle?: string;
  totalQuestions?: number;
  questionIndex?: number;
  flaggedCount?: number;
  unsavedCount?: number;
  unsavedDrafts?: Record<string, unknown>;
  flaggedQuestionIds?: string[];
  offlineUsedMs?: number;
  clockOffsetMs?: number;
  sessionEpoch?: number;
}

export interface SessionSnapshotPayload {
  id?: string;
  userId: string;
  deviceId: string;
  deviceLabel?: string;
  workflow: 'attempt' | 'test_builder' | 'pre_test';
  entityId: string;
  step: number;
  uiState: SnapshotUiState;
  transient: SnapshotTransientState;
  updatedAt: string;
}

export interface ConflictRecordDTO {
  id: string;
  entityType: EntityType;
  entityId: string;
  fieldKey: string;
  policy: ConflictPolicy;
  baseValue: unknown;
  serverValue: unknown;
  clientValue: unknown;
  resolvedValue?: unknown;
  resolution:
    | 'PENDING'
    | 'CLIENT_CHOSEN'
    | 'SERVER_CHOSEN'
    | 'ACTIVE_DEVICE_WINS'
    | 'SERVER_AUTHORITATIVE';
  deviceId: string;
  epoch: number;
  explanation?: string;
  createdAt: string;
}

export interface RevalidationResponse {
  result: RevalidationResult;
  message: string;
  attemptStatus?: AttemptStatus;
  deadlineAt?: string;
  activeDeviceId?: string;
  activeDeviceLabel?: string;
  sessionEpoch?: number;
  savedAnswersCount?: number;
  endedAt?: string;
}
