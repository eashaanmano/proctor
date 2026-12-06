import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { CallSummary } from '@api-types';
import { api, ApiError } from '../lib/api';
import { argsLine, countdown } from '../lib/format';
import { useNow } from '../lib/hooks';
import { markDecided } from '../lib/live';
import { Kbd, RiskMeter } from './Marks';
import { Pictogram } from './Pictogram';
import { toast } from './Toasts';
import { Button, Link } from './ui';

export interface ApprovalSignHandle {
  approve(): void;
  startReject(): void;
  focus(): void;
}

interface Props {
  call: CallSummary;
  active?: boolean;
  onActivate?: () => void;
  /** Wider layout with the full argument text, for the Approvals screen. */
  full?: boolean;
  /** Arrived while the board was open: the sign unrolls once under its band. */
  posted?: boolean;
}

const URGENT_MS = 20_000;

/**
 * A held call, posted like a caution sign: the signal word and the clock on the band, the request
 * in plain words on the panel, and the two decisions right under it.
 */
export const ApprovalSign = forwardRef<ApprovalSignHandle, Props>(function ApprovalSign({ call, active = false, onActivate, full = false, posted = false }, ref) {
  const now = useNow();
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const rootRef = useRef<HTMLElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);

  const expiresAt = call.approval ? Date.parse(call.approval.expiresAt) : now;
  const left = Math.max(0, expiresAt - now);
  const urgent = left <= URGENT_MS;

  useEffect(() => {
    if (rejecting) noteRef.current?.focus();
  }, [rejecting]);

  const decide = async (decision: 'approve' | 'reject') => {
    if (busy) return;
    setBusy(decision);
    try {
      await api.decide(call.id, decision, decision === 'reject' ? note.trim() || undefined : undefined);
      markDecided(call.id);
      toast(decision === 'approve' ? 'allow' : 'deny', `${decision === 'approve' ? 'Approved' : 'Rejected'} ${call.toolKey} for ${call.agentName}.`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        markDecided(call.id);
        toast('error', err.message);
      } else {
        toast('error', `Couldn’t record that decision: ${(err as Error).message}`);
        setBusy(null);
      }
    }
  };

  useImperativeHandle(ref, () => ({
    approve: () => void decide('approve'),
    startReject: () => setRejecting(true),
    focus: () => rootRef.current?.focus(),
  }));

  return (
    <article
      ref={rootRef}
      className={`sign${active ? ' is-active' : ''}${urgent ? ' is-urgent' : ''}${full ? ' sign--full' : ''}${posted ? ' is-posted' : ''}`}
      tabIndex={-1}
      onFocus={onActivate}
      onMouseDown={onActivate}
      aria-label={`${call.agentName} wants to run ${call.toolKey}. ${countdown(left)} left to decide.`}
    >
      <header className="sign__band">
        <Pictogram mark="held" size={20} />
        <span className="sign__word">Caution</span>
        <span className="sign__sub">Approval needed</span>
        <span className="sign__clock num" aria-hidden="true">
          {countdown(left)}
        </span>
      </header>
      <div className="sign__panel">
        <p className="sign__request">
          <strong>{call.agentName}</strong> wants to run <code className="sign__tool">{call.toolKey}</code>
        </p>
        <pre className={`sign__args${full ? '' : ' is-clamped'}`}>{argsLine(call.argsPreview)}</pre>
        <p className="sign__why">
          <span className="sign__rule">{call.ruleId ?? 'default'}</span>
          <span className="sign__reason">{call.reason}</span>
        </p>
        <div className="sign__meta">
          <RiskMeter risk={call.risk} showLabel />
          <span className="sign__timeout">{urgent ? 'Rejects automatically when the clock runs out' : 'Rejected automatically if no one decides'}</span>
          <Link to={`/calls/${call.id}`} className="sign__details">
            Details <ArrowUpRight size={13} aria-hidden="true" />
          </Link>
        </div>

        {rejecting ? (
          <form
            className="sign__reject"
            onSubmit={(e) => {
              e.preventDefault();
              void decide('reject');
            }}
          >
            <label className="visually-hidden" htmlFor={`note-${call.id}`}>
              Note for the agent (optional)
            </label>
            <input
              id={`note-${call.id}`}
              ref={noteRef}
              className="input"
              placeholder="Tell the agent why (optional)"
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setRejecting(false);
                  rootRef.current?.focus();
                }
              }}
            />
            <Button type="submit" variant="danger" busy={busy === 'reject'}>
              Reject
            </Button>
            <Button type="button" variant="quiet" onClick={() => setRejecting(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <div className="sign__actions">
            <Button variant="primary" busy={busy === 'approve'} disabled={busy !== null} onClick={() => void decide('approve')}>
              Approve {active && <Kbd>A</Kbd>}
            </Button>
            <Button variant="danger" disabled={busy !== null} onClick={() => setRejecting(true)}>
              Reject {active && <Kbd>R</Kbd>}
            </Button>
          </div>
        )}
      </div>
    </article>
  );
});
