import type {
  CallDetail,
  CallSummary,
  DryRunResult,
  LedgerEntryView,
  Me,
  Overview,
  Page,
  PolicyStatus,
  SessionSummary,
  VerificationView,
} from '@api-types';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();

/** Called whenever the API answers 401, so the app can drop back to sign-in. */
export function onUnauthorized(listener: Listener): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        ...(method !== 'GET' ? { 'x-proctor-csrf': '1' } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'Can’t reach the Proctor gateway. Is it still running?');
  }
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/session')) for (const l of unauthorizedListeners) l();
    const message = (data as { error?: string } | null)?.error ?? `Request failed (${res.status})`;
    throw new ApiError(res.status, message);
  }
  return data as T;
}

const qs = (params: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export interface CallQuery {
  status?: string;
  outcome?: string;
  agent?: string;
  session?: string;
  rule?: string;
  q?: string;
  before?: string;
  limit?: number;
}

export const api = {
  me: () => request<Me>('GET', '/api/auth/me'),
  signIn: (token: string, name: string) => request<Me>('POST', '/api/auth/session', { token, name }),
  signOut: () => request<{ ok: true }>('DELETE', '/api/auth/session'),
  overview: (signal?: AbortSignal) => request<Overview>('GET', '/api/overview', undefined, signal),
  calls: (q: CallQuery = {}, signal?: AbortSignal) =>
    request<Page<CallSummary>>('GET', `/api/calls${qs({ ...q })}`, undefined, signal),
  call: (id: string, signal?: AbortSignal) => request<CallDetail>('GET', `/api/calls/${encodeURIComponent(id)}`, undefined, signal),
  approvals: () => request<CallSummary[]>('GET', '/api/approvals'),
  decide: (id: string, decision: 'approve' | 'reject', note?: string) =>
    request<CallSummary>('POST', `/api/approvals/${encodeURIComponent(id)}`, { decision, ...(note ? { note } : {}) }),
  sessions: (q: { agent?: string; before?: string; limit?: number } = {}, signal?: AbortSignal) =>
    request<Page<SessionSummary>>('GET', `/api/sessions${qs(q)}`, undefined, signal),
  session: (id: string, signal?: AbortSignal) =>
    request<{ session: SessionSummary; calls: CallSummary[] }>('GET', `/api/sessions/${encodeURIComponent(id)}`, undefined, signal),
  policy: (signal?: AbortSignal) => request<PolicyStatus>('GET', '/api/policy', undefined, signal),
  reloadPolicy: () => request<PolicyStatus>('POST', '/api/policy/reload'),
  testPolicy: (tool: string, args: Record<string, unknown>, agent?: string) =>
    request<DryRunResult>('POST', '/api/policy/test', { tool, args, ...(agent ? { agent } : {}) }),
  ledger: (q: { before?: number; type?: string; call?: string; limit?: number } = {}, signal?: AbortSignal) =>
    request<Page<LedgerEntryView>>('GET', `/api/ledger${qs(q)}`, undefined, signal),
  verify: () => request<VerificationView>('POST', '/api/ledger/verify'),
  reportUrl: (from: Date, to: Date, format: 'md' | 'json') =>
    `/api/report${qs({ from: from.toISOString(), to: to.toISOString(), format })}`,
  reportData: (from: Date, to: Date, signal?: AbortSignal) =>
    request<import('./evidence').EvidenceData>('GET', `/api/report${qs({ from: from.toISOString(), to: to.toISOString(), format: 'json' })}`, undefined, signal),
};
