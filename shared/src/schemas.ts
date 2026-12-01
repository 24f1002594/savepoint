import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  deviceId: z.string().min(1),
  deviceLabel: z.string().optional(),
});

export const registerSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  name: z.string().min(2, 'Enter your full name'),
  // Public signup is strictly restricted to CANDIDATE accounts
  college: z.string().optional(),
  branch: z.string().optional(),
  deviceId: z.string().min(1),
  deviceLabel: z.string().optional(),
});

export const flagOverrideSchema = z.object({
  override: z.enum(['INCLUDED', 'EXCLUDED']),
});

export const manualGradeSchema = z.object({
  score: z.number().int().min(0),
  note: z.string().max(1000).optional(),
});

export const demoLoginSchema = z.object({
  role: z.enum(['CANDIDATE', 'RECRUITER']),
  deviceId: z.string().min(1),
  deviceLabel: z.string().optional(),
});

export const syncOpSchema = z.object({
  opId: z.string().min(1),
  entityType: z.enum(['attempt', 'candidate_details', 'test_draft']),
  entityId: z.string().min(1),
  fieldKey: z.string().min(1),
  value: z.unknown(),
  baseVersion: z.number().int().min(0),
  deviceId: z.string().min(1),
  epoch: z.number().int().min(1),
  offlineMs: z.number().min(0),
  clientTs: z.number(),
});

export const opsBatchSchema = z.object({
  ops: z.array(syncOpSchema).min(1).max(200),
});

export const snapshotPutSchema = z.object({
  deviceId: z.string().min(1),
  deviceLabel: z.string().optional(),
  workflow: z.enum(['attempt', 'test_builder', 'pre_test']),
  entityId: z.string().min(1),
  step: z.number().int().min(0),
  uiState: z.object({
    route: z.string(),
    scrollY: z.number(),
    focusedField: z.string().optional(),
    cursorStart: z.number().optional(),
    cursorEnd: z.number().optional(),
    navigatorOpen: z.boolean().optional(),
    activeTab: z.string().optional(),
  }),
  transient: z.record(z.unknown()),
});

export const resolveConflictSchema = z.object({
  choice: z.enum(['CLIENT', 'SERVER', 'CUSTOM']),
  customValue: z.unknown().optional(),
});

export const createTestSchema = z.object({
  title: z.string().min(3, 'Title must be at least 3 characters'),
  roleTag: z.string().min(2, 'Role tag is required'),
  description: z.string().min(5, 'Description is required'),
  durationSec: z.number().int().min(60).max(14400),
  windowStart: z.string().datetime(),
  windowEnd: z.string().datetime(),
  offlineBudgetSec: z.number().int().min(0).max(7200).default(600),
  graceSec: z.number().int().min(0).max(300).default(30),
  questions: z
    .array(
      z.object({
        id: z.string().optional(),
        type: z.enum(['MCQ', 'SHORT_TEXT']),
        prompt: z.string().min(3),
        options: z.array(z.string().min(1)).optional(),
        correctOption: z.string().optional(),
        marks: z.number().int().min(1).max(100).default(1),
      })
    )
    .min(1),
});

export const extendTestSchema = z.object({
  addMinutes: z.number().int().min(1).max(240),
});
