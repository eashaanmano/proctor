import type { Judge } from '../judge.js';
import { containsSecret } from '../scanner/scan.js';
import {
  toolKey,
  type Decision,
  type JudgeVerdict,
  type PolicyVerdict,
  type RiskLevel,
  type RuleTraceStep,
  type ToolCall,
} from '../types.js';
import { compileRegex, formatDuration, getPath, globToRegExp, parseDuration, toText } from '../util.js';
import type { Condition, Policy, PolicyRule } from './schema.js';

const DEFAULT_RISK: Record<Decision, RiskLevel> = { allow: 0, redact: 1, require_approval: 3, deny: 4 };

const DECISION_PHRASE: Record<Decision, string> = {
  allow: 'allow it',
  deny: 'deny it',
  require_approval: 'hold it for a human',
  redact: 'allow it with redaction',
};

type CondTest = (value: unknown) => string | null; // null = passes, string = why it failed

interface CompiledRule {
  rule: PolicyRule;
  tools: RegExp[] | null;
  agents: RegExp[] | null;
  args: Array<{ path: string; test: CondTest }>;
  rateWindowMs: number | null;
  approvalTimeoutMs: number | null;
}

function asList(v: string | string[] | undefined): string[] | null {
  if (v === undefined) return null;
  return Array.isArray(v) ? v : [v];
}

function scalarEquals(actual: unknown, expected: string | number | boolean): boolean {
  if (typeof expected === 'number') return Number(actual) === expected;
  if (typeof expected === 'boolean') return actual === expected || toText(actual) === String(expected);
  return toText(actual) === expected;
}

function compileCondition(cond: Condition): CondTest {
  if (typeof cond !== 'object') {
    return (v) => (v !== undefined && scalarEquals(v, cond) ? null : `is not ${JSON.stringify(cond)}`);
  }
  const matches = cond.matches !== undefined ? compileRegex(cond.matches) : null;
  const notMatches = cond.not_matches !== undefined ? compileRegex(cond.not_matches) : null;
  return (value) => {
    const present = value !== undefined && value !== null;
    if (cond.exists !== undefined && cond.exists !== present) return cond.exists ? 'is missing' : 'is present';
    const text = toText(value);
    if (cond.equals !== undefined && !(present && scalarEquals(value, cond.equals))) return `is not ${JSON.stringify(cond.equals)}`;
    if (cond.not_equals !== undefined && present && scalarEquals(value, cond.not_equals)) return `is ${JSON.stringify(cond.not_equals)}`;
    if (matches && !(present && matches.test(text))) return `does not match ${cond.matches}`;
    if (notMatches && present && notMatches.test(text)) return `matches ${cond.not_matches}`;
    if (cond.contains !== undefined && !(present && text.includes(cond.contains))) return `does not contain "${cond.contains}"`;
    if (cond.starts_with !== undefined && !(present && text.startsWith(cond.starts_with))) return `does not start with "${cond.starts_with}"`;
    if (cond.ends_with !== undefined && !(present && text.endsWith(cond.ends_with))) return `does not end with "${cond.ends_with}"`;
    if (cond.in !== undefined && !(present && cond.in.some((x) => scalarEquals(value, x)))) return 'is not in the allowed list';
    if (cond.not_in !== undefined && present && cond.not_in.some((x) => scalarEquals(value, x))) return 'is in the blocked list';
    const n = Number(value);
    if (cond.gt !== undefined && !(present && n > cond.gt)) return `is not > ${cond.gt}`;
    if (cond.gte !== undefined && !(present && n >= cond.gte)) return `is not >= ${cond.gte}`;
    if (cond.lt !== undefined && !(present && n < cond.lt)) return `is not < ${cond.lt}`;
    if (cond.lte !== undefined && !(present && n <= cond.lte)) return `is not <= ${cond.lte}`;
    if (cond.contains_secret !== undefined && (present && containsSecret(text)) !== cond.contains_secret) {
      return cond.contains_secret ? 'no credential found' : 'credential found';
    }
    return null;
  };
}

function compileRule(rule: PolicyRule): CompiledRule {
  return {
    rule,
    tools: asList(rule.match.tool)?.map(globToRegExp) ?? null,
    agents: asList(rule.match.agent)?.map(globToRegExp) ?? null,
    args: Object.entries(rule.match.args ?? {}).map(([path, cond]) => ({ path, test: compileCondition(cond) })),
    rateWindowMs: rule.match.rate ? parseDuration(rule.match.rate.window) : null,
    approvalTimeoutMs: rule.approval?.timeout !== undefined ? parseDuration(rule.approval.timeout) : null,
  };
}

export interface PolicyEngineOptions {
  judge?: Judge;
  now?: () => number;
}

export interface EvaluateOptions {
  /** Dry runs don't count toward rate limits and never call the judge. */
  dryRun?: boolean;
  signal?: AbortSignal;
}

/**
 * Evaluates tool calls against an ordered rule list. The first rule whose conditions all
 * hold decides; when none does, the policy default applies (deny, unless configured otherwise).
 */
