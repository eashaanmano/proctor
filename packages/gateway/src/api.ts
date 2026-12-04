import type { IncomingMessage, ServerResponse } from 'node:http';
import { renderEvidenceMarkdown, toolKey, type Outcome } from '@proctor/core';
import type { CallStatus, DryRunResult, Me, Overview, ServerEvent } from './api-types.js';
import type { ApprovalBroker } from './approvals.js';
import type { AdminAuth } from './auth.js';
import type { EventBus } from './events.js';
import type { AgentDirectory } from './mcp-endpoint.js';
import type { PolicyManager } from './policy-manager.js';
import { buildEvidence } from './report.js';
import type { Store } from './store.js';
import { UpstreamManager } from './upstreams.js';

export interface ApiDeps {
  store: Store;
  auth: AdminAuth;
  bus: EventBus;
  approvals: ApprovalBroker;
  policy: PolicyManager;
  agents: AgentDirectory;
  upstreams: UpstreamManager;
  judge: { enabled: boolean; model: string | null };
  version: string;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const OUTCOMES = new Set(['allowed', 'redacted', 'approved', 'denied', 'rejected', 'timed_out', 'blocked', 'error', 'stopped', 'passed']);
const STATUSES = new Set(['evaluating', 'held', 'running', 'done']);

export function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(text);
}

async function readJson(req: IncomingMessage, limit = 256 * 1024): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, 'Request body too large');
    chunks.push(chunk as Buffer);
  }
  if (!size) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return parsed as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'Body must be a JSON object');
  }
}

function clientIp(req: IncomingMessage): string {
  return req.socket.remoteAddress ?? 'unknown';
}

/** Browsers send Origin on cross-site requests; a mismatch on a write is a CSRF attempt. */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function param(url: URL, key: string): string | undefined {
  const v = url.searchParams.get(key);
  return v === null || v === '' ? undefined : v;
}

export class ApiRouter {
  constructor(private readonly deps: ApiDeps) {}

