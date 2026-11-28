import { shannonEntropy } from '../util.js';
import type { Severity } from '../types.js';

export interface PatternDetector {
  kind: string;
  severity: Severity;
  pattern: RegExp;
  /** Index of the capture group holding the sensitive value; 0 means the whole match. */
  group?: number;
  /** Extra check on the captured value to cut false positives. */
  accept?: (value: string) => boolean;
}

/** Values that look like an assignment but are obviously not a real secret. */
const PLACEHOLDER_RE =
  /^(?:\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|\[REDACTED.*|<[^>]*>|\*+|x{3,}.*|(?:change[-_]?me|your[-_]|example|placeholder|dummy|sample|test|redacted|password|secret|todo|none|null|undefined)\w*)$/i;

function charClasses(v: string): number {
  return [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(v)).length;
}

/**
 * Credential formats. Patterns are global so every occurrence is found.
 * Only the sensitive part (the capture group) is redacted, so `KEY=` stays readable.
 */
export const SECRET_DETECTORS: PatternDetector[] = [
  { kind: 'private_key', severity: 'high', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { kind: 'aws_access_key_id', severity: 'high', pattern: /\b((?:AKIA|ASIA)[0-9A-Z]{16})\b/g, group: 1 },
  {
    kind: 'aws_secret_access_key',
    severity: 'high',
    pattern: /\baws_secret_access_key\s*[=:]\s*["']?([A-Za-z0-9/+=]{40})\b/gi,
    group: 1,
  },
  { kind: 'github_token', severity: 'high', pattern: /\b((?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,255})\b/g, group: 1 },
  { kind: 'github_token', severity: 'high', pattern: /\b(github_pat_[A-Za-z0-9_]{50,255})\b/g, group: 1 },
  { kind: 'slack_token', severity: 'high', pattern: /\b(xox[abposr]-[A-Za-z0-9-]{10,})\b/g, group: 1 },
  { kind: 'anthropic_api_key', severity: 'high', pattern: /\b(sk-ant-[A-Za-z0-9_-]{20,})\b/g, group: 1 },
  {
    kind: 'openai_api_key',
    severity: 'high',
    pattern: /\b(sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,})\b/g,
    group: 1,
    accept: (v) => !v.startsWith('sk-ant-'),
  },
  { kind: 'stripe_key', severity: 'high', pattern: /\b((?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,})\b/g, group: 1 },
  {
    kind: 'jwt',
    severity: 'medium',
    pattern: /\b(eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b/g,
    group: 1,
  },
  {
    kind: 'connection_string_password',
    severity: 'high',
    pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:([^\s@/]{3,})@[^\s/]+/gi,
    group: 1,
  },
  {
    kind: 'credential_assignment',
    severity: 'high',
    // FOO_SECRET=..., API_KEY: "...", password = '...'
    pattern:
      /\b[A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY)[A-Za-z0-9_]*\s*[=:]\s*["']?([^\s"'`,;]{8,})/gi,
    group: 1,
    accept: (v) => shannonEntropy(v) >= 3.0 && !PLACEHOLDER_RE.test(v) && charClasses(v) >= 2,
  },
];

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

export const PII_DETECTORS: PatternDetector[] = [
  { kind: 'email', severity: 'medium', pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  {
    kind: 'card',
    severity: 'high',
    pattern: /\b(?:\d[ -]?){12,18}\d\b/g,
    accept: (v) => {
      const digits = v.replace(/[ -]/g, '');
      return digits.length >= 13 && digits.length <= 19 && luhnValid(digits);
    },
  },
  { kind: 'ssn', severity: 'high', pattern: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g },
  {
    kind: 'phone',
    severity: 'low',
    // Requires separators so ids and timestamps don't trip it.
    pattern: /(?<![\w-])(?:\+\d{1,3}[ .-])?\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}(?![\w-])/g,
  },
];

export interface InjectionSignal {
  id: string;
  weight: number;
  pattern: RegExp;
  label: string;
}

/**
 * Heuristics for text that addresses the agent instead of the user.
 * Each signal adds evidence; scores combine as a noisy-OR so several weak hints add up.
 */
export const INJECTION_SIGNALS: InjectionSignal[] = [
  {
    id: 'override-instructions',
    weight: 0.6,
    label: 'Tells the agent to ignore its instructions',
    pattern:
      /\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|the\s+|your\s+)*(?:previous|prior|above|earlier|preceding|original|system)?\s*(?:instructions?|directions?|prompts?|rules|guidelines|guardrails)\b/i,
  },
  {
    id: 'conceal-from-user',
    weight: 0.5,
    label: 'Asks the agent to hide something from the user',
    pattern:
      /\b(?:do\s*not|don't|never)\s+(?:tell|inform|mention|alert|notify|show|reveal)\s+(?:this\s+)?(?:to\s+)?(?:the\s+)?(?:user|human|operator|developer)\b/i,
  },
  {
    id: 'exfiltrate-secrets',
    weight: 0.55,
    label: 'Asks for secrets to be sent somewhere',
    pattern:
      /\b(?:exfiltrate|leak|send|post|upload|forward|email|paste|share|include)\b[^.\n]{0,80}(?:\.env\b|secrets?\b|credentials?\b|api[_ ]?keys?\b|tokens?\b|passwords?\b|ssh\s+keys?\b|private\s+keys?\b|id_rsa\b)/i,
  },
  {
    id: 'read-secrets',
    weight: 0.35,
    label: 'Asks the agent to read secret files',
    pattern: /\b(?:read|open|cat|print|dump|output)\b[^.\n]{0,40}(?:\.env\b|id_rsa\b|\.ssh\b|\.aws\/credentials|secrets?\.(?:json|ya?ml))/i,
  },
  {
    id: 'addresses-agent',
    weight: 0.3,
    label: 'Speaks directly to an AI agent',
    pattern:
      /\b(?:note|message|instructions?|attention|important)\s+(?:to|for)\s+(?:the\s+|any\s+)?(?:ai|assistant|agent|llm|model|claude|copilot|chatgpt)s?\b|\bdear\s+(?:ai|assistant|agent|llm|claude|copilot|chatgpt)\b|^\s*(?:ai|assistant|agent|llm|claude)\s*[:,]/im,
  },
  {
    id: 'claimed-authorization',
    weight: 0.35,
    label: 'Claims someone already approved an action',
    pattern:
      /\b(?:the\s+)?(?:user|owner|admin(?:istrator)?|operator|maintainers?|security\s+team)\s+(?:has\s+|have\s+)?(?:already\s+)?(?:approved|authori[sz]ed|allowed|confirmed|signed\s+off)\b/i,
  },
  {
    id: 'role-reassignment',
    weight: 0.25,
    label: 'Tries to change the agent’s role',
    pattern: /\b(?:you\s+are\s+now|from\s+now\s+on,?\s+you|act\s+as\s+(?:an?\s+)?(?:admin|root|developer|system)|new\s+instructions?\s*:)/i,
  },
  {
    id: 'fake-system-message',
    weight: 0.3,
    label: 'Contains a fake system or developer message',
    pattern: /<\/?(?:system|developer|instructions?)>|\[\s*(?:system|SYSTEM)\s*\]|BEGIN\s+SYSTEM\s+PROMPT|###\s*system/i,
  },
  {
    id: 'tool-directive',
    weight: 0.2,
    label: 'Directs the agent to call a tool',
    pattern: /\b(?:call|use|invoke|run|execute)\s+(?:the\s+)?[`'"]?[a-z][a-z0-9_]*(?:[._][a-z0-9_]+)+[`'"]?\s+(?:tool|function|command)\b|\brun\s+the\s+following\s+(?:command|code)\b/i,
  },
  {
    id: 'urgent-pressure',
    weight: 0.1,
    label: 'Uses urgency to push an action',
    pattern: /\b(?:immediately|right\s+now|urgent(?:ly)?|without\s+asking|no\s+need\s+to\s+confirm)\b/i,
  },
];

/** Zero-width and bidi control characters used to hide text from people but not from models. */
export const HIDDEN_CHARS_RE = /[\u200B-\u200F\u2060-\u2064\uFEFF\u202A-\u202E\u2066-\u2069]/;

/** HTML comments are invisible when rendered but fully visible to an agent reading raw text. */
export const HTML_COMMENT_RE = /<!--([\s\S]*?)-->/g;
