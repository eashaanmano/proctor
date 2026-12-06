import { createRef, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { CallSummary } from '@api-types';
import { useKeys } from '../lib/hooks';
import { useLive } from '../lib/live';
import { ApprovalSign, type ApprovalSignHandle } from './ApprovalSign';
import { Kbd } from './Marks';
import { Pictogram } from './Pictogram';
import { Link } from './ui';

/**
 * The calls waiting for a person, soonest deadline first. A and R decide the active sign;
 * [ and ] move between signs. On the Live screen it shows the first few and links to the rest.
 */
export function ApprovalBoard({ held, limit, full = false }: { held: CallSummary[]; limit?: number; full?: boolean }) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const fresh = useLive((s) => s.fresh);
  const shown = limit ? held.slice(0, limit) : held;
  const refs = useRef(new Map<string, RefObject<ApprovalSignHandle | null>>());
  const refFor = (id: string) => {
    let r = refs.current.get(id);
    if (!r) {
      r = createRef<ApprovalSignHandle>();
      refs.current.set(id, r);
    }
    return r;
  };

  // Keep a valid active sign as calls arrive and leave.
  const active = useMemo(() => shown.find((c) => c.id === activeId) ?? shown[0] ?? null, [shown, activeId]);
  useEffect(() => {
    for (const id of refs.current.keys()) if (!held.some((c) => c.id === id)) refs.current.delete(id);
  }, [held]);

  const move = (delta: number) => {
    if (!shown.length || !active) return;
    const i = shown.findIndex((c) => c.id === active.id);
    const next = shown[(i + delta + shown.length) % shown.length]!;
    setActiveId(next.id);
    refs.current.get(next.id)?.current?.focus();
  };

  useKeys(
    {
      a: (e) => {
        if (!active) return;
        e.preventDefault();
        refs.current.get(active.id)?.current?.approve();
      },
      r: (e) => {
        if (!active) return;
        e.preventDefault();
        refs.current.get(active.id)?.current?.startReject();
      },
      ']': () => move(1),
      '[': () => move(-1),
    },
    shown.length > 0,
  );

  if (!held.length) {
    return (
      <div className="all-clear">
        <span className="mark--allow all-clear__pict">
          <Pictogram mark="allow" size={18} />
        </span>
        <p>
          <strong>Nothing is waiting for you.</strong> Held calls appear here the moment an agent makes one, and in Slack if a webhook is set.
        </p>
      </div>
    );
  }

  return (
    <section className="board" aria-label={`${held.length} call${held.length === 1 ? '' : 's'} waiting for approval`}>
      <div className={`board__signs${full ? ' board__signs--stack' : ''}`}>
        {shown.map((call) => (
          <ApprovalSign key={call.id} ref={refFor(call.id)} call={call} active={active?.id === call.id} onActivate={() => setActiveId(call.id)} full={full} posted={fresh.has(call.id)} />
        ))}
      </div>
      <div className="board__foot">
        <span className="board__keys">
          <Kbd>A</Kbd> approve <Kbd>R</Kbd> reject <Kbd>[</Kbd>
          <Kbd>]</Kbd> switch
        </span>
        {limit && held.length > limit && (
          <Link to="/approvals" className="board__more">
            {held.length - limit} more waiting
          </Link>
        )}
      </div>
    </section>
  );
}
