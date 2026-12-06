import type { CallSummary, Decision, Outcome, RiskLevel } from '@api-types';

export const RISK_LABELS = ['None', 'Low', 'Elevated', 'High', 'Critical'] as const;

export function riskLabel(r: RiskLevel): string {
  return RISK_LABELS[r];
}

/** What a reviewer reads first: one word for where the call ended up. */
export type Mark = 'allow' | 'deny' | 'held' | 'redact' | 'blocked' | 'error' | 'running';

export function markOf(c: Pick<CallSummary, 'status' | 'outcome' | 'decision'>): Mark {
  if (c.status === 'held') return 'held';
  if (c.status !== 'done') return 'running';
  switch (c.outcome) {
    case 'allowed':
    case 'approved':
      return 'allow';
    case 'redacted':
      return 'redact';
    case 'blocked':
      return 'blocked';
    case 'error':
      return 'error';
    default:
      return 'deny';
  }
}

export const MARK_WORD: Record<Mark, string> = {
  allow: 'Allowed',
  deny: 'Denied',
  held: 'Held',
  redact: 'Redacted',
  blocked: 'Withheld',
  error: 'Error',
  running: 'Running',
};

export const OUTCOME_WORD: Record<Outcome, string> = {
  allowed: 'Allowed',
  redacted: 'Redacted',
  approved: 'Approved',
  denied: 'Denied',
  rejected: 'Rejected',
  timed_out: 'Timed out',
  blocked: 'Output withheld',
  error: 'Upstream error',
};

export const DECISION_WORD: Record<Decision, string> = {
  allow: 'Allow',
  deny: 'Deny',
  require_approval: 'Hold for a person',
  redact: 'Allow, redacted',
};

/** The word on the decision mark: approved and rejected say who decided. */
export function outcomeWord(c: Pick<CallSummary, 'status' | 'outcome' | 'decision'>): string {
  if (c.status === 'held') return 'Held';
  if (c.status === 'evaluating') return 'Checking';
  if (c.status === 'running') return 'Running';
  return c.outcome ? OUTCOME_WORD[c.outcome] : '—';
}

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const dateTimeFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const dateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export const clock = (iso: string) => timeFmt.format(new Date(iso));
export const stamp = (iso: string) => dateTimeFmt.format(new Date(iso));
export const day = (iso: string | Date) => dateFmt.format(typeof iso === 'string' ? new Date(iso) : iso);

export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

/** 0:42, 2:10, 12:00: a countdown a reviewer can read at a glance. */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function duration(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const m = Math.floor(ms / 60_000);
  return `${m}m ${Math.round((ms % 60_000) / 1000)}s`;
}

export const num = (n: number) => new Intl.NumberFormat().format(n);

/** `{"sql":"DELETE …"}` → `sql: DELETE …`, so arguments read as words, not JSON. */
export function argsLine(preview: string): string {
  if (!preview) return '(no arguments)';
  try {
    const obj = JSON.parse(preview) as Record<string, unknown>;
    const entries = Object.entries(obj);
    if (entries.length === 1) {
      const [k, v] = entries[0]!;
      // A lone string (SQL, a path, a message) reads best bare; a lone number needs its name.
      return typeof v === 'string' ? v : `${k}: ${JSON.stringify(v)}`;
    }
    return entries.map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('  ·  ');
  } catch {
    return preview;
  }
}

/** A plain sentence describing what the agent asked for. */
export function requestSentence(c: Pick<CallSummary, 'agentName' | 'tool' | 'server' | 'argsPreview'>): string {
  const verb = c.tool.replace(/_/g, ' ');
  return `${c.agentName} wants to ${verb} on ${c.server}`;
}

export const shortHash = (h: string) => `${h.slice(0, 8)}…${h.slice(-4)}`;
