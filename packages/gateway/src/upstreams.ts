import { Client, StreamableHTTPClientTransport, type Transport } from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import type { UpstreamStatus } from './api-types.js';
import { logger } from './log.js';

const log = logger('upstream');

/** Separator between upstream and tool in the names agents see: `github__get_issue`. */
export const TOOL_SEPARATOR = '__';

export interface UpstreamSpec {
  name: string;
  /** stdio upstream */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  /** HTTP upstream */
  url?: string;
  headers?: Record<string, string>;
  /** For tests and the bench: build the transport in-process. */
  transport?: () => Transport;
  timeoutMs: number;
  enabled?: boolean;
}

export interface UpstreamTool {
  /** Name the agent sees, e.g. `db__query`. */
  exposedName: string;
  server: string;
  tool: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  title?: string;
}

type ToolResult = Awaited<ReturnType<Client['callTool']>>;

interface Connection {
  spec: UpstreamSpec;
  client: Client | null;
  status: UpstreamStatus['status'];
  error: string | null;
  tools: UpstreamTool[];
  connectedAt: string | null;
  retry: NodeJS.Timeout | null;
  attempts: number;
  closing: boolean;
}

/**
 * Connects to the real MCP servers behind Proctor and keeps their tool catalogue current.
 * Upstreams that fail reconnect with backoff; their tools disappear from the catalogue
 * while they are down, so agents get "unknown tool" rather than a hung call.
 */
export class UpstreamManager {
  private readonly connections = new Map<string, Connection>();
  private catalogue = new Map<string, UpstreamTool>();
  private listeners = new Set<(status: UpstreamStatus) => void>();
  private catalogueListeners = new Set<() => void>();

  constructor(specs: UpstreamSpec[]) {
    for (const spec of specs) {
      this.connections.set(spec.name, {
        spec,
        client: null,
        status: spec.enabled === false ? 'disabled' : 'connecting',
        error: null,
        tools: [],
        connectedAt: null,
        retry: null,
        attempts: 0,
        closing: false,
      });
    }
  }

