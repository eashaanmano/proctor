import { useEffect, useRef, useState } from 'react';
import type { LedgerEntryView } from '@api-types';
import { Pictogram } from '../components/Pictogram';
import { toast } from '../components/Toasts';
import { Button, CopyButton, JsonView, Link, Notice, PageHeader, Skeleton } from '../components/ui';
import { api } from '../lib/api';
import { ago, num, shortHash, stamp } from '../lib/format';
import { useAsync, useDocumentTitle, useNow } from '../lib/hooks';
import { useLive } from '../lib/live';

const TYPES = [
  ['', 'All entries'],
  ['call.decided', 'Policy decisions'],
  ['approval.resolved', 'Approval outcomes'],
  ['call.completed', 'Completed calls'],
  ['policy.loaded', 'Policy loads'],
  ['ledger.verified', 'Verifications'],
  ['gateway.started', 'Gateway starts'],
] as const;

export function LedgerScreen() {
  const held = useLive((s) => s.held.length);
  const overview = useLive((s) => s.overview);
  const verification = useLive((s) => s.lastVerification ?? s.overview?.ledger.lastVerified ?? null);
  const now = useNow();
  useDocumentTitle('Ledger', held);
  const [type, setType] = useState('');
  const [extra, setExtra] = useState<LedgerEntryView[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [openSeq, setOpenSeq] = useState<number | null>(null);
  const headSeq = overview?.ledger.headSeq ?? 0;
  // Entries store the agent id; people read the display name used everywhere else.
  const agentNames = new Map((overview?.agents ?? []).map((a) => [a.id, a.name] as const));

  const { data, loading } = useAsync(
    async (signal) => {
      const page = await api.ledger({ limit: 60, ...(type ? { type } : {}) }, signal);
      setExtra([]);
      setCursor(page.nextCursor);
      return page.items;
    },
    [type, Math.floor(headSeq / 10)],
  );
  const rows = [...(data ?? []), ...extra];

  // Guide words: the first and last entry in view, like the head of a dictionary page.
  const [guide, setGuide] = useState<{ first: number; last: number } | null>(null);
  const tableRef = useRef<HTMLTableSectionElement>(null);
  useEffect(() => {
    const body = tableRef.current;
    if (!body) return;
    const visible = new Set<number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const seq = Number((e.target as HTMLElement).dataset.seq);
          if (e.isIntersecting) visible.add(seq);
          else visible.delete(seq);
        }
        if (visible.size) setGuide({ first: Math.max(...visible), last: Math.min(...visible) });
      },
      { threshold: 0.6 },
    );
    body.querySelectorAll('tr[data-seq]').forEach((tr) => io.observe(tr));
    return () => io.disconnect();
  }, [rows.length, type]);

  const verify = async () => {
    setVerifying(true);
    try {
      const v = await api.verify();
      toast(v.ok ? 'allow' : 'deny', v.ok ? `Chain intact: ${num(v.checked)} entries re-hashed.` : v.message);
    } catch (err) {
      toast('error', (err as Error).message);
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="screen">
      <PageHeader
        title="Ledger"
        lede="Every step Proctor takes, in order. Each entry carries the hash of the one before it, so an edited or deleted entry breaks the chain."
        actions={
          <Button variant="primary" busy={verifying} onClick={() => void verify()}>
            Verify the chain
          </Button>
        }
      />

      <section className={`integrity${verification ? (verification.ok ? ' is-ok' : ' is-broken') : ''}`} aria-live="polite">
        <span className={`integrity__pict mark--${verification ? (verification.ok ? 'allow' : 'deny') : 'held'}`}>
          <Pictogram mark={verification ? (verification.ok ? 'allow' : 'deny') : 'held'} size={22} />
        </span>
        <div className="integrity__text">
          <p className="integrity__headline">
            {verification ? (verification.ok ? 'Chain intact' : `Chain broken at entry #${verification.firstBad?.seq ?? '?'}`) : 'Not verified yet'}
          </p>
          <p className="integrity__detail">
            {verification
              ? verification.ok
                ? `Every entry up to #${num(verification.headSeq)} re-hashed and linked, ${ago(verification.at, now)}.${
                    headSeq > verification.headSeq ? ` ${num(headSeq - verification.headSeq)} newer entries are checked on the next verification.` : ''
                  }`
                : `${verification.message} Checked ${ago(verification.at, now)}.`
              : 'Run a verification to re-hash every entry from the start.'}
          </p>
        </div>
        {overview && (
          <dl className="integrity__facts">
            <div>
              <dt>Head</dt>
              <dd className="num">#{num(overview.ledger.headSeq)}</dd>
            </div>
            <div>
              <dt>Head hash</dt>
              <dd>
                <code title={overview.ledger.headHash}>{shortHash(overview.ledger.headHash)}</code> <CopyButton value={overview.ledger.headHash} label="Copy head hash" />
              </dd>
            </div>
            <div>
              <dt>Hashing</dt>
              <dd>{overview.ledger.hmac ? 'HMAC-SHA256, keyed' : 'SHA-256, no key'}</dd>
            </div>
          </dl>
        )}
      </section>
      {overview && !overview.ledger.hmac && (
        <p className="hint">
          Set <code>PROCTOR_LEDGER_KEY</code> before starting Proctor so someone with database access can’t rebuild a valid chain after editing it.
        </p>
      )}

      <div className="ledger-head">
        <label className="select">
          <span className="visually-hidden">Entry type</span>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            {TYPES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <p className="guide-words num" aria-live="off">
          {guide ? (
            <>
              #{num(guide.first)} <span aria-hidden="true">—</span> #{num(guide.last)}
            </>
          ) : null}
        </p>
      </div>

      {loading && !data ? (
        <Skeleton rows={10} />
      ) : rows.length === 0 ? (
        <Notice>No entries of this kind yet.</Notice>
      ) : (
        <table className="table ledger">
          <thead>
            <tr>
              <th scope="col" className="ta-r">
                Seq
              </th>
              <th scope="col">Time</th>
              <th scope="col">Entry</th>
              <th scope="col">Agent</th>
              <th scope="col">Call</th>
              <th scope="col">Hash</th>
              <th scope="col">Links to</th>
            </tr>
          </thead>
          <tbody ref={tableRef}>
            {rows.map((e) => (
              <LedgerRow key={e.seq} entry={e} agentName={e.agentId ? agentNames.get(e.agentId) : undefined} open={openSeq === e.seq} onToggle={() => setOpenSeq((s) => (s === e.seq ? null : e.seq))} />
            ))}
          </tbody>
        </table>
      )}
      {cursor && (
        <div className="load-more">
          <Button
            variant="quiet"
            onClick={async () => {
              const page = await api.ledger({ before: Number(cursor), limit: 100, ...(type ? { type } : {}) });
              setExtra((x) => [...x, ...page.items]);
              setCursor(page.nextCursor);
            }}
          >
            Load earlier entries
          </Button>
        </div>
      )}
    </div>
  );
}

function LedgerRow({ entry: e, agentName, open, onToggle }: { entry: LedgerEntryView; agentName?: string | undefined; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr data-seq={e.seq} className={`ledger__row${open ? ' is-open' : ''}`} onClick={onToggle} tabIndex={0} onKeyDown={(k) => (k.key === 'Enter' ? onToggle() : undefined)} aria-expanded={open}>
        <td className="ta-r num">#{e.seq}</td>
        <td className="num">{stamp(e.ts)}</td>
        <td>
          <code>{e.type}</code>
        </td>
        <td title={e.agentId ?? undefined}>{e.agentId ? (agentName ?? e.agentId) : <span className="dim">—</span>}</td>
        <td>
          {e.callId ? (
            <Link to={`/calls/${e.callId}`}>
              <code>{e.callId.slice(-8)}</code>
            </Link>
          ) : (
            <span className="dim">—</span>
          )}
        </td>
        <td>
          <code title={e.hash}>{shortHash(e.hash)}</code>
        </td>
        <td>
          <code className="dim" title={e.prevHash}>
            {e.seq === 1 ? 'genesis' : shortHash(e.prevHash)}
          </code>
        </td>
      </tr>
      {open && (
        <tr className="ledger__payload">
          <td colSpan={7}>
            <JsonView value={e.payload} />
          </td>
        </tr>
      )}
    </>
  );
}