export class PolicyEngine {
  private readonly rules: CompiledRule[];
  private readonly rateHits = new Map<string, number[]>();
  private readonly defaultTimeoutMs: number;

  constructor(
    readonly policy: Policy,
    private readonly options: PolicyEngineOptions = {},
  ) {
    this.rules = policy.rules.map(compileRule);
    this.defaultTimeoutMs = parseDuration(policy.defaults.approval_timeout);
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /** Static part of a match: tool, agent and argument conditions. */
  private staticMatch(c: CompiledRule, call: ToolCall): string | null {
    const key = toolKey(call);
    if (c.tools && !c.tools.some((re) => re.test(key))) return `tool ${key} not in ${asList(c.rule.match.tool)?.join(', ')}`;
    if (c.agents && !c.agents.some((re) => re.test(call.agentId))) return `agent ${call.agentId} not in scope`;
    for (const { path, test } of c.args) {
      const value = path === '*' ? call.args : getPath(call.args, path);
      const failure = test(value);
      if (failure) return `${path === '*' ? 'arguments' : `args.${path}`}: ${failure}`;
    }
    return null;
  }

  private rateExceeded(c: CompiledRule, call: ToolCall, dryRun: boolean): string | null {
    const rate = c.rule.match.rate;
    if (!rate || c.rateWindowMs === null) return null;
    const key = `${c.rule.id}|${call.agentId}`;
    const now = this.now();
    const since = now - c.rateWindowMs;
    const hits = (this.rateHits.get(key) ?? []).filter((t) => t > since);
    if (!dryRun) {
      hits.push(now);
      this.rateHits.set(key, hits);
    }
    const count = dryRun ? hits.length + 1 : hits.length;
    if (count > rate.max) return `${count} calls in ${formatDuration(c.rateWindowMs)} (limit ${rate.max})`;
    return 'under';
  }

  private verdictFor(c: CompiledRule, decision: Decision, trace: RuleTraceStep[], detail?: string, judge?: JudgeVerdict): PolicyVerdict {
    const rule = c.rule;
    const reason =
      rule.reason ??
      rule.description ??
      `Rule ${rule.id} matched, so Proctor will ${DECISION_PHRASE[decision]}${detail ? ` (${detail})` : ''}.`;
    return {
      decision,
      ruleId: rule.id,
      risk: (rule.risk as RiskLevel | undefined) ?? DEFAULT_RISK[decision],
      reason,
      redact: rule.redact ?? [],
      approvalTimeoutMs: c.approvalTimeoutMs ?? this.defaultTimeoutMs,
      trace,
      ...(judge ? { judge } : {}),
    };
  }

  async evaluate(call: ToolCall, options: EvaluateOptions = {}): Promise<PolicyVerdict> {
    const trace: RuleTraceStep[] = [];
    const dryRun = options.dryRun ?? false;

    for (const c of this.rules) {
      if (!c.rule.enabled) {
        trace.push({ ruleId: c.rule.id, result: 'disabled' });
        continue;
      }
      const miss = this.staticMatch(c, call);
      if (miss) {
        trace.push({ ruleId: c.rule.id, result: 'no_match', detail: miss });
        continue;
      }
      const rate = this.rateExceeded(c, call, dryRun);
      if (rate === 'under') {
        trace.push({ ruleId: c.rule.id, result: 'no_match', detail: 'under the rate limit' });
        continue;
      }

      if (c.rule.judge) {
        const judge = this.options.judge;
        if (dryRun || !judge || !judge.available()) {
          const detail = dryRun ? 'judge skipped in dry run' : 'no judge configured';
          trace.push({ ruleId: c.rule.id, result: 'judge_unavailable', detail });
          return this.verdictFor(c, c.rule.judge.on_unavailable, trace, detail);
        }
        let verdict: JudgeVerdict;
        try {
          verdict = await judge.ask(c.rule.judge.question, call, options.signal);
        } catch (err) {
          const detail = `judge failed: ${(err as Error).message}`;
          trace.push({ ruleId: c.rule.id, result: 'judge_unavailable', detail });
          return this.verdictFor(c, c.rule.judge.on_unavailable, trace, detail);
        }
        if (verdict.answer === 'no') {
          trace.push({ ruleId: c.rule.id, result: 'judge_no', detail: verdict.rationale });
          continue;
        }
        trace.push({ ruleId: c.rule.id, result: 'matched', detail: `judge: ${verdict.rationale}` });
        return this.verdictFor(c, c.rule.decision, trace, undefined, verdict);
      }

      trace.push({ ruleId: c.rule.id, result: 'matched', ...(rate ? { detail: rate } : {}) });
      return this.verdictFor(c, c.rule.decision, trace, rate ?? undefined);
    }

    const decision = this.policy.defaults.decision;
    return {
      decision,
      ruleId: null,
      risk: DEFAULT_RISK[decision],
      reason: this.policy.defaults.reason ?? `No rule matched ${toolKey(call)}, so the policy default applies: ${DECISION_PHRASE[decision]}.`,
      redact: [],
      approvalTimeoutMs: this.defaultTimeoutMs,
      trace,
    };
  }
}
