#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { createDemoServer, DEMO_SERVER_KINDS, type DemoServerKind } from './servers.js';

const USAGE = `proctor-demo: demo upstream MCP servers. All data is synthetic.

Usage:
  proctor-demo <db|github|fs|slack>         Run a demo MCP server over stdio
`;

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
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

  process.stderr.write(`Unknown command "${command}".\n\n${USAGE}`);
  process.exitCode = 2;
}

main().catch((err) => {
  process.stderr.write(`proctor-demo: ${(err as Error).stack ?? err}\n`);
  process.exitCode = 1;
});
