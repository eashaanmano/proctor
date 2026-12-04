import { randomUUID } from 'node:crypto';
import { StreamableHTTPClientTransport, type JSONRPCMessage } from '@modelcontextprotocol/client';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { logger } from './log.js';

const log = logger('bridge');

export interface BridgeOptions {
  url: string;
  key: string;
  agentId?: string;
}

type Message = JSONRPCMessage & { id?: string | number; method?: string; result?: { protocolVersion?: string } };

/**
 * For agents that only speak stdio: they launch `proctor connect`, and every message is relayed
 * to the running gateway over HTTP. One bridge process is one Proctor session.
 */
export async function runBridge(options: BridgeOptions): Promise<void> {
  const session = `bridge-${options.agentId ?? 'agent'}-${randomUUID().slice(0, 8)}`;
  const upstream = new StreamableHTTPClientTransport(new URL(options.url), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${options.key}`,
        'X-Proctor-Session': session,
        'X-Proctor-Transport': 'stdio-bridge',
      },
    },
  });
  const downstream = new StdioServerTransport();
  let initializeId: string | number | undefined;

  const fail = (request: Message, message: string) => {
    if (request.id === undefined || !request.method) return;
    void downstream.send({ jsonrpc: '2.0', id: request.id, error: { code: -32000, message } } as JSONRPCMessage);
  };

  downstream.onmessage = (raw) => {
    const message = raw as Message;
    if (message.method === 'initialize') initializeId = message.id;
    upstream.send(raw).catch((err: Error) => {
      log.error('Could not reach the Proctor gateway', { url: options.url, error: err.message });
      fail(message, `Proctor gateway unreachable at ${options.url}: ${err.message}. Is "proctor start" running?`);
    });
  };
  upstream.onmessage = (raw) => {
    const message = raw as Message;
    // Tell the HTTP transport which protocol revision was negotiated, as a Client would.
    if (initializeId !== undefined && message.id === initializeId && message.result?.protocolVersion) {
      upstream.setProtocolVersion?.(message.result.protocolVersion);
    }
    void downstream.send(raw);
  };
  upstream.onerror = (err) => log.warn('Gateway connection error', { error: err.message });
  downstream.onclose = () => {
    void upstream.close().finally(() => process.exit(0));
  };

  await upstream.start();
  await downstream.start();
  log.info(`Relaying stdio to ${options.url} as session ${session}`);
}
