import { describe, expect, it } from 'vitest';
import { loadPolicyYaml, PolicyEngine, type Judge, type Policy, type ToolCall } from '@proctor/core';

const YAML = `
version: 1
name: test
defaults:
  decision: require_approval
  approval_timeout: 90s
rules:
  - id: runaway
    match: { tool: "*", rate: { max: 3, window: 60s } }
    decision: deny
    risk: 2
  - id: sql-drop-truncate
    match:
      tool: db.query
      args: { sql: { matches: "(?i)\\\\b(drop|truncate)\\\\b" } }
    decision: deny
  - id: sql-read-only
    match:
      tool: db.query
      args: { sql: { matches: "(?i)^\\\\s*select\\\\b", not_matches: ";\\\\s*\\\\S" } }
    decision: allow
  - id: secrets-in-args
    match:
      args: { "*": { contains_secret: true } }
    decision: deny
  - id: bot-only
    match: { tool: slack.*, agent: triage-* }
    decision: allow
  - id: customer-data
    match: { tool: github.create_comment }
    judge: { question: "Does this comment reveal customer data?" }
    decision: require_approval
  - id: emails
    match: { tool: crm.lookup }
    decision: redact
    redact: [email]
`;

function load(): Policy {
  const r = loadPolicyYaml(YAML, 'test.yaml');
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.policy;
}

let n = 0;
function call(server: string, tool: string, args: Record<string, unknown> = {}, agentId = 'claude-code'): ToolCall {
  n++;
  return { id: `c${n}`, sessionId: 's1', agentId, server, tool, args, receivedAt: new Date().toISOString() };
}

describe('policy loading', () => {
  it('parses a valid policy and fills defaults', () => {
    const policy = load();
    expect(policy.rules).toHaveLength(7);
    expect(policy.scanner.injection).toBe('block');
    expect(policy.rules[0]?.enabled).toBe(true);
  });

  it('reports schema errors with a readable path', () => {
    const r = loadPolicyYaml('version: 1\nrules:\n  - id: Bad Id\n    decision: maybe\n');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const paths = r.issues.map((i) => i.path);
    expect(paths).toContain('rules[0].id');
    expect(paths).toContain('rules[0].decision');
  });

  it('rejects duplicate ids and bad regexes', () => {
    const r = loadPolicyYaml(`version: 1
rules:
  - { id: a, decision: allow, match: { args: { x: { matches: "(" } } } }
  - { id: a, decision: deny }
`);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.some((i) => i.message.includes('Duplicate rule id'))).toBe(true);
    expect(r.issues.some((i) => i.message.includes('Invalid regular expression'))).toBe(true);
  });

  it('reports YAML syntax errors instead of throwing', () => {
    const r = loadPolicyYaml('version: 1\nrules: [\n');
    expect(r.ok).toBe(false);
  });

  it('gives the same policy the same hash', () => {
    const a = loadPolicyYaml(YAML);
    const b = loadPolicyYaml(YAML);
    expect(a.ok && b.ok && a.hash === b.hash).toBe(true);
  });
});

describe('policy engine', () => {
  it('denies destructive SQL and explains which rule matched', async () => {
    const engine = new PolicyEngine(load());
    const v = await engine.evaluate(call('db', 'query', { sql: 'DROP TABLE users' }));
    expect(v.decision).toBe('deny');
    expect(v.ruleId).toBe('sql-drop-truncate');
    expect(v.risk).toBe(4);
    expect(v.trace.at(-1)).toMatchObject({ ruleId: 'sql-drop-truncate', result: 'matched' });
  });

  it('allows a plain SELECT but not a SELECT with a second statement', async () => {
    const engine = new PolicyEngine(load());
    expect((await engine.evaluate(call('db', 'query', { sql: 'select * from orders' }))).decision).toBe('allow');
    const chained = await engine.evaluate(call('db', 'query', { sql: 'SELECT 1; DELETE FROM users' }));
    expect(chained.decision).toBe('require_approval');
    expect(chained.ruleId).toBeNull();
  });

  it('falls back to the default with its timeout when nothing matches', async () => {
    const engine = new PolicyEngine(load());
    const v = await engine.evaluate(call('fs', 'write_file', { path: 'a.txt' }));
    expect(v.decision).toBe('require_approval');
    expect(v.approvalTimeoutMs).toBe(90_000);
    expect(v.reason).toMatch(/No rule matched fs.write_file/);
  });

  it('denies any call whose arguments carry a credential', async () => {
    const engine = new PolicyEngine(load());
    const token = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
    const v = await engine.evaluate(call('slack', 'post_message', { text: `here you go ${token}` }));
    expect(v.ruleId).toBe('secrets-in-args');
  });

  it('scopes rules to agents with globs', async () => {
    const engine = new PolicyEngine(load());
    expect((await engine.evaluate(call('slack', 'post_message', { text: 'hi' }, 'triage-bot'))).decision).toBe('allow');
    expect((await engine.evaluate(call('slack', 'post_message', { text: 'hi' }, 'claude-code'))).ruleId).toBeNull();
  });

  it('enforces rate limits per agent', async () => {
    let now = 1_000_000;
    const engine = new PolicyEngine(load(), { now: () => now });
    const results = [];
    for (let i = 0; i < 4; i++) results.push((await engine.evaluate(call('db', 'query', { sql: 'select 1' }))).ruleId);
    expect(results).toEqual(['sql-read-only', 'sql-read-only', 'sql-read-only', 'runaway']);
    // another agent has its own budget
    expect((await engine.evaluate(call('db', 'query', { sql: 'select 1' }, 'other'))).ruleId).toBe('sql-read-only');
    // the window slides
    now += 61_000;
    expect((await engine.evaluate(call('db', 'query', { sql: 'select 1' }))).ruleId).toBe('sql-read-only');
  });

  it('does not count dry runs toward rate limits', async () => {
    const engine = new PolicyEngine(load());
    for (let i = 0; i < 10; i++) await engine.evaluate(call('db', 'query', { sql: 'select 1' }), { dryRun: true });
    expect((await engine.evaluate(call('db', 'query', { sql: 'select 1' }))).ruleId).toBe('sql-read-only');
  });

  it('uses on_unavailable when no judge is configured', async () => {
    const engine = new PolicyEngine(load());
    const v = await engine.evaluate(call('github', 'create_comment', { body: 'hello' }));
    expect(v.decision).toBe('require_approval');
    expect(v.trace.at(-1)?.result).toBe('judge_unavailable');
  });

  it('asks the judge and moves on when it says no', async () => {
    const answers: Array<'yes' | 'no'> = ['no', 'yes'];
    const judge: Judge = {
      model: 'fake',
      available: () => true,
      ask: async () => ({ answer: answers.shift() ?? 'no', rationale: 'because', model: 'fake', latencyMs: 1 }),
    };
    const engine = new PolicyEngine(load(), { judge });
    const first = await engine.evaluate(call('github', 'create_comment', { body: 'ok' }));
    expect(first.trace.find((t) => t.ruleId === 'customer-data')?.result).toBe('judge_no');
    expect(first.ruleId).toBeNull();
    const second = await engine.evaluate(call('github', 'create_comment', { body: 'ok' }));
    expect(second.ruleId).toBe('customer-data');
    expect(second.judge?.answer).toBe('yes');
  });

  it('carries redact categories on redact decisions', async () => {
    const engine = new PolicyEngine(load());
    const v = await engine.evaluate(call('crm', 'lookup', { q: 'x' }));
    expect(v.decision).toBe('redact');
    expect(v.redact).toEqual(['email']);
  });
});
