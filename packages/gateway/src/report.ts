import { STOPPED_OUTCOMES, type EvidenceData, type Outcome } from '@proctor/core';
import type { AgentDirectory } from './mcp-endpoint.js';
import type { PolicyManager } from './policy-manager.js';
import type { Store } from './store.js';

/** Collects everything the evidence report needs for one period, straight from the store. */
export function buildEvidence(store: Store, policy: PolicyManager, agents: AgentDirectory, from: Date, to: Date): EvidenceData {
  const since = from.toISOString();
  const until = to.toISOString();
  const verification = store.verify();
  const calls = store.callsBetween(since, until);
  const totals = store.totals(since, until);
  const names = agents.names();

  const perAgent = new Map<string, { calls: number; stopped: number; held: number }>();
  const approvals: EvidenceData['approvals'] = [];
  const stops: EvidenceData['stops'] = [];
  const findings: EvidenceData['findings'] = [];

  for (const c of calls) {
    const a = perAgent.get(c.agentId) ?? { calls: 0, stopped: 0, held: 0 };
    a.calls++;
    if (c.outcome && STOPPED_OUTCOMES.has(c.outcome)) a.stopped++;
    if (c.decision === 'require_approval') a.held++;
    perAgent.set(c.agentId, a);

    if (c.decision === 'require_approval' && c.approval && c.outcome) {
      const verdict: 'approved' | 'rejected' | 'timed_out' =
        c.outcome === 'rejected' ? 'rejected' : c.outcome === 'timed_out' ? 'timed_out' : 'approved';
      const requested = c.ledger.find((e) => e.type === 'approval.requested');
      const resolved = c.ledger.find((e) => e.type === 'approval.resolved');
      const waited = (resolved?.payload as { waitedMs?: number } | null)?.waitedMs ?? 0;
      approvals.push({
        callId: c.id,
        requestedAt: requested?.ts ?? c.receivedAt,
        agentId: c.agentId,
        tool: c.toolKey,
        summary: c.argsPreview,
        ruleId: c.ruleId,
        verdict,
        by: c.approval.by,
        note: c.approval.note,
        waitedMs: waited,
      });
    }
    if (c.outcome && STOPPED_OUTCOMES.has(c.outcome as Outcome)) {
      stops.push({
        callId: c.id,
        at: c.receivedAt,
        agentId: c.agentId,
        tool: c.toolKey,
        outcome: c.outcome,
        ruleId: c.ruleId,
        risk: c.risk,
        reason: c.outcome === 'blocked' ? 'Tool output withheld by the response scanner.' : (c.reason ?? ''),
      });
    }
    for (const f of c.findingsList) findings.push({ ...f, callId: c.id, at: c.receivedAt, agentId: c.agentId, tool: c.toolKey });
  }

  return {
    generatedAt: new Date().toISOString(),
    period: { from: since, to: until },
    policy: { name: policy.name, hash: policy.hash, rules: policy.policy.rules.length, defaultDecision: policy.policy.defaults.decision },
    ledger: {
      ok: verification.ok,
      checked: verification.checked,
      headSeq: verification.headSeq,
      headHash: verification.headHash,
      ...(verification.firstBad
        ? { firstBad: { ...verification.firstBad, reason: verification.firstBad.reason as 'hash_mismatch' | 'broken_link' | 'sequence_gap' } }
        : {}),
      hmac: store.hmac,
    },
    totals,
    agents: [...perAgent.entries()].map(([agentId, a]) => ({ agentId, name: names.get(agentId) ?? agentId, ...a })),
    approvals,
    stops,
    findings,
    sessions: store.sessionCount(since, until),
  };
}