  async handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    try {
      await this.route(req, res, url);
    } catch (err) {
      if (err instanceof HttpError) sendJson(res, err.status, { error: err.message });
      else {
        process.stderr.write(`[proctor:api] ${(err as Error).stack ?? err}\n`);
        if (!res.headersSent) sendJson(res, 500, { error: 'Internal error' });
        else res.end();
      }
    }
  }

  private async route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const { store, auth } = this.deps;
    const method = req.method ?? 'GET';
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (path === '/api/health') return sendJson(res, 200, { ok: true, version: this.deps.version });

    if (path === '/api/auth/session' && method === 'POST') {
      if (!sameOrigin(req)) throw new HttpError(403, 'Cross-origin request refused');
      const ip = clientIp(req);
      if (auth.rateLimited(ip)) throw new HttpError(429, 'Too many wrong tokens from this address. Wait a minute, then try again.');
      const body = await readJson(req);
      const token = typeof body.token === 'string' ? body.token.trim() : '';
      const name = typeof body.name === 'string' ? body.name : '';
      if (!name.trim()) throw new HttpError(400, 'Enter your name so approvals show who made them.');
      const session = auth.login(token, name);
      if (!session) {
        auth.recordFailure(ip);
        throw new HttpError(401, 'That admin token is not right. Check the line Proctor printed when it started.');
      }
      const me: Me = { name: session.session.name, expiresAt: new Date(session.session.expiresAt).toISOString() };
      return sendJson(res, 200, me, { 'set-cookie': auth.cookie(session.id) });
    }
    if (path === '/api/auth/session' && method === 'DELETE') {
      auth.logout(req);
      return sendJson(res, 200, { ok: true }, { 'set-cookie': auth.clearCookie() });
    }

    const who = auth.identify(req);
    if (!who) throw new HttpError(401, 'Sign in to the Proctor dashboard first.');
    if (method !== 'GET' && method !== 'HEAD') {
      if (!sameOrigin(req)) throw new HttpError(403, 'Cross-origin request refused');
      if (who.via === 'cookie' && req.headers['x-proctor-csrf'] !== '1') throw new HttpError(403, 'Missing CSRF header');
    }

    if (path === '/api/auth/me') return sendJson(res, 200, { name: who.name, expiresAt: new Date(who.expiresAt).toISOString() } satisfies Me);
    if (path === '/api/events' && method === 'GET') return this.events(req, res);
    if (path === '/api/overview' && method === 'GET') return sendJson(res, 200, this.overview());

    if (path === '/api/calls' && method === 'GET') {
      const status = param(url, 'status');
      const outcome = param(url, 'outcome');
      if (status && !STATUSES.has(status)) throw new HttpError(400, `Unknown status ${status}`);
      if (outcome && !OUTCOMES.has(outcome)) throw new HttpError(400, `Unknown outcome ${outcome}`);
      const filter = {
        ...(status ? { status: status as CallStatus } : {}),
        ...(outcome ? { outcome: outcome as Outcome | 'stopped' | 'passed' } : {}),
        ...(param(url, 'agent') ? { agentId: param(url, 'agent')! } : {}),
        ...(param(url, 'session') ? { sessionId: param(url, 'session')! } : {}),
        ...(param(url, 'rule') ? { ruleId: param(url, 'rule')! } : {}),
        ...(param(url, 'q') ? { q: param(url, 'q')!.slice(0, 200) } : {}),
        ...(param(url, 'before') ? { before: param(url, 'before')! } : {}),
        ...(param(url, 'since') ? { since: param(url, 'since')! } : {}),
        limit: Number(param(url, 'limit') ?? 100),
      };
      return sendJson(res, 200, store.listCalls(filter));
    }
    const callMatch = /^\/api\/calls\/([A-Za-z0-9_]+)$/.exec(path);
    if (callMatch && method === 'GET') {
      const call = store.getCall(callMatch[1]!);
      if (!call) throw new HttpError(404, 'No such call');
      return sendJson(res, 200, call);
    }

    if (path === '/api/approvals' && method === 'GET') return sendJson(res, 200, store.listHeld());
    const approvalMatch = /^\/api\/approvals\/([A-Za-z0-9_]+)$/.exec(path);
    if (approvalMatch && method === 'POST') {
      const body = await readJson(req);
      const decision = body.decision;
      if (decision !== 'approve' && decision !== 'reject') throw new HttpError(400, 'decision must be "approve" or "reject"');
      const note = typeof body.note === 'string' ? body.note.slice(0, 500) : null;
      const ok = this.deps.approvals.resolve(approvalMatch[1]!, decision === 'approve' ? 'approved' : 'rejected', who.name, note);
      if (!ok) {
        const current = store.getCallSummary(approvalMatch[1]!);
        throw new HttpError(
          current ? 409 : 404,
          current ? `This call is no longer waiting (it ended as ${current.outcome?.replace('_', ' ') ?? current.status}).` : 'No such call',
        );
      }
      // The pipeline records the resolution and publishes it; return the latest view.
      await new Promise((r) => setImmediate(r));
      return sendJson(res, 200, store.getCallSummary(approvalMatch[1]!));
    }

    if (path === '/api/sessions' && method === 'GET') {
      return sendJson(
        res,
        200,
        store.listSessions({
          ...(param(url, 'agent') ? { agentId: param(url, 'agent')! } : {}),
          ...(param(url, 'before') ? { before: param(url, 'before')! } : {}),
          limit: Number(param(url, 'limit') ?? 50),
        }),
      );
    }
    const sessionMatch = /^\/api\/sessions\/([A-Za-z0-9_.-]+)$/.exec(path);
    if (sessionMatch && method === 'GET') {
      const session = store.getSession(sessionMatch[1]!);
      if (!session) throw new HttpError(404, 'No such session');
      const calls = store.listCalls({ sessionId: session.id, limit: 500 }).items.reverse();
      return sendJson(res, 200, { session, calls });
    }

    if (path === '/api/policy' && method === 'GET') {
      return sendJson(res, 200, this.deps.policy.status(store.ruleHits(new Date(Date.now() - 86_400_000).toISOString())));
    }
    if (path === '/api/policy/reload' && method === 'POST') {
      this.deps.policy.reload();
      return sendJson(res, 200, this.deps.policy.status(store.ruleHits(new Date(Date.now() - 86_400_000).toISOString())));
    }
    if (path === '/api/policy/test' && method === 'POST') return sendJson(res, 200, await this.dryRun(await readJson(req)));

    if (path === '/api/ledger' && method === 'GET') {
      const before = param(url, 'before');
      return sendJson(
        res,
        200,
        store.listLedger({
          ...(before ? { before: Number(before) } : {}),
          ...(param(url, 'type') ? { type: param(url, 'type')! } : {}),
          ...(param(url, 'call') ? { callId: param(url, 'call')! } : {}),
          limit: Number(param(url, 'limit') ?? 50),
        }),
      );
    }
    if (path === '/api/ledger/verify' && method === 'POST') {
      const verification = store.verify();
      store.append({
        ts: verification.at,
        type: 'ledger.verified',
        sessionId: null,
        agentId: null,
        callId: null,
        payload: { ok: verification.ok, checked: verification.checked, headSeq: verification.headSeq, headHash: verification.headHash, by: who.name },
      });
      const head = store.ledgerHead();
      this.deps.bus.publish({ type: 'verified', verification });
      this.deps.bus.publish({ type: 'ledger', headSeq: head.seq, headHash: head.hash });
      return sendJson(res, 200, verification);
    }

    if (path === '/api/report' && method === 'GET') {
      const to = param(url, 'to') ? new Date(param(url, 'to')!) : new Date();
      const from = param(url, 'from') ? new Date(param(url, 'from')!) : new Date(to.getTime() - 7 * 86_400_000);
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw new HttpError(400, 'Use ISO dates with from before to');
      const data = buildEvidence(store, this.deps.policy, this.deps.agents, from, to);
      const stamp = to.toISOString().slice(0, 10);
      if (param(url, 'format') === 'json') {
        return sendJson(res, 200, data, { 'content-disposition': `attachment; filename="proctor-evidence-${stamp}.json"` });
      }
      res.writeHead(200, {
        'content-type': 'text/markdown; charset=utf-8',
        'content-disposition': `attachment; filename="proctor-evidence-${stamp}.md"`,
        'cache-control': 'no-store',
      });
      res.end(renderEvidenceMarkdown(data));
      return;
    }

    if (path === '/api/upstreams' && method === 'GET') return sendJson(res, 200, this.deps.upstreams.statuses());

    throw new HttpError(404, 'Not found');
  }

  overview(): Overview {
    const { store } = this.deps;
    const now = new Date();
    const since = new Date(now.getTime() - 86_400_000).toISOString();
    const activity = store.agentActivity(since);
    const head = store.ledgerHead();
    return {
      generatedAt: now.toISOString(),
      window: { from: since, to: now.toISOString() },
      totals: store.totals(since),
      heldNow: store.heldNow(),
      findings: store.findingsSince(since),
      series: store.series(24, now),
      ledger: { headSeq: head.seq, headHash: head.hash, hmac: store.hmac, lastVerified: store.lastVerification() },
      upstreams: this.deps.upstreams.statuses(),
      agents: this.deps.agents.list().map((a) => ({
        id: a.id,
        name: a.name,
        lastSeenAt: activity.get(a.id)?.lastSeenAt ?? null,
        calls24h: activity.get(a.id)?.calls ?? 0,
      })),
      policy: this.deps.policy.brief(),
      judge: this.deps.judge,
    };
  }

  private async dryRun(body: Record<string, unknown>): Promise<DryRunResult> {
    const rawTool = typeof body.tool === 'string' ? body.tool.trim() : '';
    if (!rawTool) throw new HttpError(400, 'Name a tool, like db.query');
    const args = body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? (body.args as Record<string, unknown>) : {};
    const agentId = typeof body.agent === 'string' && body.agent ? body.agent : (this.deps.agents.list()[0]?.id ?? 'agent');
    const exposed = rawTool.includes('__') ? rawTool : rawTool.replace('.', '__');
    const known = this.deps.upstreams.resolve(exposed);
    const { server, tool } = known ?? UpstreamManager.split(exposed);
    const verdict = await this.deps.policy.engine.evaluate(
      { id: 'dry-run', sessionId: 'dry-run', agentId, server, tool, args, receivedAt: new Date().toISOString() },
      { dryRun: true },
    );
    return {
      decision: known ? verdict.decision : 'deny',
      ruleId: known ? verdict.ruleId : 'unknown-tool',
      risk: known ? verdict.risk : 2,
      reason: known ? verdict.reason : `No connected upstream provides ${toolKey({ server, tool })}. Proctor fails closed on tools it can't identify.`,
      trace: verdict.trace,
      toolKnown: Boolean(known),
    };
  }

  private events(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    const send = (event: ServerEvent) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    const unsubscribe = this.deps.bus.subscribe(send);
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    const close = () => {
      clearInterval(ping);
      unsubscribe();
    };
    req.on('close', close);
    res.on('error', close);
  }
}
