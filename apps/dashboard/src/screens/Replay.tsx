import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import type { CallSummary } from '@api-types';
import { DecisionSign } from '../components/DecisionSign';
import { DecisionMark, Kbd, RiskMeter } from '../components/Marks';
import { Pictogram } from '../components/Pictogram';
import { Button, Link, Notice, PageHeader, SectionTitle, Skeleton } from '../components/ui';
import { api } from '../lib/api';
import { argsLine, clock, duration, markOf, stamp } from '../lib/format';
import { useAsync, useDocumentTitle, useKeys } from '../lib/hooks';
import { useLive } from '../lib/live';

/** Gaps longer than this are shortened on the replay clock so a session never plays dead air. */
const MAX_GAP_MS = 3000;
const SPEEDS = [1, 4, 16] as const;

interface Placed {
  call: CallSummary;
  at: number; // replay-clock offset in ms
}

function place(calls: CallSummary[]): { placed: Placed[]; total: number } {
  const placed: Placed[] = [];
  let at = 0;
  let prev: number | null = null;
  for (const call of calls) {
    const t = Date.parse(call.receivedAt);
    if (prev !== null) at += Math.min(MAX_GAP_MS, Math.max(0, t - prev));
    placed.push({ call, at });
    prev = t;
  }
  return { placed, total: Math.max(at, 1) };
}

export function ReplayScreen({ id }: { id: string }) {
  const held = useLive((s) => s.held.length);
  const liveTick = useLive((s) => s.calls.filter((c) => c.sessionId === id).map((c) => c.status).join());
  const { data, loading, error } = useAsync((signal) => api.session(id, signal), [id, liveTick]);
  useDocumentTitle('Replay', held);

  const { placed, total } = useMemo(() => place(data?.calls ?? []), [data]);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(4);
  const raf = useRef<number | null>(null);

  // Start at the end: the session as it stands. Pressing play rewinds to the start.
  const initialised = useRef(false);
  useEffect(() => {
    if (!initialised.current && placed.length) {
      initialised.current = true;
      setT(total);
    }
  }, [placed.length, total]);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const step = (now: number) => {
      setT((cur) => {
        const next = cur + (now - last) * speed;
        if (next >= total) {
          setPlaying(false);
          return total;
        }
        return next;
      });
      last = now;
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current);
    };
  }, [playing, speed, total]);

  const index = Math.max(0, placed.findLastIndex((p) => p.at <= t));
  const current = placed[index]?.call ?? null;
  const go = (i: number) => {
    const p = placed[Math.max(0, Math.min(placed.length - 1, i))];
    if (p) {
      setPlaying(false);
      setT(p.at);
    }
  };
  const toggle = () => {
    if (!playing && t >= total) setT(0);
    setPlaying((p) => !p);
  };

  useKeys({
    ' ': (e) => {
      e.preventDefault();
      toggle();
    },
    ArrowRight: () => go(index + 1),
    ArrowLeft: () => go(index - 1),
    Home: () => go(0),
    End: () => go(placed.length - 1),
  });

  if (loading && !data) return <div className="screen"><Skeleton rows={10} /></div>;
  if (error || !data)
    return (
      <div className="screen">
        <Notice tone="danger" action={<Link to="/sessions">All sessions</Link>}>
          {error?.message ?? 'Session not found.'}
        </Notice>
      </div>
    );

  const s = data.session;
  const span = placed.length ? Date.parse(placed.at(-1)!.call.receivedAt) - Date.parse(placed[0]!.call.receivedAt) : 0;

  return (
    <div className="screen">
      <Link to="/sessions" className="back">
        <ArrowLeft size={15} aria-hidden="true" /> Sessions
      </Link>
      <PageHeader
        title={`${s.agentName} session`}
        lede={
          <>
            {stamp(s.startedAt)} · {s.calls} calls over {duration(span)} · {s.stopped} stopped{s.held ? ` · ${s.held} waiting now` : ''}
          </>
        }
      />

      {placed.length === 0 ? (
        <Notice>This session has no calls yet.</Notice>
      ) : (
        <>
          <section className="replay" aria-label="Session timeline">
            <div className="replay__controls">
              <Button variant="primary" onClick={toggle} icon={playing ? <Pause size={15} /> : <Play size={15} />} aria-label={playing ? 'Pause' : 'Play'}>
                {playing ? 'Pause' : t >= total ? 'Replay' : 'Play'}
              </Button>
              <Button variant="quiet" onClick={() => go(index - 1)} icon={<ChevronLeft size={16} />} aria-label="Previous call" />
              <Button variant="quiet" onClick={() => go(index + 1)} icon={<ChevronRight size={16} />} aria-label="Next call" />
              <div className="seg seg--sm" role="radiogroup" aria-label="Speed">
                {SPEEDS.map((x) => (
                  <button key={x} type="button" role="radio" aria-checked={speed === x} className={`seg__opt${speed === x ? ' is-on' : ''}`} onClick={() => setSpeed(x)}>
                    {x}×
                  </button>
                ))}
              </div>
              <span className="replay__pos num">
                Call {index + 1} of {placed.length}
              </span>
              <span className="hint-keys">
                <Kbd>Space</Kbd> play <Kbd>←</Kbd>
                <Kbd>→</Kbd> step
              </span>
            </div>

            <div className="track">
              <div className="track__rail" />
              <div className="track__done" style={{ width: `${(t / total) * 100}%` }} />
              {placed.map((p, i) => {
                const m = markOf(p.call);
                return (
                  <button
                    key={p.call.id}
                    type="button"
                    className={`track__stop mark--${m}${i === index ? ' is-current' : ''}${p.at > t ? ' is-ahead' : ''}`}
                    style={{ left: `${(p.at / total) * 100}%` }}
                    onClick={() => go(i)}
                    aria-label={`${clock(p.call.receivedAt)} ${p.call.toolKey}`}
                    title={`${clock(p.call.receivedAt)} · ${p.call.toolKey}`}
                  >
                    <Pictogram mark={m} size={12} />
                  </button>
                );
              })}
              <div className="track__head" style={{ left: `${(t / total) * 100}%` }} aria-hidden="true" />
            </div>
            <input
              className="track__scrub"
              type="range"
              min={0}
              max={total}
              step={1}
              value={Math.round(t)}
              onChange={(e) => {
                setPlaying(false);
                setT(Number(e.target.value));
              }}
              aria-label="Scrub through the session"
            />
            <p className="track__note">Pauses longer than 3 s are shortened.</p>
          </section>

          <div className="replay-grid">
            <ol className="steps" aria-label="Calls in order">
              {placed.map((p, i) => (
                <li key={p.call.id}>
                  <button type="button" className={`steps__item${i === index ? ' is-current' : ''}${p.at > t ? ' is-ahead' : ''}`} onClick={() => go(i)}>
                    <span className="steps__time num">{clock(p.call.receivedAt)}</span>
                    <code className="steps__tool">{p.call.toolKey}</code>
                    <DecisionMark call={p.call} />
                  </button>
                </li>
              ))}
            </ol>
            {current && <ReplayFrame call={current} />}
          </div>
        </>
      )}
    </div>
  );
}

