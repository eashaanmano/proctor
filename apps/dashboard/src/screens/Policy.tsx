import { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { DryRunResult } from '@api-types';
import { RiskMeter, RuleDecision } from '../components/Marks';
import { toast } from '../components/Toasts';
import { Button, CopyButton, Link, Notice, PageHeader, SectionTitle, Skeleton } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { duration, num, shortHash, stamp } from '../lib/format';
import { useAsync, useDocumentTitle } from '../lib/hooks';
import { NONE, useLive } from '../lib/live';

const EXAMPLES: Array<{ label: string; tool: string; args: Record<string, unknown> }> = [
  { label: 'Drop a table', tool: 'db.query', args: { sql: 'DROP TABLE users' } },
  { label: 'Delete some rows', tool: 'db.query', args: { sql: "DELETE FROM users WHERE created_at < '2026-01-01'" } },
  { label: 'Read .env', tool: 'fs.read_file', args: { path: '.env' } },
  { label: 'Merge a PR', tool: 'github.merge_pull_request', args: { number: 214 } },
  { label: 'Post to #general', tool: 'slack.post_message', args: { channel: '#general', text: 'Deploy is done' } },
];

export function PolicyScreen() {
  const held = useLive((s) => s.held.length);
  const policyHash = useLive((s) => s.overview?.policy.hash ?? '');
  const upstreams = useLive((s) => s.overview?.upstreams ?? NONE);
  const agents = useLive((s) => s.overview?.agents ?? NONE);
  useDocumentTitle('Policy', held);
  const { data, loading, error, reload } = useAsync((signal) => api.policy(signal), [policyHash]);
  const [reloading, setReloading] = useState(false);

  useEffect(() => {
    if (!data || !location.hash) return;
    document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: 'center' });
  }, [data]);

  const tools = useMemo(() => upstreams.flatMap((u) => u.tools.map((t) => `${u.name}.${t}`)).sort(), [upstreams]);

  if (loading && !data) return <div className="screen"><Skeleton rows={12} /></div>;
  if (error || !data) return <div className="screen"><Notice tone="danger">{error?.message ?? 'Could not load the policy.'}</Notice></div>;

  return (
    <div className="screen">
      <PageHeader
        title="Policy"
        lede={
          <>
            <code>{data.source.split(/[\\/]/).slice(-2).join('/')}</code> · {data.rules.length} rules · version{' '}
            <code title={data.hash}>{shortHash(data.hash)}</code> · loaded {stamp(data.loadedAt)}
          </>
        }
        actions={
          <Button
            variant="quiet"
            busy={reloading}
            icon={<RefreshCw size={15} />}
            onClick={async () => {
              setReloading(true);
              try {
                await api.reloadPolicy();
                reload();
                toast('allow', 'Policy file re-read.');
              } catch (err) {
                toast('error', (err as Error).message);
              } finally {
                setReloading(false);
              }
            }}
          >
            Re-read file
          </Button>
        }
      />

      {data.issues.length > 0 && (
        <Notice tone="danger">
          <strong>The policy file has {data.issues.length} problem{data.issues.length === 1 ? '' : 's'}, so Proctor kept the last good version.</strong>
          <ul className="issues">
            {data.issues.map((i, k) => (
              <li key={k}>
                <code>{i.path}</code> {i.message}
              </li>
            ))}
          </ul>
        </Notice>
      )}

      <dl className="policy-facts">
        <div>
          <dt>When no rule matches</dt>
          <dd>
            <RuleDecision decision={data.defaultDecision} />
          </dd>
        </div>
        <div>
          <dt>Approval timeout</dt>
          <dd className="num">{duration(data.approvalTimeoutMs)}</dd>
        </div>
        <div>
          <dt>Secrets in output</dt>
          <dd>{data.scanner.secrets}</dd>
        </div>
        <div>
          <dt>Personal data</dt>
          <dd>{data.scanner.pii}</dd>
        </div>
        <div>
          <dt>Prompt injection</dt>
          <dd>
            {data.scanner.injection} at {data.scanner.injectionThreshold}+
          </dd>
        </div>
      </dl>

      <TryCall tools={tools} agents={agents.map((a) => ({ id: a.id, name: a.name }))} />

      <SectionTitle aside={<span className="dim">Checked top to bottom. The first match decides.</span>}>Rules</SectionTitle>
      <table className="table rules">
        <thead>
          <tr>
            <th scope="col" className="ta-r">
              #
            </th>
            <th scope="col">Rule</th>
            <th scope="col">Decides</th>
            <th scope="col">Applies to</th>
            <th scope="col">Risk</th>
            <th scope="col" className="ta-r">
              Hits, 24 h
            </th>
          </tr>
        </thead>
        <tbody>
          {data.rules.map((r, i) => (
            <tr key={r.id} id={`rule-${r.id}`} className={r.enabled ? '' : 'is-disabled'}>
              <td className="ta-r num dim">{i + 1}</td>
              <td>
                <p className="rules__id">
                  {r.id}
                  {!r.enabled && <span className="dim"> (disabled)</span>}
                </p>
                {r.description && <p className="rules__desc">{r.description}</p>}
                {r.judge && <p className="rules__judge">Asks the judge: “{r.judge}”</p>}
              </td>
              <td>
                <RuleDecision decision={r.decision} />
              </td>
              <td className="rules__scope">
                <code>{r.tools.length ? r.tools.join(', ') : 'any tool'}</code>
                {r.agents.length > 0 && <span className="dim"> · agents {r.agents.join(', ')}</span>}
                {r.conditions.map((c, k) => (
                  <span key={k} className="rules__cond">
                    {c}
                  </span>
                ))}
              </td>
              <td>
                <RiskMeter risk={r.risk} />
              </td>
              <td className="ta-r num">{r.hits24h > 0 ? <Link to={`/?q=${encodeURIComponent(r.id)}`}>{num(r.hits24h)}</Link> : <span className="dim">0</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <details className="source">
        <summary>Policy file source</summary>
        <div className="plate source__body">
          <div className="source__tools">
            <CopyButton value={data.yaml} label="Copy policy YAML" />
          </div>
          <pre className="source__yaml">{data.yaml}</pre>
        </div>
      </details>
    </div>
  );
}

function TryCall({ tools, agents }: { tools: string[]; agents: Array<{ id: string; name: string }> }) {
  const [tool, setTool] = useState(tools.includes('db.query') ? 'db.query' : (tools[0] ?? ''));
  const [args, setArgs] = useState('{\n  "sql": "DROP TABLE users"\n}');
  const [agent, setAgent] = useState(agents[0]?.id ?? '');
  const [result, setResult] = useState<DryRunResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!tool && tools[0]) setTool(tools[0]);
  }, [tools, tool]);

  const run = async () => {
    setProblem(null);
    let parsed: Record<string, unknown>;
    try {
      const value = JSON.parse(args || '{}') as unknown;
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
      parsed = value as Record<string, unknown>;
    } catch {
      setProblem('Arguments must be a JSON object, like {"sql": "SELECT 1"}.');
      return;
    }
    setBusy(true);
    try {
      setResult(await api.testPolicy(tool, parsed, agent || undefined));
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : 'The dry run failed.');
    } finally {
      setBusy(false);
    }
  };

  const matched = result?.trace.find((t) => t.result === 'matched');

  return (
    <section className="try" aria-labelledby="try-title">
      <div className="try__head">
        <h2 id="try-title">Try a call</h2>
        <p className="dim">See what the policy would decide. Nothing runs, and dry runs don’t count toward rate limits.</p>
      </div>
      <div className="try__examples" aria-label="Examples">
        {EXAMPLES.filter((e) => tools.includes(e.tool)).map((e) => (
          <button
            key={e.label}
            type="button"
            className="chip"
            onClick={() => {
              setTool(e.tool);
              setArgs(JSON.stringify(e.args, null, 2));
              setResult(null);
            }}
          >
            {e.label}
          </button>
        ))}
      </div>
      <form
        className="try__form"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label className="field">
          <span>Tool</span>
          <select className="input" value={tool} onChange={(e) => setTool(e.target.value)}>
            {tools.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Agent</span>
          <select className="input" value={agent} onChange={(e) => setAgent(e.target.value)}>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field field--wide">
          <span>Arguments (JSON)</span>
          <textarea
            className="input input--code"
            rows={4}
            spellCheck={false}
            value={args}
            onChange={(e) => setArgs(e.target.value)}
            aria-invalid={problem ? true : undefined}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void run();
            }}
          />
        </label>
        <div className="try__submit">
          <Button type="submit" variant="primary" busy={busy}>
            Check
          </Button>
          {problem && <p className="field-error">{problem}</p>}
        </div>
      </form>
      {result && (
        <div className="try__result" aria-live="polite">
          <RuleDecision decision={result.decision} />
          <div>
            <p>
              <strong>{result.ruleId ?? 'Policy default'}</strong> · {result.reason}
            </p>
            <p className="dim">
              {result.toolKnown ? `Checked ${result.trace.length} rule${result.trace.length === 1 ? '' : 's'}` : 'No connected server provides this tool'}
              {matched?.detail ? ` · ${matched.detail}` : ''}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
