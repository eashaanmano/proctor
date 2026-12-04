import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { randomToken } from './ids.js';

export const SESSION_COOKIE = 'proctor_session';
const SESSION_TTL_MS = 12 * 3_600_000;

interface AdminSession {
  name: string;
  expiresAt: number;
}

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

/**
 * Dashboard sign-in. One admin token (from config, env, or generated on first run) exchanges
 * for an HttpOnly, SameSite=Strict session cookie. Each session carries the reviewer's name,
 * so every approval in the ledger says who made it.
 */
export class AdminAuth {
  private readonly tokenDigest: Buffer;
  private readonly sessions = new Map<string, AdminSession>();
  private readonly attempts = new Map<string, { count: number; resetAt: number }>();

  constructor(
    token: string,
    private readonly secureCookies: boolean,
  ) {
    this.tokenDigest = digest(token);
  }

  tokenMatches(candidate: string): boolean {
    return timingSafeEqual(digest(candidate), this.tokenDigest);
  }

  /** Ten failed sign-ins per minute per address, then a minute's wait. Successful sign-ins don't count. */
  rateLimited(ip: string): boolean {
    const a = this.attempts.get(ip);
    if (!a) return false;
    if (a.resetAt < Date.now()) {
      this.attempts.delete(ip);
      return false;
    }
    return a.count >= 10;
  }

  recordFailure(ip: string): void {
    const now = Date.now();
    const a = this.attempts.get(ip);
    if (!a || a.resetAt < now) this.attempts.set(ip, { count: 1, resetAt: now + 60_000 });
    else a.count++;
  }

  login(token: string, name: string): { id: string; session: AdminSession } | null {
    if (!this.tokenMatches(token)) return null;
    const id = randomToken(32);
    const session = { name: name.trim().slice(0, 60) || 'Admin', expiresAt: Date.now() + SESSION_TTL_MS };
    this.sessions.set(id, session);
    return { id, session };
  }

  logout(req: IncomingMessage): void {
    const id = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (id) this.sessions.delete(id);
  }

  /** Who is making this request: a signed-in reviewer, or a script holding the admin token. */
  identify(req: IncomingMessage): { name: string; expiresAt: number; via: 'cookie' | 'token' } | null {
    const id = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (id) {
      const s = this.sessions.get(id);
      if (s && s.expiresAt > Date.now()) return { ...s, via: 'cookie' };
      if (s) this.sessions.delete(id);
    }
    const auth = req.headers.authorization;
    const m = auth ? /^Bearer\s+(.+)$/i.exec(auth) : null;
    if (m?.[1] && this.tokenMatches(m[1].trim())) {
      const who = req.headers['x-proctor-user'];
      return { name: (typeof who === 'string' && who.trim() ? who.trim().slice(0, 60) : 'API'), expiresAt: Date.now() + 60_000, via: 'token' };
    }
    return null;
  }

  cookie(id: string): string {
    return `${SESSION_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL_MS / 1000}${this.secureCookies ? '; Secure' : ''}`;
  }

  clearCookie(): string {
    return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${this.secureCookies ? '; Secure' : ''}`;
  }
}
