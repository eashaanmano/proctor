import type { CSSProperties } from 'react';
import type { Overview } from '@api-types';
import { ago, num } from '../lib/format';
import { useNow } from '../lib/hooks';
import { Link } from './ui';

/**
 * The last 24 hours in one ruled line, with the hourly record under it:
 * calls that went through above the baseline, calls that were stopped below it.
 */
export function StatStrip({ overview }: { overview: Overview }) {
  const now = useNow();
  const t = overview.totals;
  const stopped = t.denied + t.rejected + t.timed_out + t.blocked;
  const verified = overview.ledger.lastVerified;
  const peak = Math.max(1, ...overview.series.map((p) => Math.max(p.allowed, p.stopped)));

  return (
    <section className="strip" aria-label="Last 24 hours">
      <dl className="strip__stats">
        <div>
          <dt>Calls, 24 h</dt>
          <dd className="num">{num(t.calls)}</dd>
        </div>
        <div>
          <dt>Stopped</dt>
          <dd className="num">
            {num(stopped)}
            {t.calls > 0 && <small>{Math.round((stopped / t.calls) * 100)}%</small>}
          </dd>
        </div>
        <div>
          <dt>Decided by a person</dt>
          <dd className="num">{num(t.approved + t.rejected)}</dd>
        </div>
        <div>
          <dt>Scanner findings</dt>
          <dd className="num">{num(overview.findings)}</dd>
        </div>
        <div>
          <dt>Ledger</dt>
          <dd className="strip__ledger">
            <Link to="/ledger" className={verified && !verified.ok ? 'is-broken' : ''}>
              <span className="num">#{num(overview.ledger.headSeq)}</span>
              <small>{verified ? (verified.ok ? `verified to #${verified.headSeq}, ${ago(verified.at, now)}` : 'chain BROKEN') : 'not verified yet'}</small>
            </Link>
          </dd>
        </div>
      </dl>
      <figure className="hist" aria-label="Calls per hour over the last 24 hours">
        <div className="hist__bars">
          {overview.series.map((p) => (
            <div
              key={p.t}
              className="hist__col"
              title={`${new Date(p.t).getHours().toString().padStart(2, '0')}:00 · ${p.allowed} through, ${p.stopped} stopped`}
            >
              <span className="hist__up" style={{ '--v': p.allowed / peak } as CSSProperties} />
              <span className="hist__down" style={{ '--v': p.stopped / peak } as CSSProperties} />
            </div>
          ))}
        </div>
        <figcaption className="hist__legend">
          <span>
            <i className="hist__key hist__key--up" /> went through
          </span>
          <span>
            <i className="hist__key hist__key--down" /> stopped
          </span>
          <span className="hist__span">24 h ago → now</span>
        </figcaption>
      </figure>
    </section>
  );
}
