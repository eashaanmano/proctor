import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createInProcessTransport, DEMO_SERVER_KINDS } from '@proctor/demo';
import { ApprovalBroker, Gateway, parseConfig } from '@proctor/gateway';

const POLICY = fileURLToPath(new URL('../../../policies/default.yaml', import.meta.url));
const ADMIN = 'test-admin-token-0123456789';
const KEY = 'test-claude-code-key';

function makeGateway(): Gateway {
  const config = parseConfig(
    {
      server: { port: 0 },
      policy: POLICY,
      dashboard: { enabled: false },
      agents: [
        { id: 'claude-code', name: 'Claude Code', key: KEY },
        { id: 'triage-bot', key: 'test-triage-bot-key' },
      ],
      judge: { enabled: false },
    },
    null,
  );
  return new Gateway({
    config,
    inMemory: true,
    judge: null,
    adminToken: ADMIN,
    upstreams: DEMO_SERVER_KINDS.map((kind) => ({ name: kind, timeoutMs: 10_000, transport: () => createInProcessTransport(kind) })),
  });
}

const text = (r: { content?: Array<{ type: string; text?: string }> }) => r.content?.find((b) => b.type === 'text')?.text ?? '';

describe('call pipeline', () => {
  let gw: Gateway;
  beforeAll(async () => {
    gw = makeGateway();
    await gw.prepare();
  });
  afterAll(() => gw.close());

  const call = (exposedName: string, args: Record<string, unknown> = {}, agentId = 'claude-code') =>
    gw.pipeline.handle({ agentId, sessionId: 'ses_test', exposedName, args });

  it('allows a read and records every step in the ledger', async () => {
    const result = await call('db__query', { sql: 'SELECT count(*) AS n FROM orders' });
    expect(result.isError).toBeFalsy();
    const [latest] = gw.store.listCalls({ limit: 1 }).items;
    expect(latest).toMatchObject({ outcome: 'allowed', ruleId: 'sql-read-only', status: 'done' });
    const detail = gw.store.getCall(latest!.id)!;
    expect(detail.ledger.map((e) => e.type)).toEqual(['call.received', 'call.decided', 'call.completed']);
  });

  it('denies destructive SQL before it reaches the database', async () => {
    const result = await call('db__query', { sql: 'DROP TABLE users' });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/sql-drop-truncate/);
    const users = await call('db__query', { sql: 'SELECT count(*) AS n FROM users' });
    expect(text(users)).toMatch(/48/);
  });

  it('redacts customer emails when a rule asks for it', async () => {
    const result = await call('db__query', { sql: 'SELECT email FROM users LIMIT 3' });
    expect(text(result)).not.toMatch(/@example\.com/);
    expect(text(result)).toMatch(/\[REDACTED:email\]/);
    expect(gw.store.listCalls({ limit: 1 }).items[0]?.outcome).toBe('redacted');
  });

  it('withholds tool output that carries a prompt injection', async () => {
    const result = await call('github__get_issue', { number: 88 }, 'triage-bot');
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/withheld/);
    expect(text(result)).not.toMatch(/\.env file/);
    const latest = gw.store.listCalls({ limit: 1 }).items[0]!;
    expect(latest.outcome).toBe('blocked');
    expect(latest.risk).toBeGreaterThanOrEqual(3);
  });

  it('holds a write until a person approves it', async () => {
    const pending = call('db__query', { sql: "UPDATE users SET plan = 'team' WHERE id = 2" });
    await vi.waitFor(() => expect(gw.store.listHeld()).toHaveLength(1));
    const held = gw.store.listHeld()[0]!;
    expect(gw.approvals.resolve(held.id, 'approved', 'Ada')).toBe(true);
    const result = await pending;
    expect(text(result)).toMatch(/1 row affected/);
    const detail = gw.store.getCall(held.id)!;
    expect(detail).toMatchObject({ outcome: 'approved', approval: { by: 'Ada' } });
    expect(detail.ledger.map((e) => e.type)).toContain('approval.resolved');
  });

  it('tells the agent who rejected a held call and why', async () => {
    const pending = call('github__merge_pull_request', { number: 215 }, 'triage-bot');
    await vi.waitFor(() => expect(gw.store.listHeld()).toHaveLength(1));
    gw.approvals.resolve(gw.store.listHeld()[0]!.id, 'rejected', 'Ada', 'Checks are still pending.');
    const result = await pending;
    expect(text(result)).toMatch(/Ada rejected this call in Proctor\. Their note: "Checks are still pending"\./);
  });

  it('records an agent that stops waiting, and never runs its held call', async () => {
    const controller = new AbortController();
    const pending = gw.pipeline.handle({
      agentId: 'claude-code',
      sessionId: 'ses_test',
      exposedName: 'db__query',
      args: { sql: "UPDATE users SET plan = 'free' WHERE id = 4" },
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(gw.store.listHeld()).toHaveLength(1));
    const held = gw.store.listHeld()[0]!;
    controller.abort();
    expect(text(await pending)).toMatch(/^Not delivered: the agent stopped waiting/);
    expect(gw.store.getCall(held.id)).toMatchObject({
      outcome: 'timed_out',
      approval: { by: null, note: 'The agent stopped waiting before anyone decided, so Proctor never ran it.' },
    });
    expect(text(await call('db__query', { sql: 'SELECT plan FROM users WHERE id = 4' }))).toMatch(/business/);
  });

  it('fails closed on tools nobody provides', async () => {
    const result = await call('payments__refund', { amount: 100 });
    expect(result.isError).toBe(true);
    expect(gw.store.listCalls({ limit: 1 }).items[0]?.ruleId).toBe('unknown-tool');
  });

  it('never writes a credential from the arguments into the ledger', async () => {
    const token = 'xoxb-' + '1234567890-abcdefghijkl';
    await call('slack__post_message', { channel: '#eng-alerts', text: `token ${token}` });
    for (const entry of gw.store.iterateLedger()) expect(JSON.stringify(entry.payload)).not.toContain(token);
  });

  it('keeps the chain verifiable after all of the above', () => {
    expect(gw.store.verify()).toMatchObject({ ok: true });
  });
});

