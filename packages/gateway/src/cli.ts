#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { formatDuration, loadPolicyYaml, PolicyEngine, renderEvidenceMarkdown, RISK_LABELS } from '@proctor/core';
import { runBridge } from './bridge.js';
import { ConfigError, loadConfigFile, publicUrl } from './config.js';
import { Gateway, VERSION } from './gateway.js';
import { AgentDirectory } from './mcp-endpoint.js';
import { PolicyLoadError, PolicyManager } from './policy-manager.js';
import { buildEvidence } from './report.js';
import { Store } from './store.js';
import { CONFIG_TEMPLATE, POLICY_TEMPLATE } from './templates.js';

const HELP = `Proctor ${VERSION}: a firewall and flight recorder for AI agents.

Usage: proctor <command> [options]

Commands:
  start                    Run the gateway: MCP endpoint, dashboard and API
  connect --agent <id>     Bridge a stdio-only agent to a running gateway
  verify                   Recompute the ledger's hash chain and report the first break
  report                   Write an evidence report (Markdown or JSON)
  policy check [file]      Validate a policy file and list its rules
  policy test              Show what the policy decides for one call, without running it
  init                     Create proctor.config.yaml and a starter policy here

Options:
  -c, --config <file>      Config file (default: ./proctor.config.yaml)
  -h, --help               Show help

Examples:
  proctor start
  proctor connect --agent claude-code --key "$PROCTOR_KEY_CLAUDE_CODE"
  proctor verify --json
  proctor report --from 2026-11-01 --format md -o evidence.md
  proctor policy test --tool db.query --args '{"sql":"DROP TABLE users"}'
`;

const out = (s = '') => process.stdout.write(`${s}\n`);
const err = (s = '') => process.stderr.write(`${s}\n`);

const OPTIONS = {
  config: { type: 'string', short: 'c' },
  help: { type: 'boolean', short: 'h', default: false },
  json: { type: 'boolean', default: false },
  agent: { type: 'string' },
  key: { type: 'string' },
  url: { type: 'string' },
  tool: { type: 'string' },
  args: { type: 'string' },
  from: { type: 'string' },
  to: { type: 'string' },
  format: { type: 'string', default: 'md' },
  output: { type: 'string', short: 'o' },
  force: { type: 'boolean', default: false },
} as const;

function configPath(value: string | undefined): string {
  return resolve(value ?? process.env.PROCTOR_CONFIG ?? 'proctor.config.yaml');
}

