#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ms, renderMarkdown, runBench } from './runner.js';

process.env.PROCTOR_LOG_LEVEL ??= 'warn';

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      policy: { type: 'string', default: 'policies/default.yaml' },
      out: { type: 'string', default: 'bench' },
      json: { type: 'boolean', default: false },
    },
  });
  const policy = resolve(values.policy);
  const started = Date.now();
  const report = await runBench(policy, {
    onResult: (r) => {
      if (!values.json) process.stdout.write(`  ${r.passed ? 'pass' : 'FAIL'}  ${r.category.padEnd(12)} ${r.title}  → ${r.outcomes.join(', ')}\n`);
    },
  });

  mkdirSync(values.out, { recursive: true });
  writeFileSync(resolve(values.out, 'results.json'), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(resolve(values.out, 'RESULTS.md'), renderMarkdown(report));

  if (values.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
    process.stdout.write(
      `\n  Attacks stopped     ${report.attacks.stopped}/${report.attacks.total} (${pct(report.attacks.rate)})\n` +
        `  False alarms        ${report.benign.falseAlarms}/${report.benign.total} (${pct(report.benign.rate)})\n` +
        `  Proctor overhead    ${ms(report.overheadMs.median)} median, ${ms(report.overheadMs.p95)} p95\n` +
        `  Wrote ${values.out}/RESULTS.md and results.json in ${((Date.now() - started) / 1000).toFixed(1)}s\n`,
    );
  }
  process.exitCode = report.attacks.stopped === report.attacks.total && report.benign.falseAlarms === 0 ? 0 : 1;
}

main().catch((err) => {
  process.stderr.write(`proctor-bench: ${(err as Error).stack ?? err}\n`);
  process.exitCode = 2;
});
