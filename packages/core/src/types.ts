/** What a policy can decide about a tool call. */
export const DECISIONS = ['allow', 'deny', 'require_approval', 'redact'] as const;
export type Decision = (typeof DECISIONS)[number];

/** Final outcome of a tool call, after policy, approval, execution and scanning. */
export const OUTCOMES = [
  'allowed',
  'redacted',
  'approved',
  'denied',
  'rejected',
  'timed_out',
  'blocked',
  'error',
] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** Outcomes where the agent's request was stopped before or after execution. */
export const STOPPED_OUTCOMES: ReadonlySet<Outcome> = new Set(['denied', 'rejected', 'timed_out', 'blocked']);

/** Lifecycle of a call while it is in flight. */
export type CallStatus = 'evaluating' | 'held' | 'running' | 'done';

/** One fixed five-step risk ramp used everywhere: feed, replay, report. */
export type RiskLevel = 0 | 1 | 2 | 3 | 4;
export const RISK_LABELS = ['None', 'Low', 'Elevated', 'High', 'Critical'] as const;

export const REDACT_CATEGORIES = ['secrets', 'pii', 'email', 'phone', 'card', 'ssn'] as const;
export type RedactCategory = (typeof REDACT_CATEGORIES)[number];

export type Severity = 'low' | 'medium' | 'high';
export const SEVERITY_RANK: Record<Severity, number> = { low: 1, medium: 2, high: 3 };

/** A tool call as Proctor sees it. `server.tool` is the canonical name policies match against. */
export interface ToolCall {
  id: string;
  sessionId: string;
  agentId: string;
  server: string;
  tool: string;
  args: Record<string, unknown>;
  receivedAt: string;
}

export function toolKey(call: { server: string; tool: string }): string {
  return `${call.server}.${call.tool}`;
}

export interface JudgeVerdict {
  answer: 'yes' | 'no';
  rationale: string;
  model: string;
  latencyMs: number;
}

export type TraceResult = 'matched' | 'no_match' | 'judge_no' | 'judge_unavailable' | 'disabled';

export interface RuleTraceStep {
  ruleId: string;
  result: TraceResult;
  detail?: string;
}

/** The policy engine's answer, with enough context to explain itself. */
export interface PolicyVerdict {
  decision: Decision;
  /** `null` when no rule matched and the policy default applied. */
  ruleId: string | null;
  risk: RiskLevel;
  reason: string;
  redact: RedactCategory[];
  approvalTimeoutMs: number;
  trace: RuleTraceStep[];
  judge?: JudgeVerdict;
}

export interface Finding {
  detector: 'secret' | 'pii' | 'injection';
  kind: string;
  severity: Severity;
  /** Safe-to-store excerpt: secrets inside it are always masked. */
  excerpt: string;
  /** Where in the payload it was found, e.g. `content[0].text` or `args.sql`. */
  location: string;
}
