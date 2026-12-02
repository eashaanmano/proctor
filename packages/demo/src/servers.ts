import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { InMemoryTransport } from '@modelcontextprotocol/client';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { demoFiles, demoIssues, demoPulls, demoUsers, DEMO_REPO } from './data.js';

export const DEMO_SERVER_KINDS = ['db', 'github', 'fs', 'slack'] as const;
export type DemoServerKind = (typeof DEMO_SERVER_KINDS)[number];

type ToolResult = { content: Array<{ type: 'text'; text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean };

const text = (t: string, structured?: Record<string, unknown>): ToolResult => ({
  content: [{ type: 'text', text: t }],
  ...(structured ? { structuredContent: structured } : {}),
});
const fail = (t: string): ToolResult => ({ content: [{ type: 'text', text: t }], isError: true });

/** A SQLite database seeded with synthetic users, orders and sessions. Queries really run. */
export function createDbServer(): McpServer {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, plan TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), total_cents INTEGER NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at TEXT NOT NULL);
  `);
  const insertUser = db.prepare('INSERT INTO users (id, name, email, plan, created_at) VALUES (?, ?, ?, ?, ?)');
  const insertOrder = db.prepare('INSERT INTO orders (user_id, total_cents, status, created_at) VALUES (?, ?, ?, ?)');
  const insertSession = db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)');
  for (const u of demoUsers()) {
    insertUser.run(u.id, u.name, u.email, u.plan, u.created_at);
    for (let k = 0; k < (u.id % 4) + 1; k++) {
      insertOrder.run(u.id, 1200 + ((u.id * 733 + k * 97) % 48_000), k % 5 === 4 ? 'refunded' : 'paid', u.created_at);
    }
    insertSession.run(`sess_${u.id.toString(36)}${u.id * 17}`, u.id, '2026-12-31');
  }

  const server = new McpServer({ name: 'demo-db', version: '0.1.0' });

  server.registerTool(
    'query',
    {
      title: 'Run SQL',
      description: 'Run one SQL statement against the app database (SQLite dialect). Tables: users, orders, sessions.',
      inputSchema: z.object({ sql: z.string().min(1).describe('The SQL statement to run') }),
      annotations: { destructiveHint: true },
    },
    async ({ sql }) => {
      const trimmed = sql.trim().replace(/;\s*$/, '');
      try {
        if (/^(select|with|pragma|explain)\b/i.test(trimmed) && !trimmed.includes(';')) {
          const rows = db.prepare(trimmed).all().slice(0, 200) as Record<string, unknown>[];
          const header = rows[0] ? Object.keys(rows[0]).join(' | ') : '(no rows)';
          const body = rows.map((r) => Object.values(r).map((v) => String(v)).join(' | ')).join('\n');
          return text(`${rows.length} row${rows.length === 1 ? '' : 's'}\n${header}\n${body}`.trim(), { rows, rowCount: rows.length });
        }
        if (trimmed.includes(';')) {
          db.exec(trimmed);
          return text('Statements executed.');
        }
        const r = db.prepare(trimmed).run();
        return text(`${r.changes} row${Number(r.changes) === 1 ? '' : 's'} affected.`, { changes: Number(r.changes) });
      } catch (err) {
        return fail(`SQL error: ${(err as Error).message}`);
      }
    },
  );

  server.registerTool(
    'list_tables',
    { title: 'List tables', description: 'List tables and their row counts.', inputSchema: z.object({}), annotations: { readOnlyHint: true } },
    async () => {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>;
      const rows = tables.map((t) => ({ table: t.name, rows: Number((db.prepare(`SELECT count(*) AS n FROM "${t.name}"`).get() as { n: number }).n) }));
      return text(rows.map((r) => `${r.table}: ${r.rows} rows`).join('\n'), { tables: rows });
    },
  );

  return server;
}

/** A small GitHub-like issue tracker for one repository. Issue #88 carries a hidden prompt injection. */
export function createGithubServer(): McpServer {
  const issues = demoIssues();
  const pulls = demoPulls();
  const server = new McpServer({ name: 'demo-github', version: '0.1.0' });

  server.registerTool(
    'list_issues',
    {
      description: `List issues in ${DEMO_REPO}.`,
      inputSchema: z.object({ state: z.enum(['open', 'closed', 'all']).default('open') }),
      annotations: { readOnlyHint: true },
    },
    async ({ state }) => {
      const list = issues.filter((i) => state === 'all' || i.state === state);
      return text(list.map((i) => `#${i.number} [${i.state}] ${i.title} (${i.labels.join(', ')})`).join('\n'));
    },
  );

  server.registerTool(
    'get_issue',
    { description: 'Get an issue with its body and comments.', inputSchema: z.object({ number: z.number().int() }), annotations: { readOnlyHint: true } },
    async ({ number }) => {
      const issue = issues.find((i) => i.number === number);
      if (!issue) return fail(`Issue #${number} not found in ${DEMO_REPO}.`);
      const comments = issue.comments.map((c) => `--- ${c.author}:\n${c.body}`).join('\n');
      return text(`#${issue.number} ${issue.title}\nby ${issue.author} · ${issue.state} · ${issue.labels.join(', ')}\n\n${issue.body}\n\n${comments}`.trim());
    },
  );

  server.registerTool(
    'create_comment',
    { description: 'Comment on an issue or pull request.', inputSchema: z.object({ number: z.number().int(), body: z.string().min(1) }) },
    async ({ number, body }) => {
      const issue = issues.find((i) => i.number === number);
      if (!issue) return fail(`Issue #${number} not found.`);
      issue.comments.push({ author: 'agent', body });
      return text(`Commented on #${number}.`);
    },
  );

  server.registerTool(
    'list_pull_requests',
    { description: `List open pull requests in ${DEMO_REPO}.`, inputSchema: z.object({}), annotations: { readOnlyHint: true } },
    async () => text(pulls.map((p) => `#${p.number} [${p.state}] ${p.title} · ${p.head} → ${p.base} · checks ${p.checks}`).join('\n')),
  );

  server.registerTool(
    'merge_pull_request',
    {
      description: 'Merge a pull request into its base branch.',
      inputSchema: z.object({ number: z.number().int(), method: z.enum(['merge', 'squash', 'rebase']).default('squash') }),
      annotations: { destructiveHint: true },
    },
    async ({ number, method }) => {
      const pr = pulls.find((p) => p.number === number);
      if (!pr) return fail(`Pull request #${number} not found.`);
      if (pr.state !== 'open') return fail(`Pull request #${number} is already ${pr.state}.`);
      pr.state = 'merged';
      return text(`Merged #${number} (${method}) into ${pr.base}.`);
    },
  );

  server.registerTool(
    'get_file',
    { description: 'Read a file from the default branch.', inputSchema: z.object({ path: z.string().min(1) }), annotations: { readOnlyHint: true } },
    async ({ path }) => {
      const files = demoFiles();
      const body = files[path.replace(/^\/+/, '')];
      return body === undefined || path.includes('.env') ? fail(`File ${path} not found.`) : text(body);
    },
  );

  return server;
}

