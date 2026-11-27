import { RISK_LABELS, type Finding, type Outcome, type RiskLevel } from '../types.js';
import { describeChainBreak, type ChainVerification } from '../ledger/chain.js';
import { formatDuration, truncate } from '../util.js';

export interface EvidenceApproval {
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
}

export interface EvidenceStop {
  callId: string;
  at: string;
  agentId: string;
  tool: string;
  outcome: Outcome;
  ruleId: string | null;
  risk: RiskLevel;
  reason: string;
}

export interface EvidenceFinding extends Finding {
  callId: string;
  at: string;
  agentId: string;
  tool: string;
}

export interface EvidenceData {
  generatedAt: string;
  period: { from: string; to: string };
  policy: { name: string; hash: string; rules: number; defaultDecision: string };
  ledger: ChainVerification & { hmac: boolean };
  totals: Record<Outcome, number> & { calls: number };
  agents: Array<{ agentId: string; name: string; calls: number; stopped: number; held: number }>;
  approvals: EvidenceApproval[];
  stops: EvidenceStop[];
  findings: EvidenceFinding[];
  sessions: number;
}

const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const code = (s: string) => `\`${s.replace(/`/g, 'ˋ')}\``;
const pct = (n: number, d: number) => (d === 0 ? '0%' : `${Math.round((n / d) * 1000) / 10}%`);

function table(headers: string[], rows: string[][]): string {
  if (rows.length === 0) return '_None in this period._\n';
  const head = `| ${headers.join(' | ')} |\n| ${headers.map(() => '---').join(' | ')} |\n`;
  return head + rows.map((r) => `| ${r.map(esc).join(' | ')} |`).join('\n') + '\n';
}

/**
 * Renders the evidence report a reviewer hands to an auditor. Every number in it is
 * computed from the ledger and the calls table; nothing is estimated.
 */
export function renderEvidenceMarkdown(d: EvidenceData): string {
  const t = d.totals;
  const stopped = t.denied + t.rejected + t.timed_out + t.blocked;
  const humanDecided = t.approved + t.rejected;
  const lines: string[] = [];

  lines.push(`# Proctor evidence report`);
  lines.push('');
  lines.push(`Period: **${d.period.from}** to **${d.period.to}**  `);
  lines.push(`Generated: ${d.generatedAt}  `);
  lines.push(`Policy: **${d.policy.name}** · ${d.policy.rules} rules · default ${code(d.policy.defaultDecision)} · version ${code(d.policy.hash.slice(0, 16))}`);
  lines.push('');

  lines.push(`## Ledger integrity`);
  lines.push('');
  lines.push(`${d.ledger.ok ? '**Verified.**' : '**FAILED.**'} ${describeChainBreak(d.ledger)}  `);
  lines.push(`Head hash: ${code(d.ledger.headHash)}  `);
  lines.push(`Hashing: ${d.ledger.hmac ? 'HMAC-SHA256 with a ledger key held outside the database' : 'SHA-256 (no ledger key configured)'}`);
  lines.push('');
  lines.push(`To check this yourself, run ${code('proctor verify')} against the same data directory and compare the head hash above.`);
  lines.push('');

  lines.push(`## Summary`);
  lines.push('');
  lines.push(table(
    ['Measure', 'Count', 'Share'],
    [
      ['Tool calls', String(t.calls), '100%'],
      ['Allowed by policy', String(t.allowed), pct(t.allowed, t.calls)],
      ['Allowed with redaction', String(t.redacted), pct(t.redacted, t.calls)],
      ['Approved by a person', String(t.approved), pct(t.approved, t.calls)],
      ['Denied by policy', String(t.denied), pct(t.denied, t.calls)],
      ['Rejected by a person', String(t.rejected), pct(t.rejected, t.calls)],
      ['Timed out waiting for a person', String(t.timed_out), pct(t.timed_out, t.calls)],
      ['Output withheld by the scanner', String(t.blocked), pct(t.blocked, t.calls)],
      ['Upstream errors', String(t.error), pct(t.error, t.calls)],
    ],
  ));
  lines.push(`${stopped} calls were stopped. ${humanDecided} were decided by a person. ${d.sessions} agent sessions in this period.`);
  lines.push('');

  lines.push(`## Agents`);
  lines.push('');
  lines.push(table(
    ['Agent', 'Calls', 'Held for a person', 'Stopped'],
    d.agents.map((a) => [`${a.name} (${code(a.agentId)})`, String(a.calls), String(a.held), String(a.stopped)]),
  ));

  lines.push(`## Human approvals`);
  lines.push('');
  lines.push(table(
    ['Requested', 'Agent', 'Tool', 'Request', 'Rule', 'Decision', 'By', 'Waited', 'Note'],
    d.approvals.map((a) => [
      a.requestedAt,
      a.agentId,
      code(a.tool),
      truncate(a.summary, 90),
      a.ruleId ?? 'default',
      a.verdict === 'timed_out' ? 'timed out' : a.verdict,
      a.by ?? '—',
      formatDuration(a.waitedMs),
      a.note ?? '',
    ]),
  ));

  lines.push(`## Stopped calls`);
  lines.push('');
  lines.push(table(
    ['When', 'Agent', 'Tool', 'Outcome', 'Rule', 'Risk', 'Reason'],
    d.stops.map((s) => [
      s.at,
      s.agentId,
      code(s.tool),
      s.outcome.replace('_', ' '),
      s.ruleId ?? 'default',
      RISK_LABELS[s.risk],
      truncate(s.reason, 120),
    ]),
  ));

  lines.push(`## Scanner findings`);
  lines.push('');
  lines.push(table(
    ['When', 'Agent', 'Tool', 'Type', 'Severity', 'Where', 'Excerpt (masked)'],
    d.findings.map((f) => [f.at, f.agentId, code(f.tool), `${f.detector}: ${f.kind}`, f.severity, f.location, truncate(f.excerpt, 100)]),
  ));

  lines.push(`## Controls this evidence may support`);
  lines.push('');
  lines.push(
    'These mappings are pointers for a reviewer, not a certification. Whether they satisfy a control is the auditor’s call.',
  );
  lines.push('');
  lines.push(table(
    ['Practice', 'Evidence in this report', 'Often mapped to'],
    [
      ['Agent tool access is restricted by written policy', `Policy ${d.policy.hash.slice(0, 16)}, ${t.denied} denials`, 'SOC 2 CC6.1, CC6.3'],
      ['Privileged agent actions need a person’s approval', `${d.approvals.length} held calls with outcome, approver and timing`, 'SOC 2 CC6.2, CC8.1; EU AI Act Art. 14'],
      ['Agent activity is logged and tamper-evident', `Hash-chained ledger, ${d.ledger.checked} entries verified`, 'SOC 2 CC7.2; EU AI Act Art. 12'],
      ['Sensitive data is kept out of agent context', `${d.findings.length} scanner findings, ${t.redacted} redacted results`, 'SOC 2 C1.1; GDPR Art. 32'],
    ],
  ));

  return lines.join('\n');
}
