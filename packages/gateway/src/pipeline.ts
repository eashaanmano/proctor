import {
  canonicalJson,
  formatDuration,
  maskSecretsDeep,
  redactSecrets,
  scanToolResult,
  sha256Hex,
  toolKey,
  truncate,
  type Finding,
  type Outcome,
  type PolicyEngine,
  type PolicyVerdict,
  type ScannerConfig,
  type ToolCall,
  type ToolResultLike,
} from '@proctor/core';
import type { ApprovalBroker } from './approvals.js';
import type { CallSummary } from './api-types.js';
import type { EventBus } from './events.js';
import { newId } from './ids.js';
import { logger } from './log.js';
import type { Store } from './store.js';
import { UpstreamManager } from './upstreams.js';

const log = logger('pipeline');

export interface PipelineDeps {
  store: Store;
  upstreams: UpstreamManager;
  approvals: ApprovalBroker;
  bus: EventBus;
  engine: () => PolicyEngine;
  scanner: () => ScannerConfig;
  policyHash: () => string;
  dashboardUrl: () => string;
  onHeld?: (call: CallSummary, timeoutMs: number) => void;
}

export interface IncomingCall {
  agentId: string;
  sessionId: string;
  exposedName: string;
  args: Record<string, unknown>;
  signal?: AbortSignal;
  /** Keeps the agent's connection alive and informed while a call waits for a person. */
  progress?: (message: string, elapsedMs: number, totalMs: number) => Promise<void>;
}

function errorResult(text: string): ToolResultLike {
  return { isError: true, content: [{ type: 'text', text }] };
}

function previewOf(result: ToolResultLike): string {
  const parts: string[] = [];
  for (const block of result.content ?? []) {
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
    else parts.push(`[${block.type}]`);
  }
  if (!parts.length && result.structuredContent !== undefined) parts.push(JSON.stringify(result.structuredContent));
  return truncate(redactSecrets(parts.join('\n')).text, 4000);
}

/**
 * The path every tool call takes: record, decide, maybe wait for a person, run, scan, record.
 * Each step is written to the ledger in the same transaction as the view it changes.
 */
export class CallPipeline {
  constructor(private readonly deps: PipelineDeps) {}

  private publish(id: string): void {
    const call = this.deps.store.getCallSummary(id);
    if (call) this.deps.bus.publish({ type: 'call', call });
    const head = this.deps.store.ledgerHead();
    this.deps.bus.publish({ type: 'ledger', headSeq: head.seq, headHash: head.hash });
  }

