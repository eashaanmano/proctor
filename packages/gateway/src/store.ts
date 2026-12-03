import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import {
  describeChainBreak,
  GENESIS_HASH,
  sealEntry,
  truncate,
  verifyChain,
  type ChainVerification,
  type Decision,
  type Finding,
  type JudgeVerdict,
  type LedgerEntry,
  type LedgerEntryInput,
  type Outcome,
  type RiskLevel,
  type RuleTraceStep,
} from '@proctor/core';
import type {
  ApprovalView,
  CallDetail,
  CallStatus,
  CallSummary,
  LedgerEntryView,
  OutcomeTotals,
  Page,
  SeriesPoint,
  SessionSummary,
  VerificationView,
} from './api-types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ledger (
  seq INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  type TEXT NOT NULL,
  session_id TEXT,
  agent_id TEXT,
  call_id TEXT,
  payload TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_call ON ledger (call_id);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  client TEXT,
  transport TEXT NOT NULL,
  started_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_agent ON sessions (agent_id, last_seen_at DESC);
CREATE TABLE IF NOT EXISTS calls (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  server TEXT NOT NULL,
  tool TEXT NOT NULL,
  args TEXT NOT NULL,
  status TEXT NOT NULL,
  decision TEXT,
  rule_id TEXT,
  risk INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  trace TEXT,
  judge TEXT,
  outcome TEXT,
  findings TEXT NOT NULL DEFAULT '[]',
  findings_count INTEGER NOT NULL DEFAULT 0,
  response_preview TEXT,
  is_error INTEGER NOT NULL DEFAULT 0,
  approval_expires_at TEXT,
  approval_by TEXT,
  approval_note TEXT,
  approval_resolved_at TEXT,
  received_at TEXT NOT NULL,
  decided_at TEXT,
  completed_at TEXT,
  duration_ms INTEGER,
  upstream_ms INTEGER
);
CREATE INDEX IF NOT EXISTS calls_received ON calls (received_at DESC);
CREATE INDEX IF NOT EXISTS calls_status ON calls (status);
CREATE INDEX IF NOT EXISTS calls_session ON calls (session_id, received_at);
CREATE INDEX IF NOT EXISTS calls_rule ON calls (rule_id, received_at);
`;

const STOPPED = "('denied','rejected','timed_out','blocked')";
const PASSED = "('allowed','redacted','approved')";

type Row = Record<string, unknown>;
type SqlValue = string | number | bigint | null | Uint8Array;

const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const json = <T>(v: unknown, fallback: T): T => {
  if (typeof v !== 'string') return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
};

export interface NewCall {
  id: string;
  sessionId: string;
  agentId: string;
  server: string;
  tool: string;
  args: unknown;
  receivedAt: string;
}

export interface CallUpdate {
  status?: CallStatus;
  decision?: Decision;
  ruleId?: string | null;
  risk?: RiskLevel;
  reason?: string;
  trace?: RuleTraceStep[];
  judge?: JudgeVerdict | null;
  outcome?: Outcome;
  findings?: Finding[];
  responsePreview?: string | null;
  isError?: boolean;
  approvalExpiresAt?: string | null;
  approvalBy?: string | null;
  approvalNote?: string | null;
  approvalResolvedAt?: string | null;
  decidedAt?: string;
  completedAt?: string;
  durationMs?: number;
  upstreamMs?: number | null;
}

const UPDATE_COLUMNS: Record<keyof CallUpdate, [string, (v: never) => SqlValue]> = {
  status: ['status', (v: string) => v],
  decision: ['decision', (v: string) => v],
  ruleId: ['rule_id', (v: string | null) => v],
  risk: ['risk', (v: number) => v],
  reason: ['reason', (v: string) => v],
  trace: ['trace', (v: unknown) => JSON.stringify(v)],
  judge: ['judge', (v: unknown) => (v ? JSON.stringify(v) : null)],
  outcome: ['outcome', (v: string) => v],
  findings: ['findings', (v: unknown) => JSON.stringify(v)],
  responsePreview: ['response_preview', (v: string | null) => v],
  isError: ['is_error', (v: boolean) => (v ? 1 : 0)],
  approvalExpiresAt: ['approval_expires_at', (v: string | null) => v],
  approvalBy: ['approval_by', (v: string | null) => v],
  approvalNote: ['approval_note', (v: string | null) => v],
  approvalResolvedAt: ['approval_resolved_at', (v: string | null) => v],
  decidedAt: ['decided_at', (v: string) => v],
  completedAt: ['completed_at', (v: string) => v],
  durationMs: ['duration_ms', (v: number) => Math.round(v)],
  upstreamMs: ['upstream_ms', (v: number | null) => (v === null ? null : Math.round(v))],
};

export interface CallFilter {
  status?: CallStatus;
  agentId?: string;
  sessionId?: string;
  outcome?: Outcome | 'stopped' | 'passed';
  ruleId?: string;
  q?: string;
  /** Cursor: return calls received strictly before this `receivedAt|id`. */
  before?: string;
  since?: string;
  limit?: number;
}

/**
 * SQLite storage for the ledger and its query views. One writer (the gateway process);
 * the CLI opens the same file read-only for `verify` and `report`.
 */
export class Store {
  readonly db: DatabaseSync;
  private head: { seq: number; hash: string };
  private readonly stmts = new Map<string, StatementSync>();
  private agentNames = new Map<string, string>();

  constructor(
    readonly path: string,
    private readonly ledgerKey?: string,
    options: { readOnly?: boolean } = {},
  ) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path, { readOnly: options.readOnly ?? false });
    this.db.exec('PRAGMA busy_timeout = 5000;');
    if (!options.readOnly) {
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
      this.db.exec(SCHEMA);
    }
    const last = this.db.prepare('SELECT seq, hash FROM ledger ORDER BY seq DESC LIMIT 1').get() as Row | undefined;
    this.head = last ? { seq: Number(last.seq), hash: String(last.hash) } : { seq: 0, hash: GENESIS_HASH };
  }

  get hmac(): boolean {
    return Boolean(this.ledgerKey);
  }

  close(): void {
    this.db.close();
  }

  setAgentNames(names: Map<string, string>): void {
    this.agentNames = names;
  }

  private stmt(sql: string): StatementSync {
    let s = this.stmts.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      this.stmts.set(sql, s);
    }
    return s;
  }

  /** Runs `fn` in one transaction so a ledger entry and the view it updates never disagree. */
  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // ---------------------------------------------------------------- ledger

  ledgerHead(): { seq: number; hash: string } {
    return { ...this.head };
  }

  append(input: LedgerEntryInput): LedgerEntry {
    const entry = sealEntry(input, this.head.seq + 1, this.head.hash, this.ledgerKey);
    this.stmt(
      'INSERT INTO ledger (seq, ts, type, session_id, agent_id, call_id, payload, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(entry.seq, entry.ts, entry.type, entry.sessionId, entry.agentId, entry.callId, JSON.stringify(entry.payload ?? null), entry.prevHash, entry.hash);
    this.head = { seq: entry.seq, hash: entry.hash };
    return entry;
  }

  private rowToEntry(r: Row): LedgerEntry {
    return {
      seq: Number(r.seq),
      ts: String(r.ts),
      type: String(r.type) as LedgerEntry['type'],
      sessionId: str(r.session_id),
      agentId: str(r.agent_id),
      callId: str(r.call_id),
      payload: json<unknown>(r.payload, null),
      prevHash: String(r.prev_hash),
      hash: String(r.hash),
    };
  }

  *iterateLedger(): Generator<LedgerEntry> {
    const s = this.db.prepare('SELECT * FROM ledger ORDER BY seq ASC');
    for (const r of s.iterate() as Iterable<Row>) yield this.rowToEntry(r);
  }

  listLedger(opts: { before?: number; limit?: number; callId?: string; type?: string } = {}): Page<LedgerEntryView> {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 500);
    const where: string[] = [];
    const params: SqlValue[] = [];
    if (opts.before) {
      where.push('seq < ?');
      params.push(opts.before);
    }
    if (opts.callId) {
      where.push('call_id = ?');
      params.push(opts.callId);
    }
    if (opts.type) {
      where.push('type = ?');
      params.push(opts.type);
    }
    const rows = this.db
      .prepare(`SELECT * FROM ledger ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY seq DESC LIMIT ?`)
      .all(...params, limit + 1) as Row[];
    const items = rows.slice(0, limit).map((r) => this.rowToEntry(r));
    return { items, nextCursor: rows.length > limit && items.length ? String(items[items.length - 1]!.seq) : null };
  }

  verify(): VerificationView {
    const result: ChainVerification = verifyChain(this.iterateLedger(), this.ledgerKey);
    const view: VerificationView = {
      at: new Date().toISOString(),
      ok: result.ok,
      checked: result.checked,
      headSeq: result.headSeq,
      headHash: result.headHash,
      message: describeChainBreak(result),
      ...(result.firstBad ? { firstBad: result.firstBad } : {}),
    };
    try {
      this.stmt('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
        'last_verification',
        JSON.stringify(view),
      );
    } catch {
      // read-only handle: nothing to record
    }
    return view;
  }

  lastVerification(): VerificationView | null {
    const r = this.stmt('SELECT value FROM meta WHERE key = ?').get('last_verification') as Row | undefined;
    return r ? json<VerificationView | null>(r.value, null) : null;
  }

  /** Demo helper for showing tamper detection. Never called by the gateway itself. */
  tamper(seq: number): boolean {
    const r = this.db.prepare('SELECT payload FROM ledger WHERE seq = ?').get(seq) as Row | undefined;
    if (!r) return false;
    const payload = json<Record<string, unknown>>(r.payload, {});
    this.db.prepare('UPDATE ledger SET payload = ? WHERE seq = ?').run(JSON.stringify({ ...payload, tampered: true }), seq);
    return true;
  }

  // ---------------------------------------------------------------- sessions

  upsertSession(s: { id: string; agentId: string; client: string | null; transport: string; at: string }): boolean {
    const existing = this.stmt('SELECT id FROM sessions WHERE id = ?').get(s.id);
    if (existing) {
      this.stmt('UPDATE sessions SET last_seen_at = ?, client = COALESCE(client, ?) WHERE id = ?').run(s.at, s.client, s.id);
      return false;
    }
    this.stmt('INSERT INTO sessions (id, agent_id, client, transport, started_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      s.id,
      s.agentId,
      s.client,
      s.transport,
      s.at,
      s.at,
    );
    return true;
  }

  latestSessionFor(agentId: string): { id: string; lastSeenAt: string } | null {
    const r = this.stmt('SELECT id, last_seen_at FROM sessions WHERE agent_id = ? ORDER BY last_seen_at DESC LIMIT 1').get(agentId) as Row | undefined;
    return r ? { id: String(r.id), lastSeenAt: String(r.last_seen_at) } : null;
  }

  private sessionFromRow(r: Row): SessionSummary {
    const agentId = String(r.agent_id);
    return {
      id: String(r.id),
      agentId,
      agentName: this.agentNames.get(agentId) ?? agentId,
      client: str(r.client),
      transport: String(r.transport),
      startedAt: String(r.started_at),
      lastSeenAt: String(r.last_seen_at),
      calls: Number(r.calls ?? 0),
      stopped: Number(r.stopped ?? 0),
      held: Number(r.held ?? 0),
    };
  }

  private static SESSION_SELECT = `
    SELECT s.*,
      (SELECT count(*) FROM calls c WHERE c.session_id = s.id) AS calls,
      (SELECT count(*) FROM calls c WHERE c.session_id = s.id AND c.outcome IN ${STOPPED}) AS stopped,
      (SELECT count(*) FROM calls c WHERE c.session_id = s.id AND c.status = 'held') AS held
    FROM sessions s`;

  getSession(id: string): SessionSummary | null {
    const r = this.stmt(`${Store.SESSION_SELECT} WHERE s.id = ?`).get(id) as Row | undefined;
    return r ? this.sessionFromRow(r) : null;
  }

  listSessions(opts: { agentId?: string; limit?: number; before?: string } = {}): Page<SessionSummary> {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const where: string[] = [];
    const params: SqlValue[] = [];
    if (opts.agentId) {
      where.push('s.agent_id = ?');
      params.push(opts.agentId);
    }
    if (opts.before) {
      where.push('s.last_seen_at < ?');
      params.push(opts.before);
    }
    const rows = this.db
      .prepare(`${Store.SESSION_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.last_seen_at DESC LIMIT ?`)
      .all(...params, limit + 1) as Row[];
    const items = rows.slice(0, limit).map((r) => this.sessionFromRow(r));
    return { items, nextCursor: rows.length > limit && items.length ? items[items.length - 1]!.lastSeenAt : null };
  }

  // ---------------------------------------------------------------- calls

  insertCall(c: NewCall): void {
    this.stmt(
      'INSERT INTO calls (id, session_id, agent_id, server, tool, args, status, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(c.id, c.sessionId, c.agentId, c.server, c.tool, JSON.stringify(c.args ?? {}), 'evaluating', c.receivedAt);
  }

  updateCall(id: string, update: CallUpdate): void {
    const sets: string[] = [];
    const params: SqlValue[] = [];
    for (const [key, value] of Object.entries(update) as Array<[keyof CallUpdate, unknown]>) {
      if (value === undefined) continue;
      const [column, encode] = UPDATE_COLUMNS[key];
      sets.push(`${column} = ?`);
      params.push((encode as (v: unknown) => SqlValue)(value));
      if (key === 'findings') {
        sets.push('findings_count = ?');
        params.push((value as unknown[]).length);
      }
    }
    if (!sets.length) return;
    this.db.prepare(`UPDATE calls SET ${sets.join(', ')} WHERE id = ?`).run(...params, id);
  }

  /** Arguments as compact JSON that stays valid: long strings are shortened, not the JSON itself. */
  private static previewArgs(raw: string): string {
    if (raw === '{}') return '';
    if (raw.length <= 240) return raw;
    try {
      const shorten = (v: unknown): unknown =>
        typeof v === 'string' ? truncate(v, 140) : Array.isArray(v) ? v.slice(0, 5).map(shorten) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).slice(0, 8).map(([k, x]) => [k, shorten(x)])) : v;
      const compact = JSON.stringify(shorten(JSON.parse(raw)));
      return compact.length <= 600 ? compact : truncate(compact, 600);
    } catch {
      return truncate(raw, 240);
    }
  }

  private summaryFromRow(r: Row): CallSummary {
    const agentId = String(r.agent_id);
    const args = String(r.args ?? '{}');
    const approval: ApprovalView | null = r.approval_expires_at
      ? {
          expiresAt: String(r.approval_expires_at),
          by: str(r.approval_by),
          note: str(r.approval_note),
          resolvedAt: str(r.approval_resolved_at),
        }
      : null;
    return {
      id: String(r.id),
      sessionId: String(r.session_id),
      agentId,
      agentName: this.agentNames.get(agentId) ?? agentId,
      server: String(r.server),
      tool: String(r.tool),
      toolKey: `${r.server}.${r.tool}`,
      argsPreview: Store.previewArgs(args),
      status: String(r.status) as CallStatus,
      decision: (str(r.decision) as Decision | null) ?? null,
      ruleId: str(r.rule_id),
      risk: Number(r.risk ?? 0) as RiskLevel,
      reason: str(r.reason),
      outcome: (str(r.outcome) as Outcome | null) ?? null,
      findings: Number(r.findings_count ?? 0),
      receivedAt: String(r.received_at),
      completedAt: str(r.completed_at),
      durationMs: num(r.duration_ms),
      approval,
    };
  }

  getCallSummary(id: string): CallSummary | null {
    const r = this.stmt('SELECT * FROM calls WHERE id = ?').get(id) as Row | undefined;
    return r ? this.summaryFromRow(r) : null;
  }

  getCall(id: string): CallDetail | null {
    const r = this.stmt('SELECT * FROM calls WHERE id = ?').get(id) as Row | undefined;
    if (!r) return null;
    const ledger = (this.stmt('SELECT * FROM ledger WHERE call_id = ? ORDER BY seq ASC').all(id) as Row[]).map((e) => this.rowToEntry(e));
    return {
      ...this.summaryFromRow(r),
      args: json<unknown>(r.args, {}),
      trace: json<RuleTraceStep[]>(r.trace, []),
      judge: json<JudgeVerdict | null>(r.judge, null),
      findingsList: json<Finding[]>(r.findings, []),
      responsePreview: str(r.response_preview),
      isError: Number(r.is_error) === 1,
      upstreamMs: num(r.upstream_ms),
      ledger,
    };
  }

  listCalls(filter: CallFilter = {}): Page<CallSummary> {
    const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
    const where: string[] = [];
    const params: SqlValue[] = [];
    if (filter.status) {
      where.push('status = ?');
      params.push(filter.status);
    }
    if (filter.agentId) {
      where.push('agent_id = ?');
      params.push(filter.agentId);
    }
    if (filter.sessionId) {
      where.push('session_id = ?');
      params.push(filter.sessionId);
    }
    if (filter.ruleId) {
      where.push('rule_id = ?');
      params.push(filter.ruleId);
    }
    if (filter.outcome === 'stopped') where.push(`outcome IN ${STOPPED}`);
    else if (filter.outcome === 'passed') where.push(`outcome IN ${PASSED}`);
    else if (filter.outcome) {
      where.push('outcome = ?');
      params.push(filter.outcome);
    }
    if (filter.since) {
      where.push('received_at >= ?');
      params.push(filter.since);
    }
    if (filter.q) {
      where.push("(server || '.' || tool LIKE ? OR args LIKE ? OR rule_id LIKE ? OR id = ?)");
      const like = `%${filter.q.replace(/[%_]/g, (m) => `\\${m}`)}%`;
      params.push(like, like, like, filter.q);
    }
    if (filter.before) {
      const [at, id] = filter.before.split('|');
      where.push('(received_at < ? OR (received_at = ? AND id < ?))');
      params.push(at ?? '', at ?? '', id ?? '');
    }
    const sql = `SELECT * FROM calls ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY received_at DESC, id DESC LIMIT ?`;
    const rows = this.db.prepare(sql.replace(/LIKE \?/g, "LIKE ? ESCAPE '\\'")).all(...params, limit + 1) as Row[];
    const items = rows.slice(0, limit).map((r) => this.summaryFromRow(r));
    const last = items[items.length - 1];
    return { items, nextCursor: rows.length > limit && last ? `${last.receivedAt}|${last.id}` : null };
  }

  listHeld(): CallSummary[] {
    return (this.stmt("SELECT * FROM calls WHERE status = 'held' ORDER BY approval_expires_at ASC").all() as Row[]).map((r) =>
      this.summaryFromRow(r),
    );
  }

  /** On startup, any call still marked in flight belongs to a process that died. Close it out. */
  orphanedCalls(): Array<{ id: string; status: string; sessionId: string; agentId: string }> {
    return (this.stmt("SELECT id, status, session_id, agent_id FROM calls WHERE status != 'done'").all() as Row[]).map((r) => ({
      id: String(r.id),
      status: String(r.status),
      sessionId: String(r.session_id),
      agentId: String(r.agent_id),
    }));
  }

  // ---------------------------------------------------------------- aggregates

  totals(since: string, until?: string): OutcomeTotals {
    const rows = this.db
      .prepare(`SELECT outcome, count(*) AS n FROM calls WHERE received_at >= ? ${until ? 'AND received_at <= ?' : ''} GROUP BY outcome`)
      .all(...(until ? [since, until] : [since])) as Row[];
    const totals: OutcomeTotals = { calls: 0, allowed: 0, redacted: 0, approved: 0, denied: 0, rejected: 0, timed_out: 0, blocked: 0, error: 0 };
    for (const r of rows) {
      const n = Number(r.n);
      totals.calls += n;
      const o = str(r.outcome) as Outcome | null;
      if (o && o in totals) totals[o] += n;
    }
    return totals;
  }

  findingsSince(since: string): number {
    const r = this.stmt('SELECT COALESCE(sum(findings_count), 0) AS n FROM calls WHERE received_at >= ?').get(since) as Row;
    return Number(r.n);
  }

  heldNow(): number {
    return Number((this.stmt("SELECT count(*) AS n FROM calls WHERE status = 'held'").get() as Row).n);
  }

  /** Hourly buckets for the last `hours` hours, oldest first, with empty hours filled in. */
  series(hours = 24, now = new Date()): SeriesPoint[] {
    const end = new Date(now);
    end.setUTCMinutes(0, 0, 0);
    const start = new Date(end.getTime() - (hours - 1) * 3_600_000);
    const rows = this.stmt(
      `SELECT strftime('%Y-%m-%dT%H:00:00.000Z', received_at) AS h,
        sum(CASE WHEN outcome IN ${PASSED} THEN 1 ELSE 0 END) AS allowed,
        sum(CASE WHEN outcome IN ${STOPPED} THEN 1 ELSE 0 END) AS stopped,
        sum(CASE WHEN decision = 'require_approval' THEN 1 ELSE 0 END) AS held
       FROM calls WHERE received_at >= ? GROUP BY h`,
    ).all(start.toISOString()) as Row[];
    const byHour = new Map(rows.map((r) => [String(r.h), r]));
    const out: SeriesPoint[] = [];
    for (let i = 0; i < hours; i++) {
      const t = new Date(start.getTime() + i * 3_600_000).toISOString();
      const r = byHour.get(t);
      out.push({ t, allowed: Number(r?.allowed ?? 0), stopped: Number(r?.stopped ?? 0), held: Number(r?.held ?? 0) });
    }
    return out;
  }

  agentActivity(since: string): Map<string, { lastSeenAt: string | null; calls: number }> {
    const rows = this.stmt('SELECT agent_id, max(received_at) AS last, count(*) AS n FROM calls WHERE received_at >= ? GROUP BY agent_id').all(since) as Row[];
    const last = this.stmt('SELECT agent_id, max(last_seen_at) AS last FROM sessions GROUP BY agent_id').all() as Row[];
    const out = new Map<string, { lastSeenAt: string | null; calls: number }>();
    for (const r of last) out.set(String(r.agent_id), { lastSeenAt: str(r.last), calls: 0 });
    for (const r of rows) out.set(String(r.agent_id), { lastSeenAt: out.get(String(r.agent_id))?.lastSeenAt ?? str(r.last), calls: Number(r.n) });
    return out;
  }

  ruleHits(since: string): Map<string, number> {
    const rows = this.stmt('SELECT rule_id, count(*) AS n FROM calls WHERE received_at >= ? AND rule_id IS NOT NULL GROUP BY rule_id').all(since) as Row[];
    return new Map(rows.map((r) => [String(r.rule_id), Number(r.n)]));
  }

  sessionCount(since: string, until: string): number {
    return Number((this.stmt('SELECT count(*) AS n FROM sessions WHERE last_seen_at >= ? AND started_at <= ?').get(since, until) as Row).n);
  }

  callsBetween(since: string, until: string): CallDetail[] {
    const ids = this.stmt('SELECT id FROM calls WHERE received_at >= ? AND received_at <= ? ORDER BY received_at ASC').all(since, until) as Row[];
    return ids.map((r) => this.getCall(String(r.id))).filter((c): c is CallDetail => c !== null);
  }
}
