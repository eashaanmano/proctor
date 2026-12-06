import { describe, expect, it } from 'vitest';
import { argsLine, countdown, duration, markOf, outcomeWord } from './format';

describe('dashboard formatting', () => {
  it('reads arguments as words, not JSON', () => {
    expect(argsLine('{"sql":"DROP TABLE users"}')).toBe('DROP TABLE users');
    expect(argsLine('{"number":214}')).toBe('number: 214');
    expect(argsLine('{"channel":"#eng","text":"hi"}')).toBe('channel: #eng  ·  text: hi');
    expect(argsLine('')).toBe('(no arguments)');
    expect(argsLine('{"broken"')).toBe('{"broken"');
  });

  it('maps every call state to one mark', () => {
    expect(markOf({ status: 'held', outcome: null, decision: 'require_approval' })).toBe('held');
    expect(markOf({ status: 'done', outcome: 'approved', decision: 'require_approval' })).toBe('allow');
    expect(markOf({ status: 'done', outcome: 'timed_out', decision: 'require_approval' })).toBe('deny');
    expect(markOf({ status: 'done', outcome: 'blocked', decision: 'allow' })).toBe('blocked');
    expect(markOf({ status: 'running', outcome: null, decision: 'allow' })).toBe('running');
    expect(outcomeWord({ status: 'done', outcome: 'blocked', decision: 'allow' })).toBe('Output withheld');
  });

  it('formats clocks and durations people can read at a glance', () => {
    expect(countdown(42_000)).toBe('0:42');
    expect(countdown(130_400)).toBe('2:11');
    expect(countdown(-5)).toBe('0:00');
    expect(duration(4)).toBe('4 ms');
    expect(duration(8_800)).toBe('8.8 s');
    expect(duration(88_000)).toBe('1m 28s');
    expect(duration(null)).toBe('—');
  });
});
