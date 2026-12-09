import { ArrowLeft } from 'lucide-react';
import type { CallDetail, TraceStepView } from '@api-types';
import { ApprovalSign } from '../components/ApprovalSign';
import { DecisionSign } from '../components/DecisionSign';
import { RiskMeter } from '../components/Marks';
import { CopyButton, JsonView, Link, Notice, PageHeader, SectionTitle, Skeleton } from '../components/ui';
import { api } from '../lib/api';
import { DECISION_WORD, duration, shortHash, stamp } from '../lib/format';
import { useAsync, useDocumentTitle } from '../lib/hooks';
import { useLive } from '../lib/live';

const TRACE_WORD: Record<TraceStepView['result'], string> = {
  matched: 'matched',
  no_match: 'did not match',
  judge_no: 'judge said no',
  judge_unavailable: 'judge unavailable',
  disabled: 'disabled',
};

const LEDGER_WORD: Record<string, string> = {
  'call.received': 'Call received',
  'call.decided': 'Policy decided',
  'approval.requested': 'Held for a person',
  'approval.resolved': 'Person decided',
  'call.completed': 'Call completed',
};

/** A held call can end with no one deciding (timeout, agent left, shutdown); don't label that "Person decided". */
function ledgerWord(type: string, payload: unknown): string {
  if (type === 'approval.resolved' && !(payload as { by?: string | null } | null)?.by) return 'No one decided';
  return LEDGER_WORD[type] ?? type;
}

