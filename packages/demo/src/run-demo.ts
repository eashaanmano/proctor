#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODING_AGENT, runBackground, runScript, TRIAGE_AGENT } from './agent.js';

/**
 * `npm run demo`: starts the gateway with the repository's demo config, waits for it, then runs
 * the scripted agents and keeps light background traffic going until Ctrl+C. Held calls wait
 * for you in the dashboard.
 */
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const cli = resolve(root, 'packages/gateway/dist/cli.js');
const port = process.env.PROCTOR_PORT ?? '4100';
const base = `http://127.0.0.1:${port}`;

async function waitForHealth(timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`The gateway did not come up on ${base} within ${timeoutMs / 1000}s`);
}

async function main(): Promise<void> {
  if (!existsSync(cli)) throw new Error('Build first: npm run build');
  const gateway = spawn(process.execPath, [cli, 'start', '--config', resolve(root, 'proctor.config.yaml')], {
    cwd: root,
    stdio: 'inherit',
    env: process.env,
  });
  const controller = new AbortController();
  const stop = () => {
    controller.abort();
    gateway.kill('SIGINT');
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  gateway.once('exit', (code) => {
    controller.abort();
    process.exitCode = code ?? 0;
  });

  await waitForHealth();
  const url = `${base}/mcp`;
  console.log('\n  Demo agents are starting. Open the dashboard link above; held calls wait for you there.\n');
  await new Promise((r) => setTimeout(r, 1500));
  await Promise.all([
    runScript(CODING_AGENT, { url, pace: 2.5, signal: controller.signal, log: (l) => console.log(`  ${l}`) }),
    runScript(TRIAGE_AGENT, { url, pace: 3.2, signal: controller.signal, log: (l) => console.log(`  ${l}`) }),
  ]);
  if (!controller.signal.aborted) {
    console.log('\n  Scripted runs finished. Light background traffic continues; press Ctrl+C to stop.\n');
    await runBackground({ url, signal: controller.signal, everyMs: 5000 });
  }
}

main().catch((err) => {
  console.error(`demo: ${(err as Error).message}`);
  process.exitCode = 1;
});
