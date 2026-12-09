export type ApprovalVerdict = 'approved' | 'rejected' | 'timed_out';

/** Why a held call ended without a person's decision. `restart` is set by the gateway for calls a previous process left held. */
export type ApprovalLapse = 'timeout' | 'agent_left' | 'shutdown' | 'restart';

export interface ApprovalResolution {
  verdict: ApprovalVerdict;
  by: string | null;
  /** The reviewer's note, or for a lapse, a sentence saying what happened. */
  note: string | null;
  at: string;
  /** Set when verdict is `timed_out`. */
  lapse?: ApprovalLapse;
}

export const LAPSE_NOTES: Record<ApprovalLapse, string> = {
  timeout: 'No one decided in time, so Proctor rejected it.',
  agent_left: 'The agent stopped waiting before anyone decided, so Proctor never ran it.',
  shutdown: 'Proctor shut down before anyone decided, so it rejected the call.',
  restart: 'Proctor restarted before anyone decided, so the call was closed without running.',
};

interface Pending {
  resolve: (r: ApprovalResolution) => void;
  timer: NodeJS.Timeout;
  expiresAt: number;
}

/**
 * Holds an agent's tool call open until a person decides or the timeout passes.
 * A timeout is a rejection: Proctor never lets a held call through by default.
 */
export class ApprovalBroker {
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly now: () => number = Date.now) {}

  wait(callId: string, timeoutMs: number, signal?: AbortSignal): { expiresAt: number; result: Promise<ApprovalResolution> } {
    if (this.pending.has(callId)) throw new Error(`Call ${callId} is already waiting for approval`);
    const expiresAt = this.now() + timeoutMs;
    const result = new Promise<ApprovalResolution>((resolve) => {
      const finish = (r: ApprovalResolution) => {
        const p = this.pending.get(callId);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(callId);
        resolve(r);
      };
      const timer = setTimeout(() => finish(this.lapse('timeout')), timeoutMs);
      timer.unref?.();
      this.pending.set(callId, { resolve: finish, timer, expiresAt });
      signal?.addEventListener('abort', () => finish(this.lapse('agent_left')), { once: true });
    });
    return { expiresAt, result };
  }

  /** Returns false when the call is not waiting (already decided, timed out, or unknown). */
  resolve(callId: string, verdict: 'approved' | 'rejected', by: string, note?: string | null): boolean {
    const p = this.pending.get(callId);
    if (!p) return false;
    p.resolve({ verdict, by, note: note?.trim() ? note.trim() : null, at: new Date(this.now()).toISOString() });
    return true;
  }

  isPending(callId: string): boolean {
    return this.pending.has(callId);
  }

  get size(): number {
    return this.pending.size;
  }

  /** Rejects everything still waiting. Used on shutdown so agents get an answer. */
  rejectAll(): void {
    for (const id of [...this.pending.keys()]) {
      this.pending.get(id)?.resolve(this.lapse('shutdown'));
    }
  }

  private lapse(lapse: ApprovalLapse): ApprovalResolution {
    return { verdict: 'timed_out', by: null, note: LAPSE_NOTES[lapse], at: new Date(this.now()).toISOString(), lapse };
  }
}
