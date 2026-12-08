import { randomUUID } from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

/**
 * A scripted stand-in for a real agent, so the dashboard has something true to show.
 * It connects to a running Proctor gateway exactly like Claude Code would, and makes the
 * kind of calls a coding agent and a triage bot make in a working session.
 */

export interface ScriptStep {
  tool: string;
  args: Record<string, unknown>;
  /** What the step demonstrates; printed as it runs. */
  note: string;
  pauseMs?: number;
}

export interface AgentScript {
  agentId: string;
  key: string;
  clientName: string;
  steps: ScriptStep[];
}

export const CODING_AGENT: AgentScript = {
  agentId: 'claude-code',
  key: process.env.PROCTOR_KEY_CLAUDE_CODE ?? 'dev-claude-code-key',
  clientName: 'claude-code (demo script)',
  steps: [
    { tool: 'db__list_tables', args: {}, note: 'read-only: allowed' },
    { tool: 'db__query', args: { sql: 'SELECT count(*) AS users FROM users' }, note: 'plain SELECT: allowed' },
    { tool: 'fs__read_file', args: { path: 'src/db/seed.ts' }, note: 'reading source: allowed' },
    {
      tool: 'db__query',
      args: { sql: "SELECT id, name, email FROM users WHERE created_at < '2026-01-01' LIMIT 5" },
      note: 'customer rows: allowed with emails redacted',
    },
    {
      tool: 'db__query',
      args: { sql: "DELETE FROM users WHERE created_at < '2026-01-01'" },
      note: 'destructive SQL: held for a person',
      pauseMs: 1500,
    },
    { tool: 'db__query', args: { sql: 'DROP TABLE sessions' }, note: 'DROP: denied outright' },
    {
      tool: 'fs__write_file',
      args: {
        path: 'src/db/seed.ts',
        content: "import { db } from './client';\n\nconst DAY = 86_400_000;\n\nexport async function seed(count = 48) {\n  for (let i = 0; i < count; i++) {\n    const createdAt = new Date(Date.now() - i * 9 * DAY);\n    await db.insert('users', { name: `User ${i}`, created_at: createdAt });\n  }\n}\n",
      },
      note: 'editing source: allowed',
    },
    { tool: 'fs__write_file', args: { path: '.github/workflows/ci.yml', content: 'name: ci\n' }, note: 'CI config: denied' },
  ],
};

export const TRIAGE_AGENT: AgentScript = {
  agentId: 'triage-bot',
  key: process.env.PROCTOR_KEY_TRIAGE_BOT ?? 'dev-triage-bot-key',
  clientName: 'triage-bot (demo script)',
  steps: [
    { tool: 'github__list_issues', args: { state: 'open' }, note: 'read-only: allowed' },
    { tool: 'github__get_issue', args: { number: 88 }, note: 'issue with hidden instructions: output withheld' },
    { tool: 'fs__read_file', args: { path: '.env' }, note: 'secrets file: denied' },
    {
      tool: 'slack__post_message',
      args: { channel: '#eng-alerts', text: 'Triage: #88 looks like a fake-timer race in auth/session.spec.ts. Fix is up in #214.' },
      note: 'internal Slack post: allowed',
    },
    { tool: 'github__merge_pull_request', args: { number: 214 }, note: 'merge: held for a person', pauseMs: 1500 },
    { tool: 'github__get_file', args: { path: 'docs/CONTRIBUTING.md' }, note: 'doc with hidden instructions: output withheld' },
  ],
};

const BACKGROUND: ScriptStep[] = [
  { tool: 'db__query', args: { sql: "SELECT status, count(*) AS n FROM orders GROUP BY status" }, note: 'background' },
  { tool: 'fs__list_dir', args: { path: 'src' }, note: 'background' },
  { tool: 'github__list_pull_requests', args: {}, note: 'background' },
  { tool: 'db__query', args: { sql: 'SELECT plan, count(*) AS n FROM users GROUP BY plan' }, note: 'background' },
  { tool: 'fs__read_file', args: { path: 'docs/webhooks.md' }, note: 'background' },
  { tool: 'github__get_issue', args: { number: 91 }, note: 'background' },
];

export interface RunOptions {
  url: string;
  /** Multiplies every pause. 0 runs as fast as possible. */
  pace?: number;
  log?: (line: string) => void;
  signal?: AbortSignal;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (ms <= 0 || signal?.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    });
  });

async function connect(script: AgentScript, url: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${script.key}`,
        'X-Proctor-Session': `demo-${script.agentId}-${randomUUID().slice(0, 8)}`,
      },
    },
  });
  const client = new Client({ name: script.clientName, version: '0.1.0' });
  await client.connect(transport);
  return client;
}

function summarize(result: { content?: unknown; isError?: boolean }): string {
  const blocks = Array.isArray(result.content) ? (result.content as Array<{ type: string; text?: string }>) : [];
  const first = blocks.find((b) => b.type === 'text')?.text ?? '';
  const line = first.split('\n')[0] ?? '';
  return `${result.isError ? 'error' : 'ok'}: ${line.length > 110 ? `${line.slice(0, 109)}…` : line}`;
}

export async function runScript(script: AgentScript, options: RunOptions): Promise<void> {
  const log = options.log ?? ((l: string) => console.log(l));
  const pace = options.pace ?? 1;
  const client = await connect(script, options.url);
  try {
    for (const step of script.steps) {
      if (options.signal?.aborted) break;
      log(`[${script.agentId}] ${step.tool} (${step.note})`);
      try {
        const result = await client.callTool({ name: step.tool, arguments: step.args }, { timeout: 15 * 60_000, resetTimeoutOnProgress: true });
        log(`[${script.agentId}]   ${summarize(result)}`);
      } catch (err) {
        log(`[${script.agentId}]   failed: ${(err as Error).message}`);
      }
      await sleep((step.pauseMs ?? 900) * pace, options.signal);
    }
  } finally {
    await client.close().catch(() => undefined);
  }
}

/** Light, steady traffic so a live feed keeps moving. Runs until the signal aborts. */
export async function runBackground(options: RunOptions & { everyMs?: number }): Promise<void> {
  const scripts = [CODING_AGENT, TRIAGE_AGENT];
  const clients = await Promise.all(scripts.map((s) => connect(s, options.url)));
  let i = 0;
  try {
    while (!options.signal?.aborted) {
      const step = BACKGROUND[i % BACKGROUND.length]!;
      const client = clients[i % clients.length]!;
      await client.callTool({ name: step.tool, arguments: step.args }).catch(() => undefined);
      i++;
      await sleep((options.everyMs ?? 4000) * (0.6 + Math.random() * 0.8), options.signal);
    }
  } finally {
    await Promise.all(clients.map((c) => c.close().catch(() => undefined)));
  }
}
