import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { Pictogram } from '../components/Pictogram';
import { Notice, PageHeader, SectionTitle, Skeleton } from '../components/ui';
import { api } from '../lib/api';
import { day, duration, num, OUTCOME_WORD } from '../lib/format';
import { useAsync, useDocumentTitle } from '../lib/hooks';
import { useLive } from '../lib/live';

const PRESETS = [
  { id: '1d', label: 'Last 24 hours', days: 1 },
  { id: '7d', label: 'Last 7 days', days: 7 },
  { id: '30d', label: 'Last 30 days', days: 30 },
  { id: '90d', label: 'Last 90 days', days: 90 },
] as const;

export function ReportsScreen() {
  const held = useLive((s) => s.held.length);
  useDocumentTitle('Reports', held);
  const [preset, setPreset] = useState<(typeof PRESETS)[number]['id']>('7d');
  const range = useMemo(() => {
    const to = new Date();
    const days = PRESETS.find((p) => p.id === preset)!.days;
    return { from: new Date(to.getTime() - days * 86_400_000), to };
  }, [preset]);
  const { data, loading, error } = useAsync((signal) => api.reportData(range.from, range.to, signal), [range]);

  const stopped = data ? data.totals.denied + data.totals.rejected + data.totals.timed_out + data.totals.blocked : 0;

  return (
    <div className="screen">
      <PageHeader
        title="Evidence report"
        lede="What your agents did, what was stopped, and who approved what, with the ledger’s integrity checked at the moment you export."
      />

      <div className="report-bar">
        <div className="seg" role="radiogroup" aria-label="Period">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" role="radio" aria-checked={preset === p.id} className={`seg__opt${preset === p.id ? ' is-on' : ''}`} onClick={() => setPreset(p.id)}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="report-bar__downloads">
          <a className="btn btn--primary" href={api.reportUrl(range.from, range.to, 'md')} download>
            <Download size={15} aria-hidden="true" />
            <span>Download Markdown</span>
          </a>
          <a className="btn btn--plain" href={api.reportUrl(range.from, range.to, 'json')} download>
            <span>JSON</span>
          </a>
        </div>
      </div>

      {loading && !data ? (
        <Skeleton rows={8} />
      ) : error || !data ? (
        <Notice tone="danger">{error?.message ?? 'Could not build the report.'}</Notice>
      ) : (
        <div className="report">
          <section className={`integrity integrity--compact${data.ledger.ok ? ' is-ok' : ' is-broken'}`}>
            <span className={`integrity__pict mark--${data.ledger.ok ? 'allow' : 'deny'}`}>
              <Pictogram mark={data.ledger.ok ? 'allow' : 'deny'} size={20} />
            </span>
            <div className="integrity__text">
              <p className="integrity__headline">{data.ledger.ok ? 'Ledger verified for this export' : `Ledger broken at entry #${data.ledger.firstBad?.seq}`}</p>
              <p className="integrity__detail">
                {num(data.ledger.checked)} entries · head <code>{data.ledger.headHash.slice(0, 16)}…</code> · {data.ledger.hmac ? 'HMAC-SHA256' : 'SHA-256'}
              </p>
            </div>
          </section>

          <p className="report__period">
            {day(data.period.from)} to {day(data.period.to)} · policy <code>{data.policy.name}</code> ({data.policy.rules} rules, version <code>{data.policy.hash.slice(0, 12)}</code>)
          </p>

          <table className="table report__totals">
            <caption className="visually-hidden">Outcomes in this period</caption>
            <tbody>
              <tr>
                <th scope="row">Tool calls</th>
                <td className="ta-r num">{num(data.totals.calls)}</td>
                <td className="report__bar-cell" aria-hidden="true" />
              </tr>
              {(['allowed', 'redacted', 'approved', 'denied', 'rejected', 'timed_out', 'blocked', 'error'] as const).map((o) => (
                <tr key={o}>
                  <th scope="row">{OUTCOME_WORD[o]}</th>
                  <td className="ta-r num">{num(data.totals[o])}</td>
                  <td className="report__bar-cell" aria-hidden="true">
                    {data.totals[o] > 0 && (
                      <span className={`report__bar report__bar--${o}`} style={{ width: `${(data.totals[o] / data.totals.calls) * 100}%` }} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="report__summary">
            {num(stopped)} calls stopped · {num(data.approvals.length)} held for a person, {num(data.totals.approved + data.totals.rejected)} of them decided ·{' '}
            {num(data.findings.length)} scanner findings · {num(data.sessions)} sessions
          </p>

          <SectionTitle>Human approvals</SectionTitle>
          {data.approvals.length === 0 ? (
            <Notice>No approvals in this period.</Notice>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Agent</th>
                  <th scope="col">Tool</th>
                  <th scope="col">Decision</th>
                  <th scope="col">By</th>
                  <th scope="col" className="ta-r">
                    Waited
                  </th>
                  <th scope="col">Note</th>
                </tr>
              </thead>
              <tbody>
                {data.approvals.map((a) => (
                  <tr key={a.callId}>
                    <td>{a.agentId}</td>
                    <td>
                      <code>{a.tool}</code>
                    </td>
                    <td className={`verdict-word verdict-word--${a.verdict}`}>{a.verdict === 'timed_out' ? 'timed out' : a.verdict}</td>
                    <td>{a.by ?? '—'}</td>
                    <td className="ta-r num">{duration(a.waitedMs)}</td>
                    <td className="dim">{a.note ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <SectionTitle>Controls this evidence may support</SectionTitle>
          <p className="dim report__disclaimer">
            Pointers for a reviewer, not a certification. Whether they satisfy a control is the auditor’s call. The Markdown export carries the full tables.
          </p>
          <ul className="controls">
            <li>
              <strong>Agent tool access is restricted by written policy</strong> · {num(data.totals.denied)} denials · SOC 2 CC6.1, CC6.3
            </li>
            <li>
              <strong>Privileged actions need a person’s approval</strong> · {num(data.approvals.length)} held calls with their outcome, approver and timing · SOC 2 CC8.1; EU AI Act Art. 14
            </li>
            <li>
              <strong>Agent activity is logged and tamper-evident</strong> · {num(data.ledger.checked)} entries verified · SOC 2 CC7.2; EU AI Act Art. 12
            </li>
            <li>
              <strong>Sensitive data is kept out of agent context</strong> · {num(data.totals.redacted)} redacted results · SOC 2 C1.1
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}
