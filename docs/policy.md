# Policy reference

A policy is a YAML file with a version, defaults, scanner settings and an ordered list of rules. Proctor checks the rules top to bottom for every tool call; **the first rule whose conditions all hold decides.** When no rule matches, `defaults.decision` applies.

```yaml
version: 1
name: my-policy
description: optional

defaults:
  decision: require_approval   # allow | deny | require_approval | redact (default: deny)
  reason: No rule covers this tool yet, so a person decides.
  approval_timeout: 2m         # 30s, 2m, 1h, or milliseconds

scanner:
  secrets: redact              # redact | block | off
  pii: flag                    # redact | flag | off
  injection: block             # block | flag | off
  injection_threshold: medium  # low | medium | high

rules: []
```

## Rules

```yaml
- id: sql-writes-need-approval        # lowercase slug, unique
  description: Changing data needs a person's yes.   # shown to reviewers and to the agent
  enabled: true                       # default true
  match:
    tool: db.query                    # glob or list of globs on "server.tool"
    agent: [claude-code, 'ci-*']      # glob or list of globs on agent ids
    args:                             # every condition must hold
      sql: { matches: '(?i)^\s*(insert|update|delete)\b' }
    rate: { max: 30, window: 1m }     # optional: matches once an agent exceeds this
  decision: require_approval
  risk: 3                             # 0-4; defaults by decision (allow 0, redact 1, approval 3, deny 4)
  reason: optional override for the message the agent sees
  approval: { timeout: 3m }           # overrides defaults.approval_timeout for this rule
  redact: [email, phone]              # for decision: redact (secrets, pii, email, phone, card, ssn)
  judge:                              # optional LLM check after the static match
    question: Does this change customer data?
    on_unavailable: require_approval  # used when no judge is configured or it fails
```

### Tool and agent globs

`*` matches any run of characters, dots included; `?` matches exactly one character. Tool patterns match the canonical name `server.tool`, for example `github.merge_pull_request`. Agents see the same tool as `github__merge_pull_request`.

### Argument conditions

Keys are dot paths into the arguments (`repo.owner`, `files.0.path`). The special key `'*'` tests the whole arguments object, serialized as JSON.

A bare value is shorthand for `equals`. An object can combine operators; all of them must hold.

| Operator | Holds when |
| --- | --- |
| `equals`, `not_equals` | The value equals (or doesn't equal) a string, number or boolean |
| `matches`, `not_matches` | A regular expression matches. Prefix `(?i)`, `(?s)` or `(?is)` for flags, or write `/pattern/flags` |
| `contains`, `starts_with`, `ends_with` | Substring tests on the text value |
| `in`, `not_in` | The value is (or isn't) one of a list |
| `exists` | The argument is present (`true`) or absent (`false`) |
| `gt`, `gte`, `lt`, `lte` | Numeric comparisons |
| `contains_secret` | The value contains something that looks like a credential |

Write regexes in single-quoted YAML strings so backslashes stay literal.

### Rate limits

`rate` counts calls per agent that reach the rule within a sliding window. The rule matches from the call that exceeds `max`. Because rules are checked in order, put rate-limit rules first. Dry runs from the dashboard and `proctor policy test` don't count.

### Judge rules

When a rule has a `judge`, Proctor first checks its static conditions, then asks the judge model the question about the call.

- **Yes:** the rule's decision applies.
- **No:** evaluation continues with the next rule.
- **No judge configured, or the call fails:** `on_unavailable` applies.

Treat a judge as a way to escalate, not as the only barrier: tool arguments are untrusted input to the judge.

## Decisions and outcomes

| Decision | What happens |
| --- | --- |
| `allow` | The call runs. The response is scanned. |
| `redact` | The call runs. The response is scanned, and the listed categories are redacted as well. |
| `require_approval` | The call waits for a person. Approved calls run; rejected or timed-out calls return an error to the agent. |
| `deny` | The call never runs. The agent gets an error explaining which rule stopped it. |

Every call ends with one outcome: `allowed`, `redacted`, `approved`, `denied`, `rejected`, `timed_out`, `blocked` (the scanner withheld the output) or `error` (the upstream failed).

Unknown tools are always denied with the rule id `unknown-tool`. If the policy itself fails to evaluate, the call is denied with `policy-error`.
