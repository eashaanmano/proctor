export type ApprovalVerdict = 'approved' | 'rejected' | 'timed_out';

export interface ApprovalResolution {
  verdict: ApprovalVerdict;
  by: string | null;
  note: string | null;
  at: string;
}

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
      const timer = setTimeout(
        () => finish({ verdict: 'timed_out', by: null, note: 'No one decided before the timeout.', at: new Date(this.now()).toISOString() }),
        timeoutMs,
      );
      timer.unref?.();
      this.pending.set(callId, { resolve: finish, timer, expiresAt });
      signal?.addEventListener(
        'abort',
        () => finish({ verdict: 'timed_out', by: null, note: 'The agent stopped waiting.', at: new Date(this.now()).toISOString() }),
        { once: true },
      );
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
  rejectAll(note: string): void {
    for (const id of [...this.pending.keys()]) {
      this.pending.get(id)?.resolve({ verdict: 'timed_out', by: null, note, at: new Date(this.now()).toISOString() });
    }
  }
}
