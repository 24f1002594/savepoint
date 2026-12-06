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
  offlineTotalAtOpMs: z.number().min(0).optional(),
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
    viewStyle: z.enum(['paged', 'list']).optional(),
  }),
  transient: z.record(z.unknown()),
});

export const resolveConflictSchema = z.object({
  choice: z.enum(['CLIENT', 'SERVER', 'CUSTOM']),
  customValue: z.unknown().optional(),
});

export const questionInputSchema = z
  .object({
    id: z.string().optional(),
    type: z.enum([
      'MCQ',
      'SINGLE_CHOICE',
      'MULTI_CHOICE',
      'INTEGER',
      'SHORT_TEXT',
    ]),
    difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).default('MEDIUM'),
    prompt: z.string().min(3, 'Question prompt must be at least 3 characters'),
    options: z.array(z.string().min(1, 'Option cannot be empty')).optional(),
    allowMultiple: z.boolean().optional(),
    correctOption: z.string().optional(),
    correctOptions: z.array(z.string()).optional(),
    correctInteger: z.number().int().nullable().optional(),
    explanation: z.string().max(2000).optional(),
    minWords: z.number().int().min(0).max(2000).nullable().optional(),
    maxWords: z.number().int().min(1).max(5000).nullable().optional(),
    imageId: z.string().nullable().optional(),
    imageAlt: z.string().max(300).nullable().optional(),
    marks: z.number().int().min(1, 'Marks must be at least 1').max(100).default(1),
  })
  .superRefine((q, ctx) => {
    const isMulti = q.type === 'MULTI_CHOICE' || (q.type === 'MCQ' && q.allowMultiple);
    const isSingle = q.type === 'SINGLE_CHOICE' || (q.type === 'MCQ' && !q.allowMultiple);
    if (isSingle || isMulti) {
      if (!q.options || q.options.length < 4) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Choice questions require at least 4 answer options',
        });
      }
    }
    if (isSingle && q.options && q.options.length >= 4) {
      if (!q.correctOption || !q.options.includes(q.correctOption)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Single choice / MCQ requires selecting a valid correct option',
        });
      }
    }
    if (isMulti && q.options && q.options.length >= 4) {
      const selected = q.correctOptions ?? [];
      if (selected.length < 1 || selected.some((s) => !q.options!.includes(s))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Multi-select MCQ requires at least 1 valid correct option',
        });
      }
    }
    if (q.type === 'INTEGER') {
      if (q.correctInteger === null || q.correctInteger === undefined || !Number.isInteger(q.correctInteger)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Integer question requires a valid whole number answer',
        });
      }
    }
    if (q.type === 'SHORT_TEXT' && q.minWords != null && q.maxWords != null && q.minWords > q.maxWords) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Minimum word limit cannot exceed maximum word limit',
      });
    }
  });

export const createTestSchema = z
  .object({
    title: z.string().min(3, 'Title must be at least 3 characters'),
    roleTag: z.string().min(2, 'Role tag is required'),
    description: z.string().min(5, 'Description is required'),
    instructions: z.string().max(4000).optional(),
    coverTone: z.string().optional(),
    durationSec: z
      .number()
      .int()
      .min(1800, 'Minimum assessment duration is 30 minutes')
      .max(14400),
    passingPercent: z.number().int().min(1).max(100).default(60),
    windowStart: z.string().datetime(),
    windowEnd: z.string().datetime(),
    offlineBudgetSec: z.number().int().min(0).max(7200).default(600),
    graceSec: z.number().int().min(0).max(300).default(30),
    maxAttempts: z.number().int().min(1).max(10).default(1),
    publish: z.boolean().optional(),
    questions: z.array(questionInputSchema).min(1, 'At least 1 question is required'),
  })
  .superRefine((data, ctx) => {
    if (new Date(data.windowEnd).getTime() <= new Date(data.windowStart).getTime()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Availability window end must be after start time',
      });
    }
    if (data.publish && data.questions.length < 15) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Assessment must contain at least 15 questions before publishing',
      });
    }
  });

export const extendTestSchema = z.object({
  addMinutes: z.number().int().min(1).max(240),
});
