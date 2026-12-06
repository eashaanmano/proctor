/** Shape of `/api/report?format=json`, mirrored from @proctor/core's EvidenceData. */
import type { Outcome, OutcomeTotals, RiskLevel } from '@api-types';

export interface EvidenceData {
  generatedAt: string;
  period: { from: string; to: string };
  policy: { name: string; hash: string; rules: number; defaultDecision: string };
  ledger: {
    ok: boolean;
    checked: number;
    headSeq: number;
    headHash: string;
    hmac: boolean;
    firstBad?: { seq: number; reason: string; expected: string; actual: string };
  };
  totals: OutcomeTotals;
  agents: Array<{ agentId: string; name: string; calls: number; stopped: number; held: number }>;
  approvals: Array<{
    callId: string;
    requestedAt: string;
    agentId: string;
    tool: string;
    summary: string;
    ruleId: string | null;
    verdict: 'approved' | 'rejected' | 'timed_out';
    by: string | null;
    note: string | null;
    waitedMs: number;
  }>;
  stops: Array<{ callId: string; at: string; agentId: string; tool: string; outcome: Outcome; ruleId: string | null; risk: RiskLevel; reason: string }>;
  findings: Array<{ callId: string; at: string; agentId: string; tool: string; detector: string; kind: string; severity: string; excerpt: string; location: string }>;
  sessions: number;
}
