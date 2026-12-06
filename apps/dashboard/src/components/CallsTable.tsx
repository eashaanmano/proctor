import { Fragment, useEffect, useRef } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { CallSummary } from '@api-types';
import { api } from '../lib/api';
import { argsLine, clock, duration } from '../lib/format';
import { useAsync } from '../lib/hooks';
import { DecisionMark, RiskMeter } from './Marks';
import { Link } from './ui';

interface Props {
  calls: CallSummary[];
  expandedId: string | null;
  focusedId: string | null;
  fresh?: Set<string>;
  onToggle: (id: string) => void;
  onFocusRow: (id: string) => void;
  showAgent?: boolean;
  caption: string;
}

/**
 * The call feed. Columns never move; each row is one line until it has focus, when it opens
 * in place to show why Proctor decided what it did.
 */
export function CallsTable({ calls, expandedId, focusedId, fresh, onToggle, onFocusRow, showAgent = true, caption }: Props) {
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>());

  useEffect(() => {
    if (!focusedId) return;
    const row = rowRefs.current.get(focusedId);
    if (row && document.activeElement !== row && document.activeElement?.closest('.calls')) row.focus();
  }, [focusedId]);

  return (
    <div className="calls-wrap">
      <table className="calls">
        <caption className="visually-hidden">{caption}</caption>
        <colgroup>
          <col className="c-time" />
          {showAgent && <col className="c-agent" />}
          <col className="c-tool" />
          <col className="c-args" />
          <col className="c-mark" />
          <col className="c-rule" />
          <col className="c-risk" />
          <col className="c-dur" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Time</th>
            {showAgent && <th scope="col">Agent</th>}
            <th scope="col">Tool</th>
            <th scope="col">Arguments</th>
            <th scope="col">Outcome</th>
            <th scope="col">Rule</th>
            <th scope="col">Risk</th>
            <th scope="col" className="ta-r">
              Took
            </th>
          </tr>
        </thead>
        <tbody>
          {calls.map((c) => {
            const open = expandedId === c.id;
            return (
              <Fragment key={c.id}>
                <tr
                  ref={(el) => {
                    if (el) rowRefs.current.set(c.id, el);
                    else rowRefs.current.delete(c.id);
                  }}
                  className={`calls__row${open ? ' is-open' : ''}${focusedId === c.id ? ' is-focused' : ''}${fresh?.has(c.id) ? ' is-fresh' : ''} is-${c.status}`}
                  tabIndex={focusedId === c.id || (!focusedId && c === calls[0]) ? 0 : -1}
                  aria-expanded={open}
                  onClick={() => {
                    onFocusRow(c.id);
                    onToggle(c.id);
                  }}
                  onFocus={() => onFocusRow(c.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onToggle(c.id);
                    }
                  }}
                >
                  <td className="td-time num mono-dim">{clock(c.receivedAt)}</td>
                  {showAgent && <td className="td-agent calls__agent">{c.agentName}</td>}
                  <td className="td-tool">
                    <code className="calls__tool">{c.toolKey}</code>
                  </td>
                  <td className="td-args calls__args">
                    <code>{argsLine(c.argsPreview)}</code>
                  </td>
                  <td className="td-mark">
                    <DecisionMark call={c} />
                  </td>
                  <td className="td-rule calls__rule">{c.ruleId ?? <span className="dim">default</span>}</td>
                  <td className="td-risk">
                    <RiskMeter risk={c.risk} />
                  </td>
                  <td className="td-dur ta-r num mono-dim">{duration(c.durationMs)}</td>
                </tr>
                {open && (
                  <tr className="calls__detail-row">
                    <td colSpan={showAgent ? 8 : 7}>
                      <CallPeek call={c} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CallPeek({ call }: { call: CallSummary }) {
  const { data } = useAsync((signal) => api.call(call.id, signal), [call.id, call.status, call.outcome]);
  const matched = data?.trace.find((t) => t.result === 'matched');
  return (
    <div className="peek">
      <div className="peek__why">
        <p className="peek__reason">{call.status === 'done' && call.outcome === 'blocked' ? 'Proctor withheld the tool’s output: it contained text aimed at the agent rather than the user.' : call.reason}</p>
        {data && (
          <p className="peek__trace">
            {matched ? (
              <>
                Checked {data.trace.length} rule{data.trace.length === 1 ? '' : 's'}; <strong>{matched.ruleId}</strong> matched
                {matched.detail ? ` (${matched.detail})` : ''}.
              </>
            ) : (
              <>No rule matched after {data.trace.length} checks, so the policy default applied.</>
            )}
            {data.judge && (
              <>
                {' '}
                Judge ({data.judge.model}) answered <strong>{data.judge.answer}</strong>: {data.judge.rationale}
              </>
            )}
          </p>
        )}
        {call.approval?.by && (
          <p className="peek__approval">
            {call.outcome === 'rejected' ? 'Rejected' : 'Approved'} by <strong>{call.approval.by}</strong>
            {call.approval.note ? `: “${call.approval.note}”` : ''}
          </p>
        )}
      </div>
      {data && data.findingsList.length > 0 && (
        <ul className="peek__findings" aria-label="Scanner findings">
          {data.findingsList.slice(0, 4).map((f, i) => (
            <li key={i}>
              <span className={`sev sev--${f.severity}`}>{f.severity}</span> <span className="peek__kind">{f.detector}</span>{' '}
              <code>{f.excerpt}</code>
            </li>
          ))}
        </ul>
      )}
      <Link to={`/calls/${call.id}`} className="peek__open">
        Open the full record <ArrowUpRight size={13} aria-hidden="true" />
      </Link>
    </div>
  );
}
