/**
 * The HTTP API's wire types, shared with the dashboard (type-only import).
 * Kept free of imports so the dashboard can compile against it without the server's dependencies.
 */

export type Decision = 'allow' | 'deny' | 'require_approval' | 'redact';
export type Outcome = 'allowed' | 'redacted' | 'approved' | 'denied' | 'rejected' | 'timed_out' | 'blocked' | 'error';
export type CallStatus = 'evaluating' | 'held' | 'running' | 'done';
export type RiskLevel = 0 | 1 | 2 | 3 | 4;
export type Severity = 'low' | 'medium' | 'high';

export interface FindingView {
  detector: 'secret' | 'pii' | 'injection';
  kind: string;
  severity: Severity;
  excerpt: string;
  location: string;
}

export interface TraceStepView {
  ruleId: string;
  result: 'matched' | 'no_match' | 'judge_no' | 'judge_unavailable' | 'disabled';
  detail?: string;
}

export interface JudgeView {
  answer: 'yes' | 'no';
  rationale: string;
  model: string;
  latencyMs: number;
}

export interface ApprovalView {
  expiresAt: string;
  by: string | null;
  note: string | null;
  resolvedAt: string | null;
}

export interface CallSummary {
  id: string;
  sessionId: string;
  agentId: string;
  agentName: string;
  server: string;
  tool: string;
  toolKey: string;
  argsPreview: string;
  status: CallStatus;
  decision: Decision | null;
  ruleId: string | null;
  risk: RiskLevel;
  reason: string | null;
  outcome: Outcome | null;
  findings: number;
  receivedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  approval: ApprovalView | null;
}

export interface LedgerEntryView {
  seq: number;
  ts: string;
  type: string;
  sessionId: string | null;
  agentId: string | null;
  callId: string | null;
  payload: unknown;
  prevHash: string;
  hash: string;
}

export interface CallDetail extends CallSummary {
  args: unknown;
  trace: TraceStepView[];
  judge: JudgeView | null;
  findingsList: FindingView[];
  responsePreview: string | null;
  isError: boolean;
  upstreamMs: number | null;
  ledger: LedgerEntryView[];
}

export interface SessionSummary {
  id: string;
  agentId: string;
  agentName: string;
  client: string | null;
  transport: string;
  startedAt: string;
  lastSeenAt: string;
  calls: number;
  stopped: number;
  held: number;
}

export interface SessionDetail extends SessionSummary {
  calls_: CallSummary[];
}

export interface VerificationView {
  at: string;
  ok: boolean;
  checked: number;
  headSeq: number;
  headHash: string;
  message: string;
  firstBad?: { seq: number; reason: string; expected: string; actual: string };
}

export interface LedgerStatus {
  headSeq: number;
  headHash: string;
  hmac: boolean;
  lastVerified: VerificationView | null;
}

export interface UpstreamStatus {
  name: string;
  transport: 'stdio' | 'http';
  status: 'connecting' | 'connected' | 'error' | 'disabled';
  tools: string[];
  error: string | null;
  connectedAt: string | null;
}

export interface PolicyIssueView {
  path: string;
  message: string;
}

export interface PolicyRuleView {
  id: string;
  description: string | null;
  decision: Decision;
  risk: RiskLevel;
  enabled: boolean;
  tools: string[];
  agents: string[];
  conditions: string[];
  judge: string | null;
  hits24h: number;
}

export interface PolicyStatus {
  name: string;
  hash: string;
  source: string;
  loadedAt: string;
  defaultDecision: Decision;
  approvalTimeoutMs: number;
  scanner: { secrets: string; pii: string; injection: string; injectionThreshold: Severity };
  rules: PolicyRuleView[];
  issues: PolicyIssueView[];
  yaml: string;
}

export interface AgentStatus {
  id: string;
  name: string;
  lastSeenAt: string | null;
  calls24h: number;
}

export interface SeriesPoint {
  t: string;
  allowed: number;
  stopped: number;
  held: number;
}

export type OutcomeTotals = Record<Outcome, number> & { calls: number };

export interface Overview {
  generatedAt: string;
  window: { from: string; to: string };
  totals: OutcomeTotals;
  heldNow: number;
  findings: number;
  series: SeriesPoint[];
  ledger: LedgerStatus;
  upstreams: UpstreamStatus[];
  agents: AgentStatus[];
  policy: { name: string; hash: string; rules: number; issues: number };
  judge: { enabled: boolean; model: string | null };
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface Me {
  name: string;
  expiresAt: string;
}

export interface DryRunResult {
  decision: Decision;
  ruleId: string | null;
  risk: RiskLevel;
  reason: string;
  trace: TraceStepView[];
  toolKnown: boolean;
}

/** Messages on the /api/events stream. */
export type ServerEvent =
  | { type: 'call'; call: CallSummary }
  | { type: 'ledger'; headSeq: number; headHash: string }
  | { type: 'verified'; verification: VerificationView }
  | { type: 'upstream'; upstream: UpstreamStatus }
  | { type: 'policy'; policy: { name: string; hash: string; rules: number; issues: number } }
  | { type: 'session'; session: SessionSummary };
