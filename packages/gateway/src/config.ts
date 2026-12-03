import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDuration } from '@proctor/core';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

const Duration = z.union([z.number().int().nonnegative(), z.string()]).transform((v, ctx) => {
  try {
    return parseDuration(v);
  } catch (err) {
    ctx.addIssue({ code: 'custom', message: (err as Error).message });
    return z.NEVER;
  }
});

const AgentSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/, 'Agent ids are lowercase slugs, like claude-code'),
    name: z.string().optional(),
    key: z.string().min(12, 'Agent keys must be at least 12 characters').optional(),
    key_sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  })
  .strict()
  .refine((a) => a.key || a.key_sha256, 'Give each agent a key or key_sha256');

const UpstreamSchema = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9-]*$/, 'Upstream names are lowercase, like github or db'),
    enabled: z.boolean().default(true),
    command: z.string().optional(),
    args: z.array(z.string()).default([]),
    env: z.record(z.string(), z.string()).default({}),
    cwd: z.string().optional(),
    url: z.string().url().optional(),
    headers: z.record(z.string(), z.string()).default({}),
    timeout: Duration.default(60_000),
  })
  .strict()
  .refine((u) => Boolean(u.command) !== Boolean(u.url), 'Give each upstream either a command (stdio) or a url (HTTP), not both');

export const ConfigSchema = z
  .object({
    server: z
      .object({
        host: z.string().default('127.0.0.1'),
        port: z.number().int().min(0).max(65535).default(4100),
        public_url: z.string().url().optional(),
        allowed_hosts: z.array(z.string()).default([]),
      })
      .strict()
      .prefault({}),
    data_dir: z.string().default('.proctor'),
    policy: z.string().default('policies/default.yaml'),
    dashboard: z
      .object({
        enabled: z.boolean().default(true),
        dir: z.string().optional(),
        admin_token: z.string().min(16).optional(),
      })
      .strict()
      .prefault({}),
    agents: z.array(AgentSchema).default([]),
    upstreams: z.array(UpstreamSchema).default([]),
    sessions: z.object({ idle_timeout: Duration.default(30 * 60_000) }).strict().prefault({}),
    notifications: z
      .object({
        // An unset ${VAR:-} leaves an empty value, which YAML reads as null.
        slack_webhook_url: z
          .string()
          .url()
          .nullish()
          .or(z.literal(''))
          .transform((v) => v || undefined),
      })
      .strict()
      .prefault({}),
    judge: z
      .object({
        enabled: z.boolean().default(true),
        model: z.string().default('claude-haiku-5-5'),
        timeout: Duration.default(10_000),
      })
      .strict()
      .prefault({}),
    ledger: z.object({ hmac_key_env: z.string().default('PROCTOR_LEDGER_KEY') }).strict().prefault({}),
  })
  .strict();

export type ProctorConfigInput = z.input<typeof ConfigSchema>;
export type ProctorConfig = z.output<typeof ConfigSchema> & {
  /** Absolute paths, resolved against the config file's directory. */
  paths: { config: string | null; base: string; dataDir: string; policy: string; dashboardDir: string | null };
};

/** Replaces `${VAR}` and `${VAR:-default}` with environment values. */
export function interpolateEnv(text: string, env: NodeJS.ProcessEnv = process.env): string {
  return text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, name: string, fallback?: string) => {
    const value = env[name];
    return value !== undefined && value !== '' ? value : (fallback ?? '');
  });
}

export class ConfigError extends Error {
  constructor(
    message: string,
    readonly issues: string[] = [],
  ) {
    super(issues.length ? `${message}\n${issues.map((i) => `  - ${i}`).join('\n')}` : message);
  }
}

function resolveFrom(base: string, p: string): string {
  return isAbsolute(p) ? p : resolve(base, p);
}

function defaultDashboardDir(): string | null {
  // packages/gateway/dist/config.js -> apps/dashboard/dist
  const candidate = resolve(dirname(fileURLToPath(import.meta.url)), '../../../apps/dashboard/dist');
  return existsSync(candidate) ? candidate : null;
}

export function parseConfig(raw: unknown, configPath: string | null): ProctorConfig {
  const parsed = ConfigSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new ConfigError(
      `Invalid config${configPath ? ` in ${configPath}` : ''}:`,
      parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  const config = parsed.data;
  const base = configPath ? dirname(resolve(configPath)) : process.cwd();
  const ids = new Set<string>();
  for (const a of config.agents) {
    if (ids.has(a.id)) throw new ConfigError(`Duplicate agent id "${a.id}"`);
    ids.add(a.id);
  }
  const names = new Set<string>();
  for (const u of config.upstreams) {
    if (names.has(u.name)) throw new ConfigError(`Duplicate upstream name "${u.name}"`);
    names.add(u.name);
  }
  return {
    ...config,
    paths: {
      config: configPath ? resolve(configPath) : null,
      base,
      dataDir: resolveFrom(base, config.data_dir),
      policy: resolveFrom(base, config.policy),
      dashboardDir: config.dashboard.dir ? resolveFrom(base, config.dashboard.dir) : defaultDashboardDir(),
    },
  };
}

export function loadConfigFile(path: string): ProctorConfig {
  if (!existsSync(path)) {
    throw new ConfigError(`Config file not found: ${path}. Run "proctor init" to create one.`);
  }
  const text = interpolateEnv(readFileSync(path, 'utf8'));
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (err) {
    throw new ConfigError(`Could not parse ${path}: ${(err as Error).message}`);
  }
  return parseConfig(raw, path);
}

export function publicUrl(config: ProctorConfig, boundPort?: number): string {
  if (config.server.public_url) return config.server.public_url.replace(/\/$/, '');
  const host = config.server.host === '0.0.0.0' || config.server.host === '::' ? '127.0.0.1' : config.server.host;
  return `http://${host}:${boundPort ?? config.server.port}`;
}
