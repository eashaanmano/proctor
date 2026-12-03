import { join } from 'node:path';
import type { Judge } from '@proctor/core';
import { ApprovalBroker } from './approvals.js';
import { publicUrl, type ProctorConfig } from './config.js';
import { EventBus } from './events.js';
import { logger } from './log.js';
import { CallPipeline } from './pipeline.js';
import { PolicyManager } from './policy-manager.js';
import { Store } from './store.js';
import { UpstreamManager, type UpstreamSpec } from './upstreams.js';

export const VERSION = '0.1.0';
const log = logger('gateway');

export interface GatewayOptions {
  config: ProctorConfig;
  /** Replace the configured upstreams (tests run them in-process). */
  upstreams?: UpstreamSpec[];
  /** Answers judge rules; without one, they use their on_unavailable decision. */
  judge?: Judge | null;
  /** Use an in-memory database instead of the data directory. */
  inMemory?: boolean;
}

export class Gateway {
  readonly store: Store;
  readonly bus = new EventBus();
  readonly approvals = new ApprovalBroker();
  readonly upstreams: UpstreamManager;
  readonly policy: PolicyManager;
  readonly pipeline: CallPipeline;
  readonly judge: Judge | null;

  constructor(private readonly options: GatewayOptions) {
    const { config } = options;
    const ledgerKey = process.env[config.ledger.hmac_key_env] || undefined;
    this.store = new Store(options.inMemory ? ':memory:' : join(config.paths.dataDir, 'proctor.db'), ledgerKey);

    this.judge = options.judge ?? null;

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

    this.store.setAgentNames(new Map(config.agents.map((a) => [a.id, a.name ?? a.id])));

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

    this.pipeline = new CallPipeline({
      store: this.store,
      upstreams: this.upstreams,
      approvals: this.approvals,
      bus: this.bus,
      engine: () => this.policy.engine,
      scanner: () => this.policy.scanner,
      policyHash: () => this.policy.hash,
      dashboardUrl: () => this.url,
    });
  }

  get url(): string {
    return publicUrl(this.options.config);
  }

  /** Verifies the ledger, closes out calls a previous process left open, and connects upstreams. */
  async prepare(): Promise<void> {
    const verification = this.store.verify();
    if (!verification.ok) log.error(`LEDGER INTEGRITY FAILURE: ${verification.message}`);
    else log.info(`Ledger verified: ${verification.checked} entries`);

    for (const orphan of this.store.orphanedCalls()) {
      const outcome = orphan.status === 'held' ? 'timed_out' : 'error';
      const at = new Date().toISOString();
      this.store.tx(() => {
        this.store.updateCall(orphan.id, { status: 'done', outcome, completedAt: at });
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

  async close(): Promise<void> {
    this.approvals.rejectAll('Proctor is shutting down.');
    this.policy.close();
    await this.upstreams.close();
    this.store.close();
  }
}