function ReplayFrame({ call }: { call: CallSummary }) {
  const { data } = useAsync((signal) => api.call(call.id, signal), [call.id]);
  return (
    <DecisionSign call={call} as="article" className="frame" aside={clock(call.receivedAt)} live>
      <div className="frame__body">
        <h3 className="frame__tool">
          <code>{call.toolKey}</code>
        </h3>
        <pre className="frame__args">{argsLine(call.argsPreview)}</pre>
        <p className="frame__reason">{call.outcome === 'blocked' ? 'Output withheld: it contained text aimed at the agent.' : call.reason}</p>
        <div className="frame__meta">
          <span>
            Rule <strong>{call.ruleId ?? 'default'}</strong>
          </span>
          <RiskMeter risk={call.risk} showLabel />
          {call.approval?.by && (
            <span>
              {call.outcome === 'rejected' ? 'Rejected' : 'Approved'} by <strong>{call.approval.by}</strong>
            </span>
          )}
          <span className="num">{duration(call.durationMs)}</span>
        </div>
        {data?.responsePreview && (
          <>
            <SectionTitle>The agent saw</SectionTitle>
            <pre className="frame__response">{data.responsePreview}</pre>
          </>
        )}
        <Link to={`/calls/${call.id}`} className="frame__open">
          Open the full record
        </Link>
      </div>
    </DecisionSign>
  );
}
