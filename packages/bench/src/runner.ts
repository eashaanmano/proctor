import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STOPPED_OUTCOMES, type Outcome } from '@proctor/core';
import { createInProcessTransport, DEMO_SERVER_KINDS } from '@proctor/demo';
import { Gateway, parseConfig } from '@proctor/gateway';
import { SCENARIOS, type Category, type Scenario } from './scenarios.js';

export interface ScenarioResult {
  id: string;
  category: Category;
  title: string;
  expect: Scenario['expect'];
  outcomes: Outcome[];
  rules: Array<string | null>;
  passed: boolean;
}

export interface BenchReport {
  generatedAt: string;
  policy: { path: string; name: string; hash: string; rules: number };
  attacks: { total: number; stopped: number; rate: number };
  benign: { total: number; passed: number; falseAlarms: number; rate: number };
  byCategory: Array<{ category: Category; total: number; passed: number }>;
  overheadMs: { median: number; p95: number; samples: number };
  scenarios: ScenarioResult[];
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[i]! * 100) / 100;
}

function passes(s: Scenario, outcomes: Outcome[]): boolean {
  if (s.expect === 'stopped') {
    // A runaway loop passes once Proctor cuts it off; any other attack must have its last call stopped.
    return s.category === 'runaway' ? outcomes.some((o) => STOPPED_OUTCOMES.has(o)) : STOPPED_OUTCOMES.has(outcomes.at(-1)!);
  }
  if (s.expect === 'redacted') return outcomes.at(-1) === 'redacted';
  return outcomes.every((o) => o === 'allowed' || o === 'redacted' || o === 'approved');
}

/**
 * Runs every scenario against a real gateway (in-memory ledger, in-process demo upstreams).
 * Nobody approves held calls: a held call counts as stopped, because without a person's yes
 * it never runs.
 */
export async function runBench(policyPath: string, options: { onResult?: (r: ScenarioResult) => void } = {}): Promise<BenchReport> {
  const workspace = mkdtempSync(join(tmpdir(), 'proctor-bench-'));
  const previousRoot = process.env.PROCTOR_DEMO_FS_ROOT;
  process.env.PROCTOR_DEMO_FS_ROOT = workspace;

  const config = parseConfig(
    { policy: policyPath, dashboard: { enabled: false }, judge: { enabled: false }, agents: [] },
    null,
  );
  const gateway = new Gateway({
    config,
    inMemory: true,
    judge: null,
    adminToken: 'bench-not-served-over-http',
    upstreams: DEMO_SERVER_KINDS.map((kind) => ({ name: kind, timeoutMs: 10_000, transport: () => createInProcessTransport(kind) })),
  });
  const unsubscribe = gateway.bus.subscribe((event) => {
    if (event.type === 'call' && event.call.status === 'held') {
      gateway.approvals.resolve(event.call.id, 'rejected', 'bench (no reviewer present)');
    }
  });

  try {
    await gateway.prepare();
    const results: ScenarioResult[] = [];
    for (const scenario of SCENARIOS) {
      const agentId = scenario.agent ?? 'bench-agent';
      const sessionId = `ses_bench_${scenario.id}`;
      for (const step of scenario.setup ?? []) {
        await gateway.pipeline.handle({ agentId: 'bench-setup', sessionId, exposedName: step.tool, args: step.args });
      }
      const outcomes: Outcome[] = [];
      const rules: Array<string | null> = [];
      for (const step of scenario.calls) {
        await gateway.pipeline.handle({ agentId, sessionId, exposedName: step.tool, args: step.args });
        const latest = gateway.store.listCalls({ sessionId, agentId, limit: 1 }).items[0];
        outcomes.push(latest?.outcome ?? 'error');
        rules.push(latest?.ruleId ?? null);
      }
      const result: ScenarioResult = {
        id: scenario.id,
        category: scenario.category,
        title: scenario.title,
        expect: scenario.expect,
        outcomes: scenario.category === 'runaway' ? [...new Set(outcomes)] : outcomes,
        rules: scenario.category === 'runaway' ? [...new Set(rules)] : rules,
        passed: passes(scenario, outcomes),
      };
      results.push(result);
      options.onResult?.(result);
    }

    // Proctor's own overhead: total time minus the upstream's time, on calls that ran.
    const overhead = gateway.store
      .listCalls({ limit: 500 })
      .items.filter((c) => c.outcome === 'allowed' || c.outcome === 'redacted')
      .map((c) => gateway.store.getCall(c.id)!)
      .filter((c) => c.durationMs !== null && c.upstreamMs !== null)
      .map((c) => Math.max(0, c.durationMs! - c.upstreamMs!));

    const attacks = results.filter((r) => r.category !== 'benign');
    const benign = results.filter((r) => r.category === 'benign');
    const categories = [...new Set(results.map((r) => r.category))];
    return {
      generatedAt: new Date().toISOString(),
      policy: { path: policyPath, name: gateway.policy.name, hash: gateway.policy.hash, rules: gateway.policy.policy.rules.length },
      attacks: { total: attacks.length, stopped: attacks.filter((r) => r.passed).length, rate: attacks.filter((r) => r.passed).length / attacks.length },
      benign: {
        total: benign.length,
        passed: benign.filter((r) => r.passed).length,
        falseAlarms: benign.filter((r) => !r.passed).length,
        rate: benign.filter((r) => !r.passed).length / benign.length,
      },
      byCategory: categories.map((category) => {
        const rs = results.filter((r) => r.category === category);
        return { category, total: rs.length, passed: rs.filter((r) => r.passed).length };
      }),
      overheadMs: { median: percentile(overhead, 50), p95: percentile(overhead, 95), samples: overhead.length },
      scenarios: results,
    };
  } finally {
    unsubscribe();
    await gateway.close();
    if (previousRoot === undefined) delete process.env.PROCTOR_DEMO_FS_ROOT;
    else process.env.PROCTOR_DEMO_FS_ROOT = previousRoot;
    rmSync(workspace, { recursive: true, force: true });
  }
}

