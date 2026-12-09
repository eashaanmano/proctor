import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { toNodeHandler } from '@modelcontextprotocol/node';
import type { Judge } from '@proctor/core';
import { ApiRouter, sendJson } from './api.js';
import { ApprovalBroker, LAPSE_NOTES } from './approvals.js';
import { AdminAuth } from './auth.js';
import { publicUrl, type ProctorConfig } from './config.js';
import { EventBus } from './events.js';
import { randomToken } from './ids.js';
import { AnthropicJudge } from './judge.js';
import { logger } from './log.js';
import { AgentDirectory, createMcpEndpoint, localhostAllowedHostnames, localhostAllowedOrigins } from './mcp-endpoint.js';
import { notifySlackApproval } from './notify.js';
import { CallPipeline } from './pipeline.js';
import { PolicyManager } from './policy-manager.js';
import { SessionTracker } from './sessions.js';
import { serveStatic } from './static.js';
import { Store } from './store.js';
import { UpstreamManager, type UpstreamSpec } from './upstreams.js';

export const VERSION = '0.1.0';
const log = logger('gateway');

export interface GatewayOptions {
  config: ProctorConfig;
  /** Replace the configured upstreams (tests and the bench run them in-process). */
  upstreams?: UpstreamSpec[];
  /** `null` disables the judge; omit to use the configured Anthropic judge. */
  judge?: Judge | null;
  /** Use an in-memory database instead of the data directory. */
  inMemory?: boolean;
  adminToken?: string;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function loadOrCreateAdminToken(config: ProctorConfig): { token: string; source: string } {
  if (config.dashboard.admin_token) return { token: config.dashboard.admin_token, source: 'config' };
  if (process.env.PROCTOR_ADMIN_TOKEN) return { token: process.env.PROCTOR_ADMIN_TOKEN, source: 'PROCTOR_ADMIN_TOKEN' };
  const file = join(config.paths.dataDir, 'admin-token');
  if (existsSync(file)) return { token: readFileSync(file, 'utf8').trim(), source: file };
  mkdirSync(config.paths.dataDir, { recursive: true });
  const token = randomToken(24);
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  return { token, source: file };
}

export class Gateway {
  readonly store: Store;
  readonly bus = new EventBus();
  readonly approvals = new ApprovalBroker();
  readonly upstreams: UpstreamManager;
  readonly policy: PolicyManager;
  readonly agents: AgentDirectory;
  readonly pipeline: CallPipeline;
  readonly sessions: SessionTracker;
  readonly adminToken: string;
  readonly judge: Judge | null;
  private readonly api: ApiRouter;
  private readonly auth: AdminAuth;
  private http: HttpServer | null = null;
  private boundPort: number | null = null;
  private verifier: NodeJS.Timeout | null = null;

  constructor(private readonly options: GatewayOptions) {
    const { config } = options;
    const ledgerKey = process.env[config.ledger.hmac_key_env] || undefined;
    this.store = new Store(options.inMemory ? ':memory:' : join(config.paths.dataDir, 'proctor.db'), ledgerKey);

    this.judge =
      options.judge !== undefined ? options.judge : config.judge.enabled ? new AnthropicJudge(config.judge.model, config.judge.timeout) : null;
    if (this.judge && !this.judge.available()) log.info('No Anthropic credential found; judge rules will use their on_unavailable decision');

    this.policy = new PolicyManager(config.paths.policy, this.judge ?? undefined, (brief, changed) => {
      if (changed) {
        this.store.append({
          ts: new Date().toISOString(),
          type: 'policy.loaded',
          sessionId: null,
          agentId: null,
          callId: null,
          payload: { name: brief.name, hash: brief.hash, rules: brief.rules },
        });
      }
      this.bus.publish({ type: 'policy', policy: brief });
    });

    this.agents = new AgentDirectory(
      config.agents.map((a) => ({
        id: a.id,
        name: a.name ?? a.id,
        keySha256: a.key_sha256 ?? createHash('sha256').update(a.key!, 'utf8').digest('hex'),
      })),
    );
    this.store.setAgentNames(this.agents.names());

    this.upstreams = new UpstreamManager(
      options.upstreams ??
        config.upstreams.map((u) => ({
          name: u.name,
          enabled: u.enabled,
          timeoutMs: u.timeout,
          ...(u.command ? { command: u.command, args: u.args, env: u.env, cwd: u.cwd ?? config.paths.base } : {}),
          ...(u.url ? { url: u.url, headers: u.headers } : {}),
        })),
    );
    this.upstreams.onStatus((upstream) => this.bus.publish({ type: 'upstream', upstream }));

    this.sessions = new SessionTracker(this.store, config.sessions.idle_timeout, (id) => {
      const session = this.store.getSession(id);
      if (!session) return;
      this.store.append({
        ts: session.startedAt,
        type: 'session.started',
        sessionId: id,
        agentId: session.agentId,
        callId: null,
        payload: { client: session.client, transport: session.transport },
      });
      this.bus.publish({ type: 'session', session });
    });

    const webhook = config.notifications.slack_webhook_url;
    this.pipeline = new CallPipeline({
      store: this.store,
      upstreams: this.upstreams,
      approvals: this.approvals,
      bus: this.bus,
      engine: () => this.policy.engine,
      scanner: () => this.policy.scanner,
      policyHash: () => this.policy.hash,
      dashboardUrl: () => this.url,
      ...(webhook ? { onHeld: (call, timeoutMs) => void notifySlackApproval(webhook, call, this.url, timeoutMs) } : {}),
    });

    const token = options.adminToken ? { token: options.adminToken, source: 'options' } : loadOrCreateAdminToken(config);
    this.adminToken = token.token;
    this.auth = new AdminAuth(this.adminToken, publicUrl(config).startsWith('https://'));
    this.api = new ApiRouter({
      store: this.store,
      auth: this.auth,
      bus: this.bus,
      approvals: this.approvals,
      policy: this.policy,
      agents: this.agents,
      upstreams: this.upstreams,
      judge: { enabled: Boolean(this.judge?.available()), model: this.judge?.available() ? this.judge.model : null },
      version: VERSION,
    });
  }

