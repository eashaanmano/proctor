import { useSyncExternalStore } from 'react';
import type { CallSummary, Overview, ServerEvent, UpstreamStatus, VerificationView } from '@api-types';
import { api } from './api';

/**
 * The dashboard's live state: one snapshot fetched on load, then kept current by the
 * gateway's event stream. Components read slices with `useLive(selector)`.
 */
export interface LiveState {
  connection: 'connecting' | 'live' | 'reconnecting';
  overview: Overview | null;
  /** Most recent calls, newest first. */
  calls: CallSummary[];
  /** Calls waiting for a person, soonest deadline first. */
  held: CallSummary[];
  /** Ids of calls that arrived since load, for a brief highlight. */
  fresh: Set<string>;
  lastVerification: VerificationView | null;
}

const MAX_CALLS = 400;

/** Selectors must return stable references; use this instead of a fresh `[]` fallback. */
export const NONE: readonly never[] = Object.freeze([]);

let state: LiveState = {
  connection: 'connecting',
  overview: null,
  calls: [],
  held: [],
  fresh: new Set(),
  lastVerification: null,
};
const listeners = new Set<() => void>();

function set(patch: Partial<LiveState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export function getLive(): LiveState {
  return state;
}

export function useLive<T>(selector: (s: LiveState) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => selector(state),
  );
}

function upsertCall(call: CallSummary): void {
  const existing = state.calls.findIndex((c) => c.id === call.id);
  let calls: CallSummary[];
  let fresh = state.fresh;
  if (existing >= 0) {
    calls = state.calls.slice();
    calls[existing] = call;
  } else {
    calls = [call, ...state.calls].slice(0, MAX_CALLS);
    fresh = new Set(fresh);
    fresh.add(call.id);
    setTimeout(() => {
      const next = new Set(state.fresh);
      next.delete(call.id);
      set({ fresh: next });
    }, 2400);
  }
  const held = state.held.filter((c) => c.id !== call.id);
  if (call.status === 'held') held.push(call);
  held.sort((a, b) => (a.approval?.expiresAt ?? '').localeCompare(b.approval?.expiresAt ?? ''));
  set({ calls, held, fresh });
}

let overviewTimer: number | null = null;
/** Counts come from the server; refetch at most every 1.5 s while events stream in. */
function scheduleOverview(): void {
  if (overviewTimer !== null) return;
  overviewTimer = window.setTimeout(async () => {
    overviewTimer = null;
    try {
      set({ overview: await api.overview() });
    } catch {
      /* the stream's reconnect handles outages */
    }
  }, 1500);
}

function applyEvent(event: ServerEvent): void {
  switch (event.type) {
    case 'call':
      upsertCall(event.call);
      scheduleOverview();
      break;
    case 'ledger':
      if (state.overview) {
        set({ overview: { ...state.overview, ledger: { ...state.overview.ledger, headSeq: event.headSeq, headHash: event.headHash } } });
      }
      break;
    case 'verified':
      set({
        lastVerification: event.verification,
        ...(state.overview ? { overview: { ...state.overview, ledger: { ...state.overview.ledger, lastVerified: event.verification } } } : {}),
      });
      break;
    case 'upstream': {
      if (!state.overview) break;
      const upstreams: UpstreamStatus[] = state.overview.upstreams.map((u) => (u.name === event.upstream.name ? event.upstream : u));
      set({ overview: { ...state.overview, upstreams } });
      break;
    }
    case 'policy':
      if (state.overview) set({ overview: { ...state.overview, policy: event.policy } });
      break;
    case 'session':
      scheduleOverview();
      break;
  }
}

let source: EventSource | null = null;

/** Loads the snapshot and opens the event stream. Safe to call again after a sign-in. */
export async function startLive(): Promise<void> {
  stopLive();
  set({ connection: 'connecting' });
  const [overview, page, held] = await Promise.all([api.overview(), api.calls({ limit: 200 }), api.approvals()]);
  set({ overview, calls: page.items, held, lastVerification: overview.ledger.lastVerified });

  source = new EventSource('/api/events');
  source.onopen = () => {
    if (state.connection === 'reconnecting') {
      // We may have missed events while disconnected: resync the snapshot.
      void Promise.all([api.overview(), api.calls({ limit: 200 }), api.approvals()]).then(([o, p, h]) =>
        set({ overview: o, calls: p.items, held: h }),
      );
    }
    set({ connection: 'live' });
  };
  source.onerror = () => set({ connection: 'reconnecting' });
  const handler = (e: MessageEvent<string>) => applyEvent(JSON.parse(e.data) as ServerEvent);
  for (const type of ['call', 'ledger', 'verified', 'upstream', 'policy', 'session']) source.addEventListener(type, handler);
}

export function stopLive(): void {
  source?.close();
  source = null;
}

/** Optimistically mark a call decided so the queue empties at once; the stream confirms it. */
export function markDecided(id: string): void {
  set({ held: state.held.filter((c) => c.id !== id) });
}
