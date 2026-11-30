import { z } from 'zod';
import { DECISIONS, REDACT_CATEGORIES } from '../types.js';
import { DURATION_RE } from '../util.js';

const Duration = z.union([
  z.number().int().nonnegative(),
  z.string().regex(DURATION_RE, 'Use a duration like 30s, 2m or 1h'),
]);

const Scalar = z.union([z.string(), z.number(), z.boolean()]);

export const ConditionObjectSchema = z
  .object({
    equals: Scalar.optional(),
    not_equals: Scalar.optional(),
    matches: z.string().optional(),
    not_matches: z.string().optional(),
    contains: z.string().optional(),
    starts_with: z.string().optional(),
    ends_with: z.string().optional(),
    in: z.array(Scalar).optional(),
    not_in: z.array(Scalar).optional(),
    exists: z.boolean().optional(),
    gt: z.number().optional(),
    gte: z.number().optional(),
    lt: z.number().optional(),
    lte: z.number().optional(),
    contains_secret: z.boolean().optional(),
  })
  .strict()
  .refine((c) => Object.keys(c).length > 0, 'A condition needs at least one operator');

/** A bare scalar is shorthand for `{ equals: value }`. */
export const ConditionSchema = z.union([Scalar, ConditionObjectSchema]);

const StringOrList = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]);

export const RuleSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9][a-z0-9._-]*$/, 'Rule ids are lowercase slugs, like sql-drop-truncate'),
    description: z.string().optional(),
    enabled: z.boolean().default(true),
    match: z
      .object({
        tool: StringOrList.optional(),
        agent: StringOrList.optional(),
        args: z.record(z.string(), ConditionSchema).optional(),
        rate: z.object({ max: z.number().int().positive(), window: Duration }).strict().optional(),
      })
      .strict()
      .prefault({}),
    decision: z.enum(DECISIONS),
    risk: z.number().int().min(0).max(4).optional(),
    reason: z.string().optional(),
    redact: z.array(z.enum(REDACT_CATEGORIES)).optional(),
    judge: z
      .object({
        question: z.string().min(8, 'Ask the judge a full question'),
        on_unavailable: z.enum(DECISIONS).default('require_approval'),
      })
      .strict()
      .optional(),
    approval: z.object({ timeout: Duration.optional() }).strict().optional(),
  })
  .strict();

export const ScannerSchema = z
  .object({
    secrets: z.enum(['redact', 'block', 'off']).default('redact'),
    pii: z.enum(['redact', 'flag', 'off']).default('flag'),
    injection: z.enum(['block', 'flag', 'off']).default('block'),
    injection_threshold: z.enum(['low', 'medium', 'high']).default('medium'),
  })
  .strict();

export const PolicySchema = z
  .object({
    version: z.literal(1),
    name: z.string().optional(),
    description: z.string().optional(),
    defaults: z
      .object({
        decision: z.enum(DECISIONS).default('deny'),
        reason: z.string().optional(),
        approval_timeout: Duration.default('2m'),
      })
      .strict()
      .prefault({}),
    scanner: ScannerSchema.prefault({}),
    rules: z.array(RuleSchema).default([]),
  })
  .strict();

export type PolicyRule = z.infer<typeof RuleSchema>;
export type Policy = z.infer<typeof PolicySchema>;
export type Condition = z.infer<typeof ConditionSchema>;
export type ConditionObject = z.infer<typeof ConditionObjectSchema>;
