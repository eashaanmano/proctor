import type { JudgeVerdict, ToolCall } from './types.js';

/**
 * An optional second opinion for rules that can't be written as patterns,
 * such as "does this message contain customer data?". The core never depends on one:
 * when no judge is configured, rules fall back to their `on_unavailable` decision.
 */
export interface Judge {
  readonly model: string;
  available(): boolean;
  ask(question: string, call: ToolCall, signal?: AbortSignal): Promise<JudgeVerdict>;
}
