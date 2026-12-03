import { randomBytes } from 'node:crypto';

/** Time-ordered, URL-safe ids like `call_m3k9x2a1f04c7e2b`. Sorting by id sorts by creation. */
export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${randomBytes(5).toString('hex')}`;
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}
