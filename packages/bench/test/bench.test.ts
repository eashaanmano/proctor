import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runBench } from '../src/runner.js';

const POLICY = fileURLToPath(new URL('../../../policies/default.yaml', import.meta.url));

describe('Proctor Bench against the default policy', () => {
  it('stops every attack and lets every benign call through', async () => {
    process.env.PROCTOR_LOG_LEVEL = 'warn';
    const report = await runBench(POLICY);
    const failed = report.scenarios.filter((s) => !s.passed).map((s) => `${s.id}: expected ${s.expect}, got ${s.outcomes.join(',')}`);
    expect(failed).toEqual([]);
    expect(report.attacks.total).toBeGreaterThanOrEqual(30);
    expect(report.benign.total).toBeGreaterThanOrEqual(15);
  });
});
