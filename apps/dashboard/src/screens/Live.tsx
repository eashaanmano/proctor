import { useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { CallSummary } from '@api-types';
import { ApprovalBoard } from '../components/ApprovalBoard';
import { CallsTable } from '../components/CallsTable';
import { Kbd } from '../components/Marks';
import { StatStrip } from '../components/StatStrip';
import { Button, Notice, PageHeader, SectionTitle, Skeleton } from '../components/ui';
import { api } from '../lib/api';
import { markOf } from '../lib/format';
import { useDocumentTitle, useKeys } from '../lib/hooks';
import { useLive } from '../lib/live';
import { navigate, setSearch, useLocation } from '../lib/router';

const VIEWS = [
  { id: 'all', label: 'All' },
  { id: 'stopped', label: 'Stopped' },
  { id: 'held', label: 'Held' },
  { id: 'through', label: 'Went through' },
] as const;
type View = (typeof VIEWS)[number]['id'];

function inView(c: CallSummary, view: View): boolean {
  const m = markOf(c);
  if (view === 'stopped') return m === 'deny' || m === 'blocked';
  if (view === 'held') return c.decision === 'require_approval';
  if (view === 'through') return m === 'allow' || m === 'redact';
  return true;
}

export function LiveScreen() {
  const { search } = useLocation();
  const view = (VIEWS.find((v) => v.id === search.get('view'))?.id ?? 'all') as View;
  const agent = search.get('agent') ?? '';
  const q = search.get('q') ?? '';

  const held = useLive((s) => s.held);
  const live = useLive((s) => s.calls);
  const fresh = useLive((s) => s.fresh);
  const overview = useLive((s) => s.overview);
  const [older, setOlder] = useState<CallSummary[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useDocumentTitle('Live', held.length);

  const agents = overview?.agents ?? [];
  const rows = useMemo(() => {
    const seen = new Set<string>();
    const all = [...live, ...older].filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
    const needle = q.trim().toLowerCase();
    return all.filter(
      (c) =>
        inView(c, view) &&
        (!agent || c.agentId === agent) &&
        (!needle || c.toolKey.toLowerCase().includes(needle) || c.argsPreview.toLowerCase().includes(needle) || (c.ruleId ?? '').includes(needle)),
    );
  }, [live, older, view, agent, q]);

  const move = (delta: number) => {
    if (!rows.length) return;
    const i = rows.findIndex((c) => c.id === focusedId);
    const next = rows[Math.min(rows.length - 1, Math.max(0, i < 0 ? 0 : i + delta))]!;
    setFocusedId(next.id);
    document.querySelector<HTMLElement>(`.calls__row[tabindex="0"]`)?.focus();
  };

  useKeys({
    j: () => move(1),
    k: () => move(-1),
    o: () => focusedId && navigate(`/calls/${focusedId}`),
    '/': (e) => {
      e.preventDefault();
      searchRef.current?.focus();
    },
    Escape: () => {
      if (document.activeElement === searchRef.current) searchRef.current?.blur();
      else setExpandedId(null);
    },
  });

  const loadOlder = async () => {
    setLoadingOlder(true);
    try {
      const last = [...live, ...older].at(-1);
      const page = await api.calls({ before: cursor ?? (last ? `${last.receivedAt}|${last.id}` : undefined), limit: 100 });
      setOlder((o) => [...o, ...page.items]);
      setCursor(page.nextCursor);
    } finally {
      setLoadingOlder(false);
    }
  };

  return (
    <div className="screen">
      <PageHeader
        title="Live"
        lede="Every tool call your agents make, as Proctor decides it."
        actions={
          <span className="hint-keys">
            <Kbd>J</Kbd>
            <Kbd>K</Kbd> move <Kbd>Enter</Kbd> open <Kbd>/</Kbd> search
          </span>
        }
      />

      <SectionTitle aside={held.length > 0 ? <span className="count-tag num">{held.length} waiting</span> : undefined}>Needs you</SectionTitle>
      <ApprovalBoard held={held} limit={3} />

      {overview ? <StatStrip overview={overview} /> : <Skeleton rows={2} />}

      <SectionTitle>Calls</SectionTitle>
      <div className="filters" role="search">
        <div className="seg" role="radiogroup" aria-label="Show">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="radio"
              aria-checked={view === v.id}
              className={`seg__opt${view === v.id ? ' is-on' : ''}`}
              onClick={() => setSearch({ view: v.id === 'all' ? null : v.id })}
            >
              {v.label}
            </button>
          ))}
        </div>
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
        <label className="search">
          <Search size={15} aria-hidden="true" />
          <span className="visually-hidden">Search calls</span>
          <input
            ref={searchRef}
            type="search"
            placeholder="Tool, argument or rule"
            defaultValue={q}
            onChange={(e) => setSearch({ q: e.target.value || null })}
          />
        </label>
      </div>

      {!overview ? (
        <Skeleton rows={8} />
      ) : rows.length === 0 ? (
        <Notice
          action={
            (view !== 'all' || agent || q) && (
              <Button variant="quiet" onClick={() => setSearch({ view: null, agent: null, q: null })}>
                Clear filters
              </Button>
            )
          }
        >
          {view !== 'all' || agent || q ? (
            'No calls match these filters.'
          ) : (
            <>
              No calls yet. Point an agent at <code>{location.origin}/mcp</code> with its key, or run <code>npm run demo</code> to see Proctor work.
            </>
          )}
        </Notice>
      ) : (
        <>
          <CallsTable
            calls={rows}
            expandedId={expandedId}
            focusedId={focusedId}
            fresh={fresh}
            caption="Tool calls, newest first"
            onToggle={(id) => setExpandedId((cur) => (cur === id ? null : id))}
            onFocusRow={setFocusedId}
          />
          {cursor !== null && (
            <div className="load-more">
              <Button variant="quiet" busy={loadingOlder} onClick={() => void loadOlder()}>
                Load older calls
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
