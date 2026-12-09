import type { CallSummary } from '@api-types';
import { ApprovalBoard } from '../components/ApprovalBoard';
import { DecisionMark } from '../components/Marks';
import { Link, Notice, PageHeader, SectionTitle, Skeleton } from '../components/ui';
import { api } from '../lib/api';
import { argsLine, duration, stamp } from '../lib/format';
import { useAsync, useDocumentTitle } from '../lib/hooks';
import { useLive } from '../lib/live';

export function ApprovalsScreen() {
  const held = useLive((s) => s.held);
  const liveCalls = useLive((s) => s.calls);
  useDocumentTitle('Approvals', held.length);
  // Re-fetch decided history whenever the queue changes.
  const decided = useAsync((signal) => api.calls({ status: 'done', limit: 300 }, signal), [held.length]);
  const recent: CallSummary[] = (decided.data?.items ?? liveCalls)
    .filter((c) => c.decision === 'require_approval' && c.status === 'done')
    .slice(0, 25);

  return (
    <div className="screen">
      <PageHeader
        title="Approvals"
        lede="Calls held for a person. The agent waits on each one; if no one decides in time, Proctor rejects it."
      />
      <SectionTitle aside={held.length > 0 ? <span className="count-tag num">{held.length} waiting</span> : undefined}>Waiting</SectionTitle>
      <ApprovalBoard held={held} full />

      <SectionTitle>Recently decided</SectionTitle>
      {decided.loading && !decided.data ? (
        <Skeleton rows={4} />
      ) : recent.length === 0 ? (
        <Notice>No held calls have been decided yet.</Notice>
      ) : (
        <ul className="decided">
          {recent.map((c) => {
            return (
              <li key={c.id} className="decided__item">
                <DecisionMark call={c} />
                <div className="decided__body">
                  <p>
                    <strong>{c.agentName}</strong> · <code>{c.toolKey}</code> <code className="dim">{argsLine(c.argsPreview)}</code>
                  </p>
                  <p className="decided__meta">
                    {c.outcome === 'timed_out'
                      ? (c.approval?.note?.replace(/[.!?\s]+$/, '') ?? 'No one decided in time, so Proctor rejected it')
                      : `${c.outcome === 'rejected' ? 'Rejected' : 'Approved'} by ${c.approval?.by ?? 'unknown'}${c.approval?.note ? `: “${c.approval.note}”` : ''}`}{' '}
                    · {stamp(c.receivedAt)}
                    {c.durationMs !== null ? ` · agent waited ${duration(c.durationMs)}` : ''}
                  </p>
                </div>
                <Link to={`/calls/${c.id}`} className="decided__open">
                  Record
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
