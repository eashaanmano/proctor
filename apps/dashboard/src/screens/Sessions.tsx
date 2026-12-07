import { useState } from 'react';
import type { SessionSummary } from '@api-types';
import { Button, Link, Notice, PageHeader, Skeleton } from '../components/ui';
import { api } from '../lib/api';
import { ago, num, stamp } from '../lib/format';
import { useAsync, useDocumentTitle, useNow } from '../lib/hooks';
import { NONE, useLive } from '../lib/live';
import { navigate, setSearch, useLocation } from '../lib/router';

export function SessionsScreen() {
  const { search } = useLocation();
  const agent = search.get('agent') ?? '';
  const held = useLive((s) => s.held.length);
  const agents = useLive((s) => s.overview?.agents ?? NONE);
  const sessionsVersion = useLive((s) => s.overview?.generatedAt ?? '');
  const now = useNow();
  useDocumentTitle('Sessions', held);
  const [extra, setExtra] = useState<SessionSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const { data, loading, error } = useAsync(
    async (signal) => {
      const page = await api.sessions({ limit: 50, ...(agent ? { agent } : {}) }, signal);
      setExtra([]);
      setCursor(page.nextCursor);
      return page.items;
    },
    [agent, sessionsVersion.slice(0, 16)],
  );
  const rows = [...(data ?? []), ...extra];

  return (
    <div className="screen">
      <PageHeader title="Sessions" lede="Each run of an agent, start to finish. Open one to replay it call by call." />
      <div className="filters">
        <label className="select">
          <span className="visually-hidden">Agent</span>
          <select value={agent} onChange={(e) => setSearch({ agent: e.target.value || null })}>
            <option value="">All agents</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {loading && !data ? (
        <Skeleton rows={8} />
      ) : error ? (
        <Notice tone="danger">{error.message}</Notice>
      ) : rows.length === 0 ? (
        <Notice>No sessions yet. A session starts with an agent’s first call.</Notice>
      ) : (
        <>
          <table className="table sessions">
            <thead>
              <tr>
                <th scope="col">Agent</th>
                <th scope="col">Started</th>
                <th scope="col">Last activity</th>
                <th scope="col" className="ta-r">
                  Calls
                </th>
                <th scope="col" className="ta-r">
                  Stopped
                </th>
                <th scope="col" className="ta-r">
                  Waiting
                </th>
                <th scope="col">Client</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id} className="table__link-row" onClick={() => navigate(`/sessions/${encodeURIComponent(s.id)}`)}>
                  <td className="td-agent">
                    <Link to={`/sessions/${encodeURIComponent(s.id)}`}>{s.agentName}</Link>
                  </td>
                  <td className="td-started num">{stamp(s.startedAt)}</td>
                  <td className="td-last num">{ago(s.lastSeenAt, now)}</td>
                  <td className="td-calls td-count ta-r num" data-label={s.calls === 1 ? 'call' : 'calls'}>
                    {num(s.calls)}
                  </td>
                  <td className={`td-stopped td-count ta-r num${s.stopped ? ' is-stopped' : ''}`} data-label="stopped">
                    {num(s.stopped)}
                  </td>
                  <td className={`td-waiting td-count ta-r num${s.held ? ' is-held' : ''}`} data-label="waiting">
                    {num(s.held)}
                  </td>
                  <td className="td-client dim ellipsis">{s.client ?? s.transport}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {cursor && (
            <div className="load-more">
              <Button
                variant="quiet"
                onClick={async () => {
                  const page = await api.sessions({ before: cursor, limit: 50, ...(agent ? { agent } : {}) });
                  setExtra((x) => [...x, ...page.items]);
                  setCursor(page.nextCursor);
                }}
              >
                Load older sessions
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