  async handle(input: IncomingCall): Promise<ToolResultLike> {
    const { store, upstreams } = this.deps;
    const id = newId('call');
    const receivedAt = new Date().toISOString();
    const started = Date.now();
    const tool = upstreams.resolve(input.exposedName);
    const { server, tool: toolName } = tool ?? UpstreamManager.split(input.exposedName);
    const masked = maskSecretsDeep(input.args).value;
    const call: ToolCall = { id, sessionId: input.sessionId, agentId: input.agentId, server, tool: toolName, args: input.args, receivedAt };
    const base = { sessionId: input.sessionId, agentId: input.agentId, callId: id };

    store.tx(() => {
      store.insertCall({ id, sessionId: input.sessionId, agentId: input.agentId, server, tool: toolName, args: masked, receivedAt });
      store.append({ ...base, ts: receivedAt, type: 'call.received', payload: { tool: toolKey(call), args: masked } });
    });
    this.publish(id);

    const finish = (outcome: Outcome, result: ToolResultLike, extra: { findings?: Finding[]; upstreamMs?: number | null } = {}): ToolResultLike => {
      const completedAt = new Date().toISOString();
      const durationMs = Date.now() - started;
      const findings = extra.findings ?? [];
      store.tx(() => {
        store.updateCall(id, {
          status: 'done',
          outcome,
          completedAt,
          durationMs,
          findings,
          responsePreview: previewOf(result),
          isError: Boolean(result.isError),
          ...(extra.upstreamMs !== undefined ? { upstreamMs: extra.upstreamMs } : {}),
        });
        store.append({
          ...base,
          ts: completedAt,
          type: 'call.completed',
          payload: {
            outcome,
            durationMs,
            upstreamMs: extra.upstreamMs ?? null,
            isError: Boolean(result.isError),
            findings: findings.map((f) => ({ detector: f.detector, kind: f.kind, severity: f.severity, location: f.location })),
            // What the agent was shown, provably, without storing it in the ledger.
            resultSha256: sha256Hex(canonicalJson(result)),
          },
        });
      });
      this.publish(id);
      log.debug(`${toolKey(call)} → ${outcome}`, { id, agent: input.agentId, ms: durationMs });
      return result;
    };

    // 1. Decide
    let verdict: PolicyVerdict;
    if (!tool) {
      verdict = {
        decision: 'deny',
        ruleId: 'unknown-tool',
        risk: 2,
        reason: `No connected upstream provides ${input.exposedName}. Proctor fails closed on tools it can't identify.`,
        redact: [],
        approvalTimeoutMs: 0,
        trace: [],
      };
    } else {
      try {
        verdict = await this.deps.engine().evaluate(call, input.signal ? { signal: input.signal } : {});
      } catch (err) {
        verdict = {
          decision: 'deny',
          ruleId: 'policy-error',
          risk: 2,
          reason: `The policy could not be evaluated (${(err as Error).message}), so Proctor failed closed.`,
          redact: [],
          approvalTimeoutMs: 0,
          trace: [],
        };
      }
    }
    const decidedAt = new Date().toISOString();
    store.tx(() => {
      store.updateCall(id, {
        decision: verdict.decision,
        ruleId: verdict.ruleId,
        risk: verdict.risk,
        reason: verdict.reason,
        trace: verdict.trace,
        judge: verdict.judge ?? null,
        decidedAt,
      });
      store.append({
        ...base,
        ts: decidedAt,
        type: 'call.decided',
        payload: {
          decision: verdict.decision,
          ruleId: verdict.ruleId,
          risk: verdict.risk,
          reason: verdict.reason,
          policy: this.deps.policyHash(),
          ...(verdict.judge ? { judge: verdict.judge } : {}),
        },
      });
    });
    this.publish(id);

    if (verdict.decision === 'deny') {
      return finish(
        'denied',
        errorResult(
          `Proctor denied this call (rule ${verdict.ruleId ?? 'default'}): ${verdict.reason} Do not retry it unchanged. Tell the user what you were trying to do and ask how to proceed.`,
        ),
      );
    }

    // 2. Wait for a person
    let approved = false;
    if (verdict.decision === 'require_approval') {
      const timeoutMs = verdict.approvalTimeoutMs;
      const { expiresAt, result } = this.deps.approvals.wait(id, timeoutMs, input.signal);
      const expiresIso = new Date(expiresAt).toISOString();
      store.tx(() => {
        store.updateCall(id, { status: 'held', approvalExpiresAt: expiresIso });
        store.append({ ...base, ts: new Date().toISOString(), type: 'approval.requested', payload: { ruleId: verdict.ruleId, expiresAt: expiresIso, timeoutMs } });
      });
      this.publish(id);
      const summary = store.getCallSummary(id);
      if (summary) this.deps.onHeld?.(summary, timeoutMs);

      let heartbeat: NodeJS.Timeout | null = null;
      if (input.progress) {
        const tick = () => {
          const elapsed = Date.now() - (expiresAt - timeoutMs);
          const left = Math.max(0, expiresAt - Date.now());
          void input.progress?.(
            `Waiting for a person to approve ${toolKey(call)} in Proctor (rule ${verdict.ruleId ?? 'default'}). ${formatDuration(left)} left.`,
            elapsed,
            timeoutMs,
          ).catch(() => undefined);
        };
        tick();
        heartbeat = setInterval(tick, 10_000);
      }
      const resolution = await result.finally(() => heartbeat && clearInterval(heartbeat));
      const waitedMs = Date.parse(resolution.at) - (expiresAt - timeoutMs);
      store.tx(() => {
        store.updateCall(id, { approvalBy: resolution.by, approvalNote: resolution.note, approvalResolvedAt: resolution.at });
        store.append({
          ...base,
          ts: resolution.at,
          type: 'approval.resolved',
          payload: { verdict: resolution.verdict, by: resolution.by, note: resolution.note, waitedMs },
        });
      });

      if (resolution.verdict === 'rejected') {
        const note = resolution.note ? ` Their note: "${resolution.note.replace(/[.!?\s]+$/, '')}".` : '';
        return finish(
          'rejected',
          errorResult(`${resolution.by ?? 'A reviewer'} rejected this call in Proctor.${note} Do not retry it unchanged. Ask the user how to proceed.`),
        );
      }
      if (resolution.verdict === 'timed_out') {
        const message =
          resolution.lapse === 'agent_left'
            ? 'Not delivered: the agent stopped waiting before anyone decided, so Proctor never ran this call.'
            : resolution.lapse === 'shutdown'
              ? 'Proctor shut down before anyone decided, so it rejected this call. Try again once Proctor is running.'
              : `No one approved this call within ${formatDuration(timeoutMs)}, so Proctor rejected it. Ask the user to watch for it at ${this.deps.dashboardUrl()}/approvals and then try again.`;
        return finish('timed_out', errorResult(message));
      }
      approved = true;
    }

    // 3. Run
    store.updateCall(id, { status: 'running' });
    this.publish(id);
    const upstreamStarted = Date.now();
    let raw: ToolResultLike;
    try {
      raw = (await upstreams.call(tool!, input.args, input.signal)) as ToolResultLike;
    } catch (err) {
      return finish('error', errorResult(`The ${server} server failed to run ${toolName}: ${(err as Error).message}`), {
        upstreamMs: Date.now() - upstreamStarted,
      });
    }
    const upstreamMs = Date.now() - upstreamStarted;

    // 4. Scan what comes back
    const scan = scanToolResult(raw, { config: this.deps.scanner(), redact: verdict.redact });
    let outcome: Outcome;
    if (scan.action === 'blocked') {
      outcome = 'blocked';
      // The policy let the call through, but what came back was hostile: raise its risk to match.
      const scanRisk = scan.injection.severity === 'high' ? 4 : 3;
      if (scanRisk > verdict.risk) store.updateCall(id, { risk: scanRisk });
    } else if (approved) outcome = 'approved';
    else if (scan.action === 'redacted') outcome = 'redacted';
    else outcome = 'allowed';
    return finish(outcome, scan.result, { findings: scan.findings, upstreamMs });
  }
}
