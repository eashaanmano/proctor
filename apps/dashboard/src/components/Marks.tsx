import type { CallSummary, Decision, RiskLevel } from '@api-types';
import { DECISION_WORD, markOf, outcomeWord, RISK_LABELS, type Mark } from '../lib/format';
import { Pictogram } from './Pictogram';

/** The decision plate: pictogram plus word, never colour alone. */
export function DecisionMark({ call, size = 'sm' }: { call: Pick<CallSummary, 'status' | 'outcome' | 'decision'>; size?: 'sm' | 'lg' }) {
  const mark = markOf(call);
  const word = outcomeWord(call);
  return (
    <span className={`mark mark--${mark} mark--${size}`}>
      <Pictogram mark={mark} size={size === 'lg' ? 18 : 12} />
      <span>{word}</span>
    </span>
  );
}

const DECISION_MARK: Record<Decision, Mark> = { allow: 'allow', deny: 'deny', require_approval: 'held', redact: 'redact' };

/** What a rule decides, in the same plate language. */
export function RuleDecision({ decision }: { decision: Decision }) {
  const mark = DECISION_MARK[decision];
  return (
    <span className={`mark mark--${mark} mark--sm`}>
      <Pictogram mark={mark} size={12} />
      <span>{DECISION_WORD[decision]}</span>
    </span>
  );
}

/** The one risk ramp used everywhere: four segments, filled in ink, labelled for screen readers. */
export function RiskMeter({ risk, showLabel = false }: { risk: RiskLevel; showLabel?: boolean }) {
  return (
    <span className="risk" title={`Risk: ${RISK_LABELS[risk]}`}>
      <span className="risk__bars" aria-hidden="true">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={`risk__bar${i <= risk ? ' is-on' : ''}${risk === 4 && i <= risk ? ' is-critical' : ''}`} />
        ))}
      </span>
      <span className={showLabel ? 'risk__label' : 'visually-hidden'}>{RISK_LABELS[risk]}</span>
    </span>
  );
}

export function Kbd({ children }: { children: string }) {
  return <kbd className="kbd">{children}</kbd>;
}