  onStatus(listener: (status: UpstreamStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onCatalogueChange(listener: () => void): () => void {
    this.catalogueListeners.add(listener);
    return () => this.catalogueListeners.delete(listener);
  }

  /** Connects every enabled upstream; resolves once each has connected or failed its first attempt. */
  async start(): Promise<void> {
    await Promise.all([...this.connections.values()].filter((c) => c.status !== 'disabled').map((c) => this.connect(c)));
  }

  private emit(c: Connection): void {
    const status = this.statusOf(c);
    for (const l of this.listeners) l(status);
  }

  private statusOf(c: Connection): UpstreamStatus {
    return {
      name: c.spec.name,
      transport: c.spec.url ? 'http' : 'stdio',
      status: c.status,
      tools: c.tools.map((t) => t.tool),
      error: c.error,
      connectedAt: c.connectedAt,
    };
  }

  statuses(): UpstreamStatus[] {
    return [...this.connections.values()].map((c) => this.statusOf(c));
  }

  private makeTransport(spec: UpstreamSpec): Transport {
    if (spec.transport) return spec.transport();
    if (spec.url) {
      return new StreamableHTTPClientTransport(new URL(spec.url), { requestInit: { headers: spec.headers ?? {} } });
    }
    const transport = new StdioClientTransport({
      command: spec.command!,
      args: spec.args ?? [],
      env: { ...getDefaultEnvironment(), ...(spec.env ?? {}) },
      ...(spec.cwd ? { cwd: spec.cwd } : {}),
      stderr: 'pipe',
    });
    transport.stderr?.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) if (line.trim()) log.debug(`${spec.name}: ${line}`);
    });
    return transport;
  }

  private async connect(c: Connection): Promise<void> {
    if (c.closing) return;
    c.status = 'connecting';
    this.emit(c);
    const client = new Client({ name: `proctor-gateway/${c.spec.name}`, version: '0.1.0' });
    try {
      await client.connect(this.makeTransport(c.spec));
      c.client = client;
      c.tools = await this.fetchTools(c.spec.name, client);
      c.status = 'connected';
      c.error = null;
      c.attempts = 0;
      c.connectedAt = new Date().toISOString();
      client.onclose = () => {
        if (c.closing || c.client !== client) return;
        log.warn(`${c.spec.name} disconnected; reconnecting`);
        c.client = null;
        c.tools = [];
        c.status = 'error';
        c.error = 'Disconnected';
        this.rebuildCatalogue();
        this.emit(c);
        this.scheduleReconnect(c);
      };
      client.setNotificationHandler('notifications/tools/list_changed', async () => {
        c.tools = await this.fetchTools(c.spec.name, client).catch(() => c.tools);
        this.rebuildCatalogue();
        this.emit(c);
      });
      log.info(`${c.spec.name} connected with ${c.tools.length} tools`);
    } catch (err) {
      c.client = null;
      c.tools = [];
      c.status = 'error';
      c.error = (err as Error).message;
      log.error(`${c.spec.name} failed to connect`, { error: c.error });
      await client.close().catch(() => undefined);
      this.scheduleReconnect(c);
    }
    this.rebuildCatalogue();
    this.emit(c);
  }

  private scheduleReconnect(c: Connection): void {
    if (c.closing || c.retry) return;
    const delay = Math.min(30_000, 1000 * 2 ** c.attempts);
    c.attempts++;
    c.retry = setTimeout(() => {
      c.retry = null;
      void this.connect(c);
    }, delay);
    c.retry.unref?.();
  }

  private async fetchTools(server: string, client: Client): Promise<UpstreamTool[]> {
    const tools: UpstreamTool[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined);
      for (const t of page.tools) {
        tools.push({
          exposedName: `${server}${TOOL_SEPARATOR}${t.name}`,
          server,
          tool: t.name,
          ...(t.description ? { description: t.description } : {}),
          ...(t.title ? { title: t.title } : {}),
          inputSchema: t.inputSchema as Record<string, unknown>,
          ...(t.annotations ? { annotations: t.annotations as Record<string, unknown> } : {}),
        });
      }
      cursor = page.nextCursor;
    } while (cursor);
    return tools;
  }

  private rebuildCatalogue(): void {
    const next = new Map<string, UpstreamTool>();
    for (const c of this.connections.values()) for (const t of c.tools) next.set(t.exposedName, t);
    this.catalogue = next;
    for (const l of this.catalogueListeners) l();
  }

  tools(): UpstreamTool[] {
    return [...this.catalogue.values()];
  }

  /** Resolves an exposed name like `db__query` to its upstream and tool. */
  resolve(exposedName: string): UpstreamTool | null {
    return this.catalogue.get(exposedName) ?? null;
  }

  /** Parses an exposed name even when the upstream is down, for logging unknown calls. */
  static split(exposedName: string): { server: string; tool: string } {
    const i = exposedName.indexOf(TOOL_SEPARATOR);
    return i > 0 ? { server: exposedName.slice(0, i), tool: exposedName.slice(i + TOOL_SEPARATOR.length) } : { server: 'unknown', tool: exposedName };
  }

  async call(tool: UpstreamTool, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
    const c = this.connections.get(tool.server);
    if (!c?.client) throw new Error(`Upstream ${tool.server} is not connected`);
    return c.client.callTool(
      { name: tool.tool, arguments: args },
      { timeout: c.spec.timeoutMs, ...(signal ? { signal } : {}) },
    );
  }

  async close(): Promise<void> {
    await Promise.all(
      [...this.connections.values()].map(async (c) => {
        c.closing = true;
        if (c.retry) clearTimeout(c.retry);
        await c.client?.close().catch(() => undefined);
      }),
    );
  }
}
