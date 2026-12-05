import type { ConflictPolicy, EntityType } from './types.js';

export interface FieldPolicyRule {
  entityType: EntityType;
  prefix?: string;
  exactKey?: string;
  policy: ConflictPolicy;
  label: string;
}

/**
 * Single authoritative registry shared by client and server.
 * Prevents client and server from ever disagreeing on conflict semantics.
 */
export const FIELD_POLICY_REGISTRY: FieldPolicyRule[] = [
  // Candidate UI preference that syncs cleanly across devices without triggering conflict dialogs
  {
    entityType: 'candidate_details',
    exactKey: 'homeFilter',
    policy: 'active-device-wins',
    label: 'Assessment list filter',
  },
  // Candidate profile / pre-test confirmation details
  {
    entityType: 'candidate_details',
    prefix: '',
    policy: 'user-resolves',
    label: 'Candidate details',
  },
  // Recruiter test builder question ordering unions non-deleted questions safely
  {
    entityType: 'test_draft',
    exactKey: 'questionOrder',
    policy: 'active-device-wins',
    label: 'Question ordering',
  },
  // Recruiter test builder drafts
  {
    entityType: 'test_draft',
    prefix: '',
    policy: 'user-resolves',
    label: 'Test builder draft',
  },
  // Attempt answers & question flags
  {
    entityType: 'attempt',
    prefix: 'answer.',
    policy: 'active-device-wins',
    label: 'Assessment answer',
  },
  {
    entityType: 'attempt',
    prefix: 'flag.',
    policy: 'active-device-wins',
    label: 'Question review flag',
  },
  // Server-authoritative attempt & test metadata
  {
    entityType: 'attempt',
    exactKey: 'deadline_at',
    policy: 'server-authoritative',
    label: 'Attempt deadline',
  },
  {
    entityType: 'attempt',
    exactKey: 'status',
    policy: 'server-authoritative',
    label: 'Attempt status',
  },
  {
    entityType: 'attempt',
    exactKey: 'score',
    policy: 'server-authoritative',
    label: 'Attempt score',
  },
];

export function getFieldPolicy(
  entityType: EntityType,
  fieldKey: string
): ConflictPolicy {
  for (const rule of FIELD_POLICY_REGISTRY) {
    if (rule.entityType !== entityType) continue;
    if (rule.exactKey !== undefined && rule.exactKey === fieldKey) {
      return rule.policy;
    }
    if (rule.prefix !== undefined && fieldKey.startsWith(rule.prefix)) {
      return rule.policy;
    }
  }
  return 'server-authoritative';
}

export function getFieldLabel(entityType: EntityType, fieldKey: string): string {
  if (entityType === 'candidate_details') {
    const labels: Record<string, string> = {
      name: 'Full name',
      college: 'College / University',
      branch: 'Branch / Specialization',
      homeFilter: 'Assessment list filter',
    };
    return labels[fieldKey] ?? fieldKey;
  }
  if (entityType === 'test_draft') {
    const draftLabels: Record<string, string> = {
      title: 'Assessment title',
      roleTag: 'Role tag',
      description: 'Assessment description',
      instructions: 'Candidate instructions',
      durationMin: 'Assessment duration',
      passingPercent: 'Passing percentage',
      offlineBudgetMin: 'Offline budget',
      graceSec: 'In-flight grace period',
      windowDays: 'Availability window',
      questions: 'Question list',
    };
    if (draftLabels[fieldKey]) return draftLabels[fieldKey];
    if (fieldKey.startsWith('question.')) return 'Question item';
    return `Test draft (${fieldKey})`;
  }
  if (fieldKey.startsWith('answer.')) {
    return 'Question answer';
  }
  if (fieldKey.startsWith('flag.')) {
    return 'Question flag';
  }
  return fieldKey;
}
