#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { CODING_AGENT, runBackground, runScript, TRIAGE_AGENT } from './agent.js';
import { createDemoServer, DEMO_SERVER_KINDS, type DemoServerKind } from './servers.js';

const USAGE = `proctor-demo: demo upstream MCP servers and a scripted agent. All data is synthetic.

Usage:
  proctor-demo <db|github|fs|slack>         Run a demo MCP server over stdio
  proctor-demo agent [--url URL] [--pace N] [--loop]
                                            Run the scripted agents against a running gateway
`;

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      url: { type: 'string', default: process.env.PROCTOR_URL ?? 'http://127.0.0.1:4100/mcp' },
      pace: { type: 'string', default: '1' },
      loop: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const command = positionals[0];

  if (!command || values.help) {
    process.stdout.write(USAGE);
    return;
  }

  if ((DEMO_SERVER_KINDS as readonly string[]).includes(command)) {
    const server = createDemoServer(command as DemoServerKind);
    await server.connect(new StdioServerTransport());
    return;
  }

  if (command === 'agent') {
    const pace = Number(values.pace);
    const controller = new AbortController();
    process.once('SIGINT', () => controller.abort());
    await Promise.all([
      runScript(CODING_AGENT, { url: values.url, pace, signal: controller.signal }),
      runScript(TRIAGE_AGENT, { url: values.url, pace: pace * 1.3, signal: controller.signal }),
    ]);
    if (values.loop) {
      console.log('Scripted runs finished. Sending light background traffic; press Ctrl+C to stop.');
      await runBackground({ url: values.url, signal: controller.signal });
    }
    return;
  }

  process.stderr.write(`Unknown command "${command}".\n\n${USAGE}`);
  process.exitCode = 2;
}

main().catch((err) => {
  process.stderr.write(`proctor-demo: ${(err as Error).stack ?? err}\n`);
  process.exitCode = 1;
});