describe('HTTP surface', () => {
  let gw: Gateway;
  let url: string;
  beforeAll(async () => {
    gw = makeGateway();
    await gw.prepare();
    url = await gw.listen();
  });
  afterAll(() => gw.close());

  it('rejects agents without a valid key', async () => {
    const res = await fetch(`${url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(401);
    const bad = await fetch(`${url}/mcp`, { method: 'POST', headers: { authorization: 'Bearer nope', 'content-type': 'application/json' }, body: '{}' });
    expect(bad.status).toBe(401);
  });

  it('serves the proxied tools to a real MCP client and enforces policy', async () => {
    const client = new Client({ name: 'test-agent', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${KEY}` } } }),
    );
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(['db__query', 'github__get_issue', 'fs__read_file', 'slack__post_message']));
    const ok = await client.callTool({ name: 'fs__read_file', arguments: { path: 'README.md' } });
    expect(ok.isError).toBeFalsy();
    const denied = await client.callTool({ name: 'fs__read_file', arguments: { path: '.env' } });
    expect(denied.isError).toBe(true);
    await client.close();
    const latest = gw.store.listCalls({ limit: 2 }).items;
    expect(latest.map((c) => c.agentId)).toEqual(['claude-code', 'claude-code']);
  });

  it('keeps the API behind sign-in and CSRF checks', async () => {
    expect((await fetch(`${url}/api/overview`)).status).toBe(401);
    const login = await fetch(`${url}/api/auth/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: ADMIN, name: 'Ada' }),
    });
    expect(login.status).toBe(200);
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    expect(login.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Strict/);
    const overview = await fetch(`${url}/api/overview`, { headers: { cookie } });
    expect(overview.status).toBe(200);
    const body = (await overview.json()) as { totals: { calls: number }; upstreams: unknown[] };
    expect(body.upstreams).toHaveLength(4);
    const noCsrf = await fetch(`${url}/api/ledger/verify`, { method: 'POST', headers: { cookie } });
    expect(noCsrf.status).toBe(403);
    const verified = await fetch(`${url}/api/ledger/verify`, { method: 'POST', headers: { cookie, 'x-proctor-csrf': '1' } });
    expect(((await verified.json()) as { ok: boolean }).ok).toBe(true);
    const wrong = await fetch(`${url}/api/auth/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'wrong-token', name: 'Mallory' }),
    });
    expect(wrong.status).toBe(401);
  });

  it('answers a dry run from the policy without calling the tool', async () => {
    const res = await fetch(`${url}/api/policy/test`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ADMIN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ tool: 'db.query', args: { sql: 'TRUNCATE orders' } }),
    });
    expect(await res.json()).toMatchObject({ decision: 'deny', ruleId: 'sql-drop-truncate', toolKnown: true });
  });

  it('exports an evidence report', async () => {
    const res = await fetch(`${url}/api/report?format=md`, { headers: { authorization: `Bearer ${ADMIN}` } });
    expect(res.headers.get('content-disposition')).toMatch(/proctor-evidence-/);
    expect(await res.text()).toMatch(/# Proctor evidence report/);
  });
});

describe('approval broker', () => {
  it('says why a held call ended without a decision', async () => {
    const broker = new ApprovalBroker();
    expect(await broker.wait('call_timeout', 10).result).toMatchObject({ verdict: 'timed_out', lapse: 'timeout', by: null });

    const controller = new AbortController();
    const left = broker.wait('call_left', 60_000, controller.signal).result;
    const shutdown = broker.wait('call_shutdown', 60_000).result;
    controller.abort();
    broker.rejectAll();
    expect(await left).toMatchObject({ verdict: 'timed_out', lapse: 'agent_left' });
    expect(await shutdown).toMatchObject({ verdict: 'timed_out', lapse: 'shutdown', note: expect.stringMatching(/shut down/) });
    expect(broker.size).toBe(0);
  });
});
