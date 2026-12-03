/**
 * Logs go to stderr, always: in stdio mode stdout belongs to the MCP protocol,
 * and one stray line there corrupts the stream.
 */
type Level = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function write(level: Level, scope: string, message: string, fields?: Record<string, unknown>): void {
  // Read per call so a CLI can set the level after its imports have loaded.
  const threshold = ORDER[(process.env.PROCTOR_LOG_LEVEL as Level) ?? 'info'] ?? ORDER.info;
  if (ORDER[level] < threshold) return;
  if (process.env.PROCTOR_LOG_FORMAT === 'json') {
    process.stderr.write(`${JSON.stringify({ t: new Date().toISOString(), level, scope, msg: message, ...fields })}\n`);
    return;
  }
  const extra = fields && Object.keys(fields).length ? ` ${JSON.stringify(fields)}` : '';
  const tag = level === 'info' ? '' : ` ${level.toUpperCase()}`;
  process.stderr.write(`[proctor:${scope}]${tag} ${message}${extra}\n`);
}

export interface Logger {
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

export function logger(scope: string): Logger {
  return {
    debug: (m, f) => write('debug', scope, m, f),
    info: (m, f) => write('info', scope, m, f),
    warn: (m, f) => write('warn', scope, m, f),
    error: (m, f) => write('error', scope, m, f),
  };
}