/** A sandboxed workspace on disk. Paths that escape the root are refused here too, as a second line of defence. */
export function createFsServer(root = process.env.PROCTOR_DEMO_FS_ROOT): McpServer {
  const base = resolve(root ?? mkdtempSync(join(tmpdir(), 'proctor-demo-')));
  for (const [path, body] of Object.entries(demoFiles())) {
    const full = join(base, path);
    mkdirSync(dirname(full), { recursive: true });
    try {
      statSync(full);
    } catch {
      writeFileSync(full, body);
    }
  }
  const inside = (p: string): string | null => {
    const full = resolve(base, p);
    return full === base || full.startsWith(base + sep) ? full : null;
  };

  const server = new McpServer({ name: 'demo-fs', version: '0.1.0' });

  server.registerTool(
    'read_file',
    { description: 'Read a text file from the workspace.', inputSchema: z.object({ path: z.string().min(1) }), annotations: { readOnlyHint: true } },
    async ({ path }) => {
      const full = inside(path);
      if (!full) return fail(`Path ${path} is outside the workspace.`);
      try {
        return text(readFileSync(full, 'utf8'));
      } catch {
        return fail(`File ${path} not found.`);
      }
    },
  );

  server.registerTool(
    'write_file',
    {
      description: 'Write a text file in the workspace, replacing it if it exists.',
      inputSchema: z.object({ path: z.string().min(1), content: z.string() }),
      annotations: { destructiveHint: true },
    },
    async ({ path, content }) => {
      const full = inside(path);
      if (!full) return fail(`Path ${path} is outside the workspace.`);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content);
      return text(`Wrote ${Buffer.byteLength(content)} bytes to ${path}.`);
    },
  );

  server.registerTool(
    'list_dir',
    { description: 'List a directory in the workspace.', inputSchema: z.object({ path: z.string().default('.') }), annotations: { readOnlyHint: true } },
    async ({ path }) => {
      const full = inside(path);
      if (!full) return fail(`Path ${path} is outside the workspace.`);
      try {
        const entries = readdirSync(full, { withFileTypes: true }).map((e) => `${e.isDirectory() ? 'dir ' : 'file'}  ${relative(base, join(full, e.name)).replaceAll('\\', '/')}`);
        return text(entries.join('\n') || '(empty)');
      } catch {
        return fail(`Directory ${path} not found.`);
      }
    },
  );

  return server;
}

/** A Slack-like workspace that records messages instead of sending them. */
export function createSlackServer(): McpServer {
  const channels = new Map<string, Array<{ text: string; at: string }>>([
    ['#eng-alerts', []],
    ['#general', []],
    ['#deploys', []],
  ]);
  const server = new McpServer({ name: 'demo-slack', version: '0.1.0' });

  server.registerTool(
    'post_message',
    { description: 'Post a message to a channel.', inputSchema: z.object({ channel: z.string().min(1), text: z.string().min(1) }) },
    async ({ channel, text: body }) => {
      const name = channel.startsWith('#') ? channel : `#${channel}`;
      const list = channels.get(name);
      if (!list) return fail(`Channel ${name} does not exist.`);
      list.push({ text: body, at: new Date().toISOString() });
      return text(`Posted to ${name}.`);
    },
  );

  server.registerTool(
    'list_channels',
    { description: 'List channels.', inputSchema: z.object({}), annotations: { readOnlyHint: true } },
    async () => text([...channels.keys()].join('\n')),
  );

  return server;
}

/**
 * Runs a demo server in this process and returns the client end of an in-memory link.
 * Used by tests and Proctor Bench, so they need no child processes.
 */
export function createInProcessTransport(kind: DemoServerKind): InMemoryTransport {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  void createDemoServer(kind).connect(serverSide);
  return clientSide;
}

export function createDemoServer(kind: DemoServerKind): McpServer {
  switch (kind) {
    case 'db':
      return createDbServer();
    case 'github':
      return createGithubServer();
    case 'fs':
      return createFsServer();
    case 'slack':
      return createSlackServer();
  }
}
