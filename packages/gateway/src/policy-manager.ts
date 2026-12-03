import { readFileSync, watch, type FSWatcher } from 'node:fs';
import {
  loadPolicyYaml,
  parseDuration,
  PolicyEngine,
  scannerConfigOf,
  type Judge,
  type Policy,
  type PolicyIssue,
  type RiskLevel,
  type ScannerConfig,
} from '@proctor/core';
import type { PolicyRuleView, PolicyStatus } from './api-types.js';
import { logger } from './log.js';

const log = logger('policy');

const DEFAULT_RISK = { allow: 0, redact: 1, require_approval: 3, deny: 4 } as const;

interface Loaded {
  policy: Policy;
  hash: string;
  engine: PolicyEngine;
  scanner: ScannerConfig;
  yaml: string;
  loadedAt: string;
}

export class PolicyLoadError extends Error {
  constructor(
    readonly source: string,
    readonly issues: PolicyIssue[],
  ) {
    super(`Policy ${source} is invalid:\n${issues.map((i) => `  - ${i.path}: ${i.message}`).join('\n')}`);
  }
}

function describeConditions(rule: Policy['rules'][number]): string[] {
  const out: string[] = [];
  for (const [path, cond] of Object.entries(rule.match.args ?? {})) {
    const target = path === '*' ? 'any argument' : `args.${path}`;
    if (typeof cond !== 'object') {
      out.push(`${target} is ${JSON.stringify(cond)}`);
      continue;
    }
    for (const [op, value] of Object.entries(cond)) {
      if (op === 'contains_secret') out.push(`${target} ${value ? 'contains' : 'does not contain'} a credential`);
      else out.push(`${target} ${op.replace(/_/g, ' ')} ${typeof value === 'string' ? value : JSON.stringify(value)}`);
    }
  }
  if (rule.match.rate) out.push(`more than ${rule.match.rate.max} calls per ${rule.match.rate.window} per agent`);
  return out;
}

/**
 * Owns the active policy. Reloads when the file changes; an invalid edit never replaces a
 * working policy, it is reported in the dashboard until fixed.
 */
export class PolicyManager {
  private loaded: Loaded;
  private lastIssues: PolicyIssue[] = [];
  private watcher: FSWatcher | null = null;
  private debounce: NodeJS.Timeout | null = null;

  constructor(
    readonly path: string,
    private readonly judge: Judge | undefined,
    private readonly onChange: (status: { name: string; hash: string; rules: number; issues: number }, changed: boolean) => void = () => undefined,
  ) {
    this.loaded = this.read();
  }

  private read(): Loaded {
    const yaml = readFileSync(this.path, 'utf8');
    const result = loadPolicyYaml(yaml, this.path);
    if (!result.ok) throw new PolicyLoadError(this.path, result.issues);
    return {
      policy: result.policy,
      hash: result.hash,
      engine: new PolicyEngine(result.policy, this.judge ? { judge: this.judge } : {}),
      scanner: scannerConfigOf(result.policy),
      yaml,
      loadedAt: new Date().toISOString(),
    };
  }

  get engine(): PolicyEngine {
    return this.loaded.engine;
  }
  get scanner(): ScannerConfig {
    return this.loaded.scanner;
  }
  get hash(): string {
    return this.loaded.hash;
  }
  get policy(): Policy {
    return this.loaded.policy;
  }
  get name(): string {
    return this.loaded.policy.name ?? 'policy';
  }
  get issues(): PolicyIssue[] {
    return this.lastIssues;
  }

  brief(): { name: string; hash: string; rules: number; issues: number } {
    return { name: this.name, hash: this.hash, rules: this.loaded.policy.rules.length, issues: this.lastIssues.length };
  }

  /** Re-reads the file. Returns whether the active policy changed. */
  reload(): boolean {
    try {
      const next = this.read();
      this.lastIssues = [];
      const changed = next.hash !== this.loaded.hash;
      if (changed) {
        this.loaded = next;
        log.info(`Reloaded ${this.path}`, { hash: next.hash.slice(0, 12), rules: next.policy.rules.length });
      }
      this.onChange(this.brief(), changed);
      return changed;
    } catch (err) {
      this.lastIssues = err instanceof PolicyLoadError ? err.issues : [{ path: '(file)', message: (err as Error).message }];
      log.warn(`Kept the previous policy: ${this.path} has ${this.lastIssues.length} problem(s)`);
      this.onChange(this.brief(), false);
      return false;
    }
  }

  watch(): void {
    if (this.watcher) return;
    try {
      this.watcher = watch(this.path, () => {
        if (this.debounce) clearTimeout(this.debounce);
        this.debounce = setTimeout(() => this.reload(), 250);
      });
      this.watcher.unref?.();
    } catch (err) {
      log.warn('Could not watch the policy file; reload from the dashboard instead', { error: (err as Error).message });
    }
  }

  close(): void {
    this.watcher?.close();
    if (this.debounce) clearTimeout(this.debounce);
  }

  status(ruleHits: Map<string, number>): PolicyStatus {
    const p = this.loaded.policy;
    const asList = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
    const rules: PolicyRuleView[] = p.rules.map((r) => ({
      id: r.id,
      description: r.description ?? r.reason ?? null,
      decision: r.decision,
      risk: (r.risk as RiskLevel | undefined) ?? DEFAULT_RISK[r.decision],
      enabled: r.enabled,
      tools: asList(r.match.tool),
      agents: asList(r.match.agent),
      conditions: describeConditions(r),
      judge: r.judge?.question ?? null,
      hits24h: ruleHits.get(r.id) ?? 0,
    }));
    return {
      name: this.name,
      hash: this.hash,
      source: this.path,
      loadedAt: this.loaded.loadedAt,
      defaultDecision: p.defaults.decision,
      approvalTimeoutMs: parseDuration(p.defaults.approval_timeout),
      scanner: {
        secrets: p.scanner.secrets,
        pii: p.scanner.pii,
        injection: p.scanner.injection,
        injectionThreshold: p.scanner.injection_threshold,
      },
      rules,
      issues: this.lastIssues,
      yaml: this.loaded.yaml,
    };
  }
}
