import { parse as parseYaml, YAMLParseError } from 'yaml';
import type { ScannerConfig } from '../scanner/scan.js';
import { canonicalJson, compileRegex, sha256Hex } from '../util.js';
import { PolicySchema, type Policy } from './schema.js';

export interface PolicyIssue {
  path: string;
  message: string;
}

export type PolicyLoadResult =
  | { ok: true; policy: Policy; hash: string; source: string }
  | { ok: false; issues: PolicyIssue[]; source: string };

function formatPath(path: ReadonlyArray<PropertyKey>): string {
  let out = '';
  for (const part of path) {
    if (typeof part === 'number') out += `[${part}]`;
    else out += out ? `.${String(part)}` : String(part);
  }
  return out || '(root)';
}

/** Checks things the schema can't: unique ids and regexes that compile. */
function semanticIssues(policy: Policy): PolicyIssue[] {
  const issues: PolicyIssue[] = [];
  const seen = new Map<string, number>();
  policy.rules.forEach((rule, i) => {
    const prior = seen.get(rule.id);
    if (prior !== undefined) {
      issues.push({ path: `rules[${i}].id`, message: `Duplicate rule id "${rule.id}" (also rules[${prior}])` });
    }
    seen.set(rule.id, i);
    for (const [argPath, cond] of Object.entries(rule.match.args ?? {})) {
      if (typeof cond !== 'object') continue;
      for (const key of ['matches', 'not_matches'] as const) {
        const src = cond[key];
        if (src === undefined) continue;
        try {
          compileRegex(src);
        } catch (err) {
          issues.push({
            path: `rules[${i}].match.args.${argPath}.${key}`,
            message: `Invalid regular expression: ${(err as Error).message}`,
          });
        }
      }
    }
    if (rule.decision === 'redact' && !rule.redact?.length) {
      issues.push({ path: `rules[${i}].redact`, message: 'A redact rule must list what to redact, e.g. [email, secrets]' });
    }
  });
  return issues;
}

/** Validates an already-parsed policy object. */
export function validatePolicy(input: unknown, source = 'policy'): PolicyLoadResult {
  const parsed = PolicySchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      source,
      issues: parsed.error.issues.map((issue) => ({ path: formatPath(issue.path), message: issue.message })),
    };
  }
  const issues = semanticIssues(parsed.data);
  if (issues.length) return { ok: false, source, issues };
  return { ok: true, policy: parsed.data, hash: sha256Hex(canonicalJson(parsed.data)), source };
}

/** Parses and validates a YAML policy. Errors come back with the path a person would look for. */
export function loadPolicyYaml(yamlText: string, source = 'policy.yaml'): PolicyLoadResult {
  let raw: unknown;
  try {
    raw = parseYaml(yamlText, { prettyErrors: true });
  } catch (err) {
    const message = err instanceof YAMLParseError ? err.message : (err as Error).message;
    return { ok: false, source, issues: [{ path: '(yaml)', message }] };
  }
  if (raw === null || raw === undefined) {
    return { ok: false, source, issues: [{ path: '(root)', message: 'The policy file is empty' }] };
  }
  return validatePolicy(raw, source);
}

export function scannerConfigOf(policy: Policy): ScannerConfig {
  return {
    secrets: policy.scanner.secrets,
    pii: policy.scanner.pii,
    injection: policy.scanner.injection,
    injectionThreshold: policy.scanner.injection_threshold,
  };
}
