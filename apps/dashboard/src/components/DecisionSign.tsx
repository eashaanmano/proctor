import type { ReactNode } from 'react';
import type { CallSummary } from '@api-types';
import { markOf, outcomeWord, type Mark } from '../lib/format';
import { Pictogram } from './Pictogram';

/**
 * The signal word each decision is posted under, after ANSI Z535: danger for a call that was
 * stopped, warning for output Proctor withheld, notice for a redaction, caution while a person
 * decides. An allowed call is a safe condition, and its outcome word is its signal.
 */
const SIGNAL: Partial<Record<Mark, string>> = {
  deny: 'Danger',
  blocked: 'Warning',
  redact: 'Notice',
  held: 'Caution',
};

interface Props {
  call: Pick<CallSummary, 'status' | 'outcome' | 'decision'>;
  /** Right-hand end of the band: a clock or a time. */
  aside?: ReactNode;
  className?: string;
  children?: ReactNode;
  as?: 'section' | 'article';
  live?: boolean;
}

/** A decided call, posted as a sign: one signal word, one colour, one plain sentence. */
export function DecisionSign({ call, aside, className = '', children, as: Tag = 'section', live = false }: Props) {
  const mark = markOf(call);
  const word = outcomeWord(call);
  const signal = SIGNAL[mark];
  return (
    <Tag className={`sign sign--decision sign--${mark} ${className}`.trim()} aria-label={signal ? `${signal}: ${word}` : word} aria-live={live ? 'polite' : undefined}>
      <header className="sign__band">
        <Pictogram mark={mark} size={20} />
        <span className="sign__word">{signal ?? word}</span>
        {signal && <span className="sign__sub">{word}</span>}
        {aside && <span className="sign__clock num">{aside}</span>}
      </header>
      {children}
    </Tag>
  );
}
