import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createInProcessTransport, DEMO_SERVER_KINDS } from '@proctor/demo';
import { Gateway, parseConfig } from '@proctor/gateway';

const POLICY = fileURLToPath(new URL('../../../policies/default.yaml', import.meta.url));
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