  get url(): string {
    return publicUrl(this.options.config, this.boundPort ?? undefined);
  }

  /** Verifies the ledger, closes out calls a previous process left open, and connects upstreams. */
  async prepare(): Promise<void> {
    const verification = this.store.verify();
    if (!verification.ok) log.error(`LEDGER INTEGRITY FAILURE: ${verification.message}`);
    else log.info(`Ledger verified: ${verification.checked} entries`);

    for (const orphan of this.store.orphanedCalls()) {
      const held = orphan.status === 'held';
      const outcome = held ? 'timed_out' : 'error';
      const at = new Date().toISOString();
      this.store.tx(() => {
        this.store.updateCall(orphan.id, {
          status: 'done',
          outcome,
          completedAt: at,
          ...(held ? { approvalNote: LAPSE_NOTES.restart, approvalResolvedAt: at } : {}),
        });
        this.store.append({
          ts: at,
          type: 'call.completed',
          sessionId: orphan.sessionId,
          agentId: orphan.agentId,
          callId: orphan.id,
          payload: { outcome, note: 'Proctor restarted while this call was in flight; the agent did not receive a result.' },
        });
      });
    }

    this.store.append({
      ts: new Date().toISOString(),
      type: 'gateway.started',
      sessionId: null,
      agentId: null,
      callId: null,
      payload: { version: VERSION, pid: process.pid, upstreams: this.upstreams.statuses().map((u) => u.name), hmac: this.store.hmac },
    });
    this.store.append({
      ts: new Date().toISOString(),
      type: 'policy.loaded',
      sessionId: null,
      agentId: null,
      callId: null,
      payload: { name: this.policy.name, hash: this.policy.hash, rules: this.policy.policy.rules.length },
    });
    // Only re-check the full chain if it was intact; a broken result must stay visible.
    if (verification.ok) this.store.verify();

    await this.upstreams.start();
  }

  /** Starts the HTTP server: MCP at /mcp, the API at /api, and the dashboard everywhere else. */
  async listen(): Promise<string> {
    const { config } = this.options;
    const loopback = LOOPBACK.has(config.server.host);
    const extraHosts = config.server.public_url ? [new URL(config.server.public_url).hostname] : [];
    const allowedHosts = config.server.allowed_hosts.length
      ? [...config.server.allowed_hosts, ...extraHosts]
      : loopback
        ? [...localhostAllowedHostnames(), ...extraHosts]
        : [];
    const mcp = createMcpEndpoint({
      agents: this.agents,
      upstreams: this.upstreams,
      pipeline: this.pipeline,
      sessions: this.sessions,
      allowedHosts,
      allowedOrigins: [...localhostAllowedOrigins(), ...extraHosts, ...config.server.allowed_hosts],
      version: VERSION,
    });
    const mcpNode = toNodeHandler({ fetch: mcp }, { onerror: (err) => log.error('MCP request failed', { error: err.message }) });
    const dashboardDir = config.dashboard.enabled ? config.paths.dashboardDir : null;

    this.http = createServer((req: IncomingMessage, res: ServerResponse) => {
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('referrer-policy', 'no-referrer');
      res.setHeader('x-frame-options', 'DENY');
      const url = new URL(req.url ?? '/', 'http://proctor.local');
      if (url.pathname === '/mcp' || url.pathname.startsWith('/mcp/')) {
        mcpNode(req, res).catch((err: Error) => {
          log.error('MCP handler crashed', { error: err.message });
          if (!res.headersSent) sendJson(res, 500, { error: 'Internal error' });
        });
        return;
      }
      if (url.pathname.startsWith('/api/') || url.pathname === '/api') {
        void this.api.handle(req, res, url);
        return;
      }
      serveStatic(dashboardDir, req, res, url.pathname);
    });
    // Held approvals keep requests open for minutes; don't let Node cut them off.
    this.http.requestTimeout = 0;
    this.http.headersTimeout = 60_000;
    this.http.keepAliveTimeout = 65_000;

    await new Promise<void>((resolve, reject) => {
      this.http!.once('error', reject);
      this.http!.listen(config.server.port, config.server.host, () => resolve());
    });
    this.boundPort = (this.http.address() as AddressInfo).port;
    this.policy.watch();
    // Re-verify the whole chain in the background so the integrity status is never stale for long:
    // every minute while the ledger is small, every ten minutes once full passes get expensive.
    const tick = () => {
      const verification = this.store.verify();
      if (!verification.ok) log.error(`LEDGER INTEGRITY FAILURE: ${verification.message}`);
      this.bus.publish({ type: 'verified', verification });
      this.verifier = setTimeout(tick, this.store.ledgerHead().seq < 50_000 ? 60_000 : 10 * 60_000);
      this.verifier.unref();
    };
    this.verifier = setTimeout(tick, 60_000);
    this.verifier.unref();
    return this.url;
  }

  async close(): Promise<void> {
    if (this.verifier) clearTimeout(this.verifier);
    this.approvals.rejectAll();
    this.policy.close();
    if (this.http) {
      await new Promise<void>((resolve) => {
        this.http!.close(() => resolve());
        this.http!.closeAllConnections?.();
      });
    }
    await this.upstreams.close();
    this.store.close();
  }
}
