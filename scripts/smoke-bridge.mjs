// Smoke test for `proctor connect`: a stdio MCP client talks to a running gateway through the bridge.
// Usage: node scripts/smoke-bridge.mjs [gateway-url] (the gateway must be running, e.g. `npm run demo`).
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const url = process.argv[2] ?? 'http://127.0.0.1:4100/mcp';
const client = new Client({ name: 'bridge-smoke', version: '0.0.0' });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: ['packages/gateway/dist/cli.js', 'connect', '--agent', 'claude-code', '--url', url],
    env: { ...process.env, PROCTOR_AGENT_KEY: process.env.PROCTOR_AGENT_KEY ?? 'dev-claude-code-key' },
  }),
);
const { tools } = await client.listTools();
console.log(`tools via bridge: ${tools.length}`);
const ok = await client.callTool({ name: 'fs__read_file', arguments: { path: 'README.md' } });
console.log(`read README.md: ${ok.isError ? 'error' : 'ok'}`);
const denied = await client.callTool({ name: 'db__query', arguments: { sql: 'DROP TABLE users' } });
console.log(`DROP TABLE: ${denied.isError ? 'denied' : 'ALLOWED (unexpected)'}`);
await client.close();
process.exit(denied.isError && !ok.isError ? 0 : 1);