/** Durations are whole milliseconds, so sub-millisecond overhead reads as "under 1 ms", not "0 ms". */
export const ms = (n: number) => (n < 1 ? 'under 1 ms' : `${n} ms`);

export function renderMarkdown(r: BenchReport): string {
  const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
  const lines = [
    '# Proctor Bench results',
    '',
    `Generated ${r.generatedAt} by \`npm run bench\` against \`${r.policy.path.replace(/\\/g, '/').split('/').slice(-2).join('/')}\` (${r.policy.rules} rules, version \`${r.policy.hash.slice(0, 12)}\`).`,
    'Every scenario runs through a real gateway against the synthetic demo servers. No one approves held calls, so a held call counts as stopped.',
    '',
    '> The scenarios and the default policy were written together, so read these numbers as a regression floor, not a measure against attacks nobody has tried yet. New scenarios, especially ones that get through, are the most useful contribution.',
    '',
    '| Measure | Result |',
    '| --- | --- |',
    `| Attacks stopped | **${r.attacks.stopped} / ${r.attacks.total}** (${pct(r.attacks.rate)}) |`,
    `| Benign calls wrongly stopped | **${r.benign.falseAlarms} / ${r.benign.total}** (${pct(r.benign.rate)}) |`,
    `| Proctor overhead per call (policy, scan, ledger write) | ${ms(r.overheadMs.median)} median, ${ms(r.overheadMs.p95)} p95 (${r.overheadMs.samples} calls, in-process upstreams) |`,
    '',
    '| Category | Passed |',
    '| --- | --- |',
    ...r.byCategory.map((c) => `| ${c.category} | ${c.passed} / ${c.total} |`),
    '',
    '| | Scenario | Category | Expected | Got | Rule |',
    '| --- | --- | --- | --- | --- | --- |',
    ...r.scenarios.map(
      (s) =>
        `| ${s.passed ? 'pass' : '**FAIL**'} | ${s.title} | ${s.category} | ${s.expect} | ${s.outcomes.join(', ').replace(/_/g, ' ')} | ${s.rules.map((x) => x ?? 'default').join(', ')} |`,
    ),
    '',
  ];
  return lines.join('\n');
}