export function CallDetailScreen({ id }: { id: string }) {
  // Refetch when the live copy of this call changes, so a held call updates in place.
  const liveVersion = useLive((s) => {
    const c = s.calls.find((x) => x.id === id);
    return c ? `${c.status}:${c.outcome}` : '';
  });
  const held = useLive((s) => s.held.length);
  const { data, error, loading } = useAsync((signal) => api.call(id, signal), [id, liveVersion]);
  useDocumentTitle(data ? data.toolKey : 'Call', held);

  if (loading && !data) return <div className="screen"><Skeleton rows={10} /></div>;
  if (error || !data)
    return (
      <div className="screen">
        <Notice tone="danger" action={<Link to="/">Back to Live</Link>}>
          {error?.message ?? 'This call could not be found.'}
        </Notice>
      </div>
    );

  return (
    <div className="screen">
      <Link to="/" className="back">
        <ArrowLeft size={15} aria-hidden="true" /> Live
      </Link>
      <PageHeader
        title={data.toolKey}
        lede={
          <>
            {data.agentName} · {stamp(data.receivedAt)} · session{' '}
            <Link to={`/sessions/${encodeURIComponent(data.sessionId)}`}>{data.sessionId.replace(/^ses_/, '')}</Link>
          </>
        }
      />

      <div className="detail-sign">
        {data.status === 'held' ? (
          <ApprovalSign call={data} active full />
        ) : (
          <DecisionSign call={data}>
            <Posted call={data} />
          </DecisionSign>
        )}
      </div>

      <div className="detail-grid">
        <section className="detail-main">
          <SectionTitle>Why</SectionTitle>
          <Why call={data} />

          {data.findingsList.length > 0 && (
            <>
              <SectionTitle>What the scanner found</SectionTitle>
              <table className="mini-table">
                <thead>
                  <tr>
                    <th scope="col">Severity</th>
                    <th scope="col">Type</th>
                    <th scope="col">Where</th>
                    <th scope="col">Excerpt (secrets masked)</th>
                  </tr>
                </thead>
                <tbody>
                  {data.findingsList.map((f, i) => (
                    <tr key={i}>
                      <td>
                        <span className={`sev sev--${f.severity}`}>{f.severity}</span>
                      </td>
                      <td>
                        {f.detector} · {f.kind.replace(/\+/g, ', ')}
                      </td>
                      <td>
                        <code>{f.location}</code>
                      </td>
                      <td>
                        <code>{f.excerpt}</code>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          <SectionTitle aside={<CopyButton value={JSON.stringify(data.args, null, 2)} label="Copy arguments" />}>What the agent asked for</SectionTitle>
          <div className="plate">
            <JsonView value={data.args} />
          </div>

          <SectionTitle>What the agent saw</SectionTitle>
          {data.responsePreview ? (
            <div className={`plate${data.isError ? ' plate--error' : ''}`}>
              <pre className="response">{data.responsePreview}</pre>
            </div>
          ) : (
            <Notice>{data.status === 'done' ? 'The tool returned nothing.' : 'The call hasn’t finished yet.'}</Notice>
          )}

        </section>

        <aside className="detail-side">
          <SectionTitle>Record</SectionTitle>
          <dl className="facts">
            <dt>Decision</dt>
            <dd>{data.decision ? DECISION_WORD[data.decision] : 'Pending'}</dd>
            <dt>Rule</dt>
            <dd>
              {data.ruleId ? <Link to={`/policy#rule-${data.ruleId}`}>{data.ruleId}</Link> : 'Policy default'}
            </dd>
            <dt>Risk</dt>
            <dd>
              <RiskMeter risk={data.risk} showLabel />
            </dd>
            <dt>Total time</dt>
            <dd className="num">{duration(data.durationMs)}</dd>
            <dt>Upstream time</dt>
            <dd className="num">{duration(data.upstreamMs)}</dd>
            {data.approval?.by && (
              <>
                <dt>Decided by</dt>
                <dd>
                  {data.approval.by}
                  {data.approval.note && <span className="facts__note">“{data.approval.note}”</span>}
                </dd>
              </>
            )}
            <dt>Call id</dt>
            <dd className="mono-dim">
              {data.id} <CopyButton value={data.id} label="Copy call id" />
            </dd>
          </dl>

          <SectionTitle>Ledger entries</SectionTitle>
          <ol className="chain">
            {data.ledger.map((e) => (
              <li key={e.seq} className="chain__link">
                <span className="chain__seq num">#{e.seq}</span>
                <span className="chain__type">{ledgerWord(e.type, e.payload)}</span>
                <span className="chain__hash" title={`hash ${e.hash}\nprevious ${e.prevHash}`}>
                  {shortHash(e.hash)}
                </span>
              </li>
            ))}
          </ol>
          <p className="chain__note">
            Each entry stores the hash of the one before it. <Link to="/ledger">Verify the whole chain</Link>.
          </p>
        </aside>
      </div>
    </div>
  );
}

/** The plain sentence on the posted sign: what happened, in the order a person asks it. */
function Posted({ call }: { call: CallDetail }) {
  const by = call.approval?.by ?? 'A person';
  const note = call.approval?.note;
  const top = call.findingsList[0];
  let message: string;
  let why: string | null = call.reason;
  switch (call.outcome) {
    case 'blocked':
      message = 'Proctor withheld what came back: it contained text aimed at the agent. The agent was told the output was withheld.';
      why = `The policy let it run: ${call.reason}`;
      break;
    case 'rejected':
      message = `${by} rejected it, and the agent was told${note ? ` why: “${note}”` : ' it was rejected.'}`;
      break;
    case 'timed_out':
      // The gateway records why: the clock ran out, the agent stopped waiting, or Proctor shut down.
      message = note ?? 'No one decided before the clock ran out, so Proctor rejected it.';
      break;
    case 'approved':
      message = `${by} approved it, and the call ran.`;
      break;
    case 'redacted':
      message = 'It ran, and personal data in the response was masked before the agent saw it.';
      break;
    case 'error':
      message = 'The policy let it run, but the upstream server returned an error.';
      break;
    case 'denied':
      message = call.reason ?? 'The policy refused this call, and the agent was told so.';
      why = null;
      break;
    case 'allowed':
      message = call.reason ?? 'The policy let this call run.';
      why = null;
      break;
    default:
      message = 'Proctor is still working on this call.';
  }
  return (
    <div className="sign__panel">
      <p className="sign__message">{message}</p>
      <p className="sign__why">
        <span className="sign__rule">{call.ruleId ?? 'policy default'}</span>
        {why && <span className="sign__reason">{why}</span>}
      </p>
      {call.outcome === 'blocked' && top && (
        <p className="sign__why">
          <span className="sign__rule">scanner</span>
          <span className="sign__reason">
            {top.kind.replace(/\+/g, ', ')} in <code>{top.location}</code>, {top.severity} severity
          </span>
        </p>
      )}
    </div>
  );
}

function Step({ step, n }: { step: TraceStepView; n: number }) {
  return (
    <li className={`trace__step is-${step.result}`} data-n={n}>
      <span className="trace__rule">{step.ruleId}</span>
      <span className="trace__result">{TRACE_WORD[step.result]}</span>
      {step.detail && <span className="trace__detail">{step.detail}</span>}
    </li>
  );
}

/** The rule that decided comes first; the rules checked before it fold into one line. */
function Why({ call }: { call: CallDetail }) {
  const at = call.ruleId ? call.trace.findIndex((t) => t.ruleId === call.ruleId) : -1;
  const decided = at >= 0 ? call.trace[at]! : null;
  const before = at >= 0 ? call.trace.slice(0, at) : call.trace;
  const noneMatched = before.every((t) => t.result === 'no_match');
  return (
    <div className="verdict">
      <ol className="trace trace--decided" aria-label="The rule that decided">
        {decided ? (
          <Step step={decided} n={at + 1} />
        ) : (
          <li className="trace__step is-matched" data-n="–">
            <span className="trace__rule">policy default</span>
            <span className="trace__result">applied</span>
            <span className="trace__detail">{call.reason}</span>
          </li>
        )}
      </ol>
      {call.judge && (
        <p className="verdict__judge">
          The judge ({call.judge.model}, {duration(call.judge.latencyMs)}) answered <strong>{call.judge.answer}</strong>: {call.judge.rationale}
        </p>
      )}
      {before.length > 0 && (
        <details className="trace-more">
          <summary>
            {decided ? `${before.length} rule${before.length === 1 ? '' : 's'} checked first` : `All ${before.length} rules checked`}, {noneMatched ? 'none matched' : 'none applied'}
          </summary>
          <ol className="trace" aria-label="Rules checked before it, in order">
            {before.map((t, i) => (
              <Step key={t.ruleId + i} step={t} n={i + 1} />
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}