async function cmdStart(values: { config?: string | undefined }): Promise<void> {
  const config = loadConfigFile(configPath(values.config));
  const gateway = new Gateway({ config });
  await gateway.prepare();
  const url = await gateway.listen();

  const up = gateway.upstreams.statuses();
  const tools = (n: number) => `${n} tool${n === 1 ? '' : 's'}`;
  const rel = (p: string) => relative(process.cwd(), p) || p;
  out('');
  out(`  Proctor ${VERSION} is running`);
  out('');
  out(`  Dashboard   ${url}/#token=${gateway.adminToken}`);
  out(`  MCP         ${url}/mcp`);
  out(`  Policy      ${rel(gateway.policy.path)} · ${gateway.policy.policy.rules.length} rules · ${gateway.policy.hash.slice(0, 12)}`);
  out(`  Upstreams   ${up.map((u) => `${u.name} (${u.status === 'connected' ? tools(u.tools.length) : u.status})`).join(' · ') || 'none configured'}`);
  out(`  Agents      ${gateway.agents.list().map((a) => a.id).join(', ') || 'none: add one to the config'}`);
  out(`  Judge       ${gateway.judge?.available() ? gateway.judge.model : 'off (set ANTHROPIC_API_KEY to enable judge rules)'}`);
  out(`  Ledger      ${rel(join(config.paths.dataDir, 'proctor.db'))} · ${gateway.store.hmac ? 'HMAC-SHA256' : 'SHA-256'}`);
  out('');
  out('  Connect Claude Code (HTTP):');
  out(`    claude mcp add --transport http proctor ${url}/mcp --header "Authorization: Bearer <agent key>"`);
  out('  Or any stdio-only agent:');
  out(`    proctor connect --agent <id> --key <agent key> --url ${url}/mcp`);
  out('');

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    err(`\n[proctor] ${signal} received, rejecting held calls and shutting down`);
    await gateway.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

async function cmdConnect(values: { agent?: string | undefined; key?: string | undefined; url?: string | undefined; config?: string | undefined }): Promise<void> {
  const key = values.key ?? process.env.PROCTOR_AGENT_KEY;
  if (!key) throw new ConfigError('Pass the agent key with --key or the PROCTOR_AGENT_KEY environment variable.');
  let url = values.url ?? process.env.PROCTOR_URL;
  if (!url) {
    const path = configPath(values.config);
    url = existsSync(path) ? `${publicUrl(loadConfigFile(path))}/mcp` : 'http://127.0.0.1:4100/mcp';
  }
  await runBridge({ url, key, ...(values.agent ? { agentId: values.agent } : {}) });
}

function openStore(config: ReturnType<typeof loadConfigFile>): Store {
  const db = join(config.paths.dataDir, 'proctor.db');
  if (!existsSync(db)) throw new ConfigError(`No ledger found at ${db}. Start the gateway first.`);
  return new Store(db, process.env[config.ledger.hmac_key_env] || undefined, { readOnly: true });
}

function cmdVerify(values: { config?: string | undefined; json: boolean }): void {
  const config = loadConfigFile(configPath(values.config));
  const store = openStore(config);
  const v = store.verify();
  store.close();
  if (values.json) out(JSON.stringify(v, null, 2));
  else {
    out(v.ok ? `✓ ${v.message}` : `✗ ${v.message}`);
    out(`  head #${v.headSeq} ${v.headHash}`);
    if (v.firstBad) out(`  expected ${v.firstBad.expected}\n  found    ${v.firstBad.actual}`);
  }
  process.exitCode = v.ok ? 0 : 1;
}

function cmdReport(values: { config?: string | undefined; from?: string | undefined; to?: string | undefined; format: string; output?: string | undefined }): void {
  const config = loadConfigFile(configPath(values.config));
  const store = openStore(config);
  const policy = new PolicyManager(config.paths.policy, undefined);
  const agents = new AgentDirectory(
    config.agents.map((a) => ({ id: a.id, name: a.name ?? a.id, keySha256: a.key_sha256 ?? createHash('sha256').update(a.key!).digest('hex') })),
  );
  store.setAgentNames(agents.names());
  const to = values.to ? new Date(values.to) : new Date();
  const from = values.from ? new Date(values.from) : new Date(to.getTime() - 7 * 86_400_000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new ConfigError('Use ISO dates for --from and --to, like 2026-11-01.');
  const data = buildEvidence(store, policy, agents, from, to);
  store.close();
  const text = values.format === 'json' ? JSON.stringify(data, null, 2) : renderEvidenceMarkdown(data);
  if (values.output) {
    mkdirSync(dirname(resolve(values.output)), { recursive: true });
    writeFileSync(values.output, text);
    err(`Wrote ${values.output} (${data.totals.calls} calls, ledger ${data.ledger.ok ? 'verified' : 'BROKEN'})`);
  } else out(text);
}

function cmdPolicyCheck(file: string | undefined, values: { config?: string | undefined }): void {
  const path = file ? resolve(file) : loadConfigFile(configPath(values.config)).paths.policy;
  const result = loadPolicyYaml(readFileSync(path, 'utf8'), path);
  if (!result.ok) {
    err(`✗ ${relative(process.cwd(), path)} has ${result.issues.length} problem(s):`);
    for (const i of result.issues) err(`  ${i.path}: ${i.message}`);
    process.exitCode = 1;
    return;
  }
  const p = result.policy;
  out(`✓ ${relative(process.cwd(), path)} · ${p.rules.length} rules · default ${p.defaults.decision} · ${result.hash.slice(0, 12)}`);
  for (const r of p.rules) {
    const tools = r.match.tool ? (Array.isArray(r.match.tool) ? r.match.tool.join(',') : r.match.tool) : '*';
    out(`  ${r.enabled ? ' ' : '-'} ${r.id.padEnd(30)} ${r.decision.padEnd(17)} ${tools}`);
  }
}

async function cmdPolicyTest(values: { config?: string | undefined; tool?: string | undefined; args?: string | undefined; agent?: string | undefined; json: boolean }): Promise<void> {
  if (!values.tool) throw new ConfigError('Name the tool with --tool, like --tool db.query');
  let args: Record<string, unknown> = {};
  if (values.args) {
    try {
      args = JSON.parse(values.args) as Record<string, unknown>;
    } catch {
      throw new ConfigError('--args must be a JSON object, like \'{"sql":"select 1"}\'');
    }
  }
  const config = loadConfigFile(configPath(values.config));
  const policy = loadPolicyYaml(readFileSync(config.paths.policy, 'utf8'), config.paths.policy);
  if (!policy.ok) throw new PolicyLoadError(config.paths.policy, policy.issues);
  const [server, ...rest] = values.tool.replace('__', '.').split('.');
  const engine = new PolicyEngine(policy.policy);
  const v = await engine.evaluate(
    { id: 'cli', sessionId: 'cli', agentId: values.agent ?? config.agents[0]?.id ?? 'agent', server: server ?? '', tool: rest.join('.'), args, receivedAt: new Date().toISOString() },
    { dryRun: true },
  );
  if (values.json) {
    out(JSON.stringify(v, null, 2));
    return;
  }
  out(`${v.decision.toUpperCase()}  rule ${v.ruleId ?? '(default)'}  risk ${RISK_LABELS[v.risk]}`);
  out(`  ${v.reason}`);
  if (v.decision === 'require_approval') out(`  A person has ${formatDuration(v.approvalTimeoutMs)} to decide.`);
  for (const step of v.trace) out(`  ${step.result === 'matched' ? '→' : ' '} ${step.ruleId}: ${step.result}${step.detail ? ` (${step.detail})` : ''}`);
}

function cmdInit(values: { force: boolean }): void {
  const files: Array<[string, string]> = [
    ['proctor.config.yaml', CONFIG_TEMPLATE],
    ['policies/default.yaml', POLICY_TEMPLATE],
  ];
  for (const [path, body] of files) {
    if (existsSync(path) && !values.force) {
      err(`  skipped ${path} (exists; use --force to overwrite)`);
      continue;
    }
    mkdirSync(dirname(resolve(path)), { recursive: true });
    writeFileSync(path, body);
    out(`  wrote ${path}`);
  }
  out('\nNext: set PROCTOR_KEY_CLAUDE_CODE to a long random string, then run "proctor start".');
}

function cmdTamper(seq: string | undefined, values: { config?: string | undefined }): void {
  const n = Number(seq);
  if (!Number.isInteger(n) || n < 1) throw new ConfigError('Usage: proctor dev tamper <seq>');
  const config = loadConfigFile(configPath(values.config));
  const store = new Store(join(config.paths.dataDir, 'proctor.db'), process.env[config.ledger.hmac_key_env] || undefined);
  const ok = store.tamper(n);
  store.close();
  if (!ok) throw new ConfigError(`No ledger entry #${n}`);
  err(`Edited ledger entry #${n} in place (demo only). Run "proctor verify" to see it caught.`);
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: OPTIONS });
  const [command, sub, arg] = positionals;
  if (!command || values.help) return void out(HELP);
  if (command === '--version' || command === 'version') return void out(VERSION);

  switch (command) {
    case 'start':
      return cmdStart(values);
    case 'connect':
      return cmdConnect(values);
    case 'verify':
      return cmdVerify(values);
    case 'report':
      return cmdReport(values);
    case 'init':
      return cmdInit(values);
    case 'policy':
      if (sub === 'check') return cmdPolicyCheck(arg, values);
      if (sub === 'test') return cmdPolicyTest(values);
      throw new ConfigError('Usage: proctor policy check [file] | proctor policy test --tool <server.tool> [--args JSON]');
    case 'dev':
      if (sub === 'tamper') return cmdTamper(arg, values);
      throw new ConfigError('Usage: proctor dev tamper <seq>');
    default:
      throw new ConfigError(`Unknown command "${command}". Run "proctor --help".`);
  }
}

main().catch((e: unknown) => {
  if (e instanceof ConfigError || e instanceof PolicyLoadError) err(`proctor: ${e.message}`);
  else err(`proctor: ${(e as Error).stack ?? e}`);
  process.exitCode = 1;
});
