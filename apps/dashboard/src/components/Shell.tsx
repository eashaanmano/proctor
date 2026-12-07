import type { ReactNode } from 'react';
import { Activity, FileText, Hand, History, Link2, LogOut, ScrollText } from 'lucide-react';
import { ago, num } from '../lib/format';
import { useNow } from '../lib/hooks';
import { useLive } from '../lib/live';
import { linkHandler, useLocation } from '../lib/router';
import { Pictogram } from './Pictogram';

const NAV = [
  { to: '/', label: 'Live', icon: Activity, match: (p: string) => p === '/' || p.startsWith('/calls') },
  { to: '/approvals', label: 'Approvals', icon: Hand, match: (p: string) => p.startsWith('/approvals') },
  { to: '/sessions', label: 'Sessions', icon: History, match: (p: string) => p.startsWith('/sessions') },
  { to: '/policy', label: 'Policy', icon: ScrollText, match: (p: string) => p.startsWith('/policy') },
  { to: '/ledger', label: 'Ledger', icon: Link2, match: (p: string) => p.startsWith('/ledger') },
  { to: '/reports', label: 'Reports', icon: FileText, match: (p: string) => p.startsWith('/reports') },
];

export function Shell({ user, onSignOut, children }: { user: string; onSignOut: () => void; children: ReactNode }) {
  const { path } = useLocation();
  const held = useLive((s) => s.held.length);
  const connection = useLive((s) => s.connection);
  const overview = useLive((s) => s.overview);
  const now = useNow();
  const verified = overview?.ledger.lastVerified;
  // Shown only in the narrow top bar, where the full upstream list has no room: silent while healthy.
  const down = overview?.upstreams.filter((u) => u.status === 'error' || u.status === 'connecting') ?? [];

  return (
    <div className="shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <nav className="rail" aria-label="Primary">
        <a href="/" onClick={linkHandler('/')} className="rail__brand" aria-label="Proctor home">
          <span className="rail__logo" aria-hidden="true">
            <Pictogram mark="held" size={18} />
          </span>
          <span className="rail__name">Proctor</span>
        </a>

        <ul className="rail__nav">
          {NAV.map(({ to, label, icon: Icon, match }) => {
            const current = match(path);
            return (
              <li key={to}>
                <a href={to} onClick={linkHandler(to)} className={`rail__link${current ? ' is-current' : ''}`} aria-current={current ? 'page' : undefined}>
                  <Icon size={17} strokeWidth={1.9} aria-hidden="true" />
                  <span>{label}</span>
                  {label === 'Approvals' && held > 0 && (
                    <span className="rail__count num" aria-label={`${held} waiting`}>
                      {held}
                    </span>
                  )}
                </a>
              </li>
            );
          })}
        </ul>

        <div className="rail__status">
          <p className={`rail__conn rail__conn--${connection}`}>
            <span className="rail__dot" aria-hidden="true" />
            {connection === 'live' ? 'Live' : connection === 'connecting' ? 'Connecting…' : 'Reconnecting…'}
          </p>
          {overview && (
            <ul className="rail__upstreams" aria-label="Upstream servers">
              {overview.upstreams.map((u) => (
                <li key={u.name} title={u.error ?? `${u.tools.length} tools`}>
                  <span className={`rail__up rail__up--${u.status}`} aria-hidden="true" />
                  <span className="rail__up-name">{u.name}</span>
                  <span className="rail__up-state">{u.status === 'connected' ? `${u.tools.length} tools` : u.status}</span>
                </li>
              ))}
            </ul>
          )}
          {down.length > 0 && (
            <p className="rail__up-alert" title={down.map((u) => `${u.name}: ${u.error ?? u.status}`).join('\n')}>
              <span className="rail__up rail__up--error" aria-hidden="true" />
              {down.length === 1 ? `${down[0]!.name} ${down[0]!.status === 'error' ? 'down' : 'connecting'}` : `${down.length} servers down`}
            </p>
          )}
          {overview && (
            <a href="/ledger" onClick={linkHandler('/ledger')} className={`rail__chain${verified && !verified.ok ? ' is-broken' : ''}`}>
              <span className="rail__chain-line">
                {verified ? (
                  verified.ok ? (
                    <>
                      <span className="rail__chain-k">Chain </span>verified to #{num(verified.headSeq)}
                    </>
                  ) : (
                    'Chain broken'
                  )
                ) : (
                  'Chain not yet verified'
                )}
              </span>
              <span className="rail__chain-sub num">
                head #{num(overview.ledger.headSeq)} · {verified ? ago(verified.at, now) : 'verify now'}
              </span>
            </a>
          )}
          <div className="rail__user">
            <span className="rail__user-name" title="Approvals you make are recorded under this name">
              {user}
            </span>
            <button type="button" className="rail__signout" onClick={onSignOut} aria-label="Sign out" title="Sign out">
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </nav>
      <main id="main" className="main" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
