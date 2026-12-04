import { newId } from './ids.js';
import type { Store } from './store.js';

/**
 * Groups an agent's calls into sessions. Clients that send `X-Proctor-Session` (the stdio
 * bridge and the demo agent do) get exactly that grouping. Others are grouped by activity:
 * calls from one agent with no gap longer than the idle timeout share a session.
 */
export class SessionTracker {
  constructor(
    private readonly store: Store,
    private readonly idleMs: number,
    private readonly onNew: (sessionId: string) => void = () => undefined,
  ) {}

  resolve(agentId: string, opts: { hint?: string | null; client?: string | null; transport: string }): string {
    const at = new Date().toISOString();
    const hint = opts.hint?.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64);
    let id: string | null = null;

    if (hint) {
      const candidate = `ses_${hint}`;
      const existing = this.store.getSession(candidate);
      if (!existing || existing.agentId === agentId) id = candidate;
    }
    if (!id) {
      const latest = this.store.latestSessionFor(agentId);
      if (latest && Date.now() - Date.parse(latest.lastSeenAt) < this.idleMs) id = latest.id;
    }
    id ??= newId('ses');

    const created = this.store.upsertSession({ id, agentId, client: opts.client ?? null, transport: opts.transport, at });
    if (created) this.onNew(id);
    return id;
  }
}
