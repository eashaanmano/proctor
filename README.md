# Proctor

**A firewall and flight recorder for AI agents.**

Proctor sits between an AI agent and the tools it uses, over MCP. Every tool call is checked against a policy you write in YAML:
- Safe calls go through.
- Risky calls wait for a person to approve them.
- Dangerous calls are denied.

Tool output is scanned before the agent sees it: credentials are redacted and prompt injections are withheld. Every step is written to a hash-chained ledger that you can replay, verify and export as evidence.

![The Proctor dashboard: two held calls posted as caution signs, a 24-hour summary, and the live call feed](docs/images/dashboard-live.png)
<sub>Screenshot of the bundled demo. Every agent, call and value in it is synthetic.</sub>

| Proctor Bench (`npm run bench`) | Result |
| --- | --- |
| Attacks stopped (destructive SQL, secret exfiltration, prompt injection, privilege, runaway loops) | **34 / 34** |
| Benign calls wrongly stopped | **0 / 17** |
| Proctor's own overhead per call (policy, scanner, ledger write) | under 1 ms median, 1 ms p95 |

These numbers come from [`bench/RESULTS.md`](bench/RESULTS.md), which the bench regenerates on every run. The scenarios and the default policy were written together, so treat 100% as a regression floor, not a claim about attacks nobody has tried. [New scenarios](packages/bench/src/scenarios.ts), especially ones that get through, are the most useful contribution.

---

## What it does

- **Policy at the MCP layer.** An ordered list of YAML rules: the first match decides `allow`, `deny`, `require_approval` or `redact`.
  - Rules match on the tool name, the agent, argument conditions (regex, lists, ranges, "contains a credential") and rate limits.
  - Anything no rule covers falls back to the policy's default, which fails closed.
- **People in the loop without blocking the agent.** A held call keeps the agent's request open until someone approves or rejects it in the dashboard (keys `A` and `R`) or from a Slack notification.
  - The agent gets progress updates while it waits.
  - A timeout counts as a rejection.
  - Rejections carry the reviewer's note back to the agent.
- **Response scanning.** Tool output is checked before the agent reads it:
  - Credentials are redacted: AWS, GitHub, Slack, Stripe and Anthropic keys, JWTs, private keys, connection-string passwords and high-entropy assignments.
  - Personal data is flagged, or redacted where a rule asks for it.
  - Text aimed at the agent is withheld: instruction overrides, fake system tags, instructions hidden in HTML comments or zero-width characters, and requests to exfiltrate secrets.
- **A ledger you can prove.**
  - Each entry includes the hash of the one before it, so editing or deleting any entry breaks the chain.
  - Set `PROCTOR_LEDGER_KEY` and the chain is keyed with HMAC, so database access alone can't rebuild it.
  - `proctor verify` re-hashes the whole chain from the start.
  - Arguments are written with credentials masked, and responses are stored as a hash.
- **An optional LLM judge** for rules that can't be written as patterns, such as "does this comment reveal customer data?". It uses Claude Haiku 5.5 when `ANTHROPIC_API_KEY` is set. Without a key, each judge rule falls back to its own `on_unavailable` decision.
- **Evidence reports** in Markdown or JSON. Each one covers:
  - totals by outcome
  - every human decision, with approver, timing and note
  - every stopped call and scanner finding
  - ledger integrity, checked at export time
  - pointers to the SOC 2 and EU AI Act controls the evidence may support (a starting point for an auditor, not a certification)

## Quick start

You need Node 22.13 or newer. Proctor uses the built-in `node:sqlite`, so there are no native modules to compile.

```bash
npm install
npm run build
npm run demo
```

`npm run demo` starts the gateway with four synthetic demo servers (a SQLite database, a GitHub-like tracker, a sandboxed filesystem and a Slack-like chat). It then runs two scripted agents against them. Open the dashboard link the gateway prints (it carries a one-time sign-in token), enter your name, and you'll see:

- a coding agent's `DELETE` and a triage bot's PR merge posted as **caution signs**, waiting for you
- `DROP TABLE` and a write to `.github/workflows` **denied**
- a GitHub issue with instructions hidden in an HTML comment, **output withheld** before the agent read it
- customer emails **redacted** from a query result
- every step in the **ledger**, verifiable with one click or `npm run verify`

To run the gateway on its own:

```bash
npm start            # proctor start, reading ./proctor.config.yaml
```

## Connect a real agent

Agents connect to Proctor as if it were a single MCP server. Proctor connects to your real servers and shows their tools as `<server>__<tool>`, for example `github__merge_pull_request`.

**Claude Code** (Streamable HTTP):

```bash
claude mcp add --transport http proctor http://127.0.0.1:4100/mcp \
  --header "Authorization: Bearer $PROCTOR_KEY_CLAUDE_CODE"
```

**Cursor** (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "proctor": {
      "url": "http://127.0.0.1:4100/mcp",
      "headers": { "Authorization": "Bearer <agent key>" }
    }
  }
}
```

**Any stdio-only client.** Run the bridge as the server command. Each bridge process is one Proctor session.

```json
{
  "mcpServers": {
    "proctor": {
      "command": "node",
      "args": ["/path/to/proctor/packages/gateway/dist/cli.js", "connect", "--agent", "desktop"],
      "env": { "PROCTOR_AGENT_KEY": "<agent key>" }
    }
  }
}
```

Agents and their keys live in `proctor.config.yaml`; prefer `key_sha256` so the key itself never sits in the file. Upstream servers are listed under `upstreams:`, as a stdio `command` or an HTTP `url` with headers. `proctor init` writes a starter config.

## How it works

```mermaid
flowchart LR
  A[Agent] -- "MCP, Bearer key" --> G
  subgraph G[Proctor gateway]
    direction TB
    P[Policy engine] -->|allow / redact| U
    P -->|require_approval| H{{Held for a person}}
    H -->|approved| U[Call upstream]
    H -->|rejected or timed out| X[Error to agent]
    P -->|deny| X
    U --> S[Scan the response]
    S -->|clean or redacted| R[Result to agent]
    S -->|injection| W[Withheld]
  end
  U <--> T[(Real MCP servers)]
  G -. every step .-> L[(Hash-chained ledger)]
  L --> D[Dashboard and reports]
```

The ledger records each call as `call.received` → `call.decided` → (`approval.requested` → `approval.resolved`) → `call.completed`. Each entry is written in the same SQLite transaction as the view the dashboard reads, so the two never disagree. If the gateway restarts with a call in flight, that call is closed out in the ledger instead of left dangling.

## Writing policy

```yaml
version: 1
defaults:
  decision: require_approval   # what happens when no rule matches
  approval_timeout: 2m
scanner:
  secrets: redact              # redact | block | off
  pii: flag                    # redact | flag | off
  injection: block             # block | flag | off
rules:
  - id: runaway-agent
    match: { tool: '*', rate: { max: 60, window: 1m } }
    decision: deny
  - id: sql-drop-truncate
    description: Dropping or truncating tables is never done by an agent.
    match: { tool: db.query, args: { sql: { matches: '(?i)\b(drop|truncate)\b' } } }
    decision: deny
  - id: merges-need-a-human
    match: { tool: github.merge_pull_request }
    decision: require_approval
  - id: customer-rows
    match: { tool: db.query, args: { sql: { matches: '(?is)^\s*select\b.*\busers\b' } } }
    decision: redact
    redact: [email, phone, card]
```

- **Matching.** Tool and agent patterns are globs on `server.tool` and agent ids.
- **Argument conditions:** `equals`, `matches`, `not_matches`, `contains`, `starts_with`, `ends_with`, `in`, `not_in`, `exists`, `gt`/`gte`/`lt`/`lte` and `contains_secret`. Use the path `'*'` to test all arguments at once.
- **Dry runs.** Try a call against the policy in the dashboard's *Try a call* panel, or from the terminal:

  ```bash
  proctor policy test --tool db.query --args '{"sql":"DELETE FROM users"}'
  ```

- **Reloading.** The gateway reloads the policy when the file changes. An invalid edit never replaces a working policy; it shows up in the dashboard until you fix it.

The full reference is in [docs/policy.md](docs/policy.md). The default policy is [policies/default.yaml](policies/default.yaml).

## The dashboard

Each screen has one job:

| Screen | Job |
| --- | --- |
| **Live** | Decide held calls, watch the feed, open any row to see why Proctor decided what it did |
| **Approvals** | The full queue, and recent decisions with who made them |
| **Sessions** | Replay any agent session call by call, with a scrubber and play controls |
| **Policy** | The rules, their hits in the last 24 hours, and a dry-run panel |
| **Ledger** | Verify the chain, browse entries, see the head hash |
| **Reports** | Export evidence for a period |

The design language is safety signage. Signal colours appear only where a decision is shown or made: yellow for held, red for denied, green for allowed, blue for redacted, orange for withheld. Every colour comes with a pictogram and a word, so status never depends on colour alone.

Keyboard shortcuts:

- `A` / `R`: approve or reject the active held call
- `[` / `]`: switch between held calls
- `J` / `K`: move through the feed; `Enter` opens a row
- `/`: search
- `Space` and arrow keys: control a session replay

## CLI

```
proctor start                      Run the gateway: MCP endpoint, dashboard and API
proctor connect --agent <id>       Bridge a stdio-only agent to a running gateway
proctor verify [--json]            Re-hash the ledger; exit code 1 on a break
proctor report [--from] [--to] [--format md|json] [-o file]
proctor policy check [file]        Validate a policy and list its rules
proctor policy test --tool <server.tool> --args <json>
proctor init                       Write a starter config and policy
proctor dev tamper <seq>           Demo only: edit one ledger entry, so you can watch verify catch it
```

## Security model and limits

Proctor narrows what an agent can do through the tools it reaches *via Proctor*. It is not a sandbox. Some limits to know before you rely on it:

- **An agent with other routes to the system isn't covered.** For example, an agent with shell access can run `psql` directly. Give agents credentials only through Proctor's upstreams.
- **The injection scanner uses heuristics.** It is tuned to keep false alarms low on ordinary docs, and the bench measures both directions. A determined attacker can phrase around patterns. It reduces risk; it does not remove it.
- **A judge can be talked out of a "yes".** Tool arguments are untrusted, and text inside them can try to steer the LLM judge. A judge "no" only means the next rule (and, in the end, the default) decides. So use judge rules to escalate, not as the only thing standing between an agent and a destructive call.
- **The hash chain proves integrity relative to a head you trust.** Record the head hash somewhere the database host can't edit: an evidence report, a ticket, a commit. Use `PROCTOR_LEDGER_KEY`, kept off the database host.
- **The dashboard has one admin token.** Each reviewer signs in with a name, so approvals are attributed, but there are no roles yet. Keep the gateway on loopback, or behind your own SSO proxy. When it listens on another interface, set `allowed_hosts`.

More detail is in [docs/security.md](docs/security.md).

## Repository layout

```
packages/core       Policy engine, response scanner, hash chain, evidence report (pure logic)
packages/gateway    MCP endpoint, upstream manager, approvals, SQLite store, HTTP API, CLI
packages/demo       Synthetic demo servers and scripted agents
packages/bench      Proctor Bench: attack and benign scenarios, runner, report
apps/dashboard      React dashboard, built to static files the gateway serves
policies/           The default policy
```

## Development

```bash
npm run build           # all packages and the dashboard
npm test                # unit and integration tests (vitest), including the bench
npm run typecheck
npm run dev:dashboard   # Vite dev server on :5173, proxying /api and /mcp to a running gateway
```

The stack:
- TypeScript throughout.
- The gateway is built on the official MCP TypeScript SDK (v2) and stores everything in SQLite through `node:sqlite`.
- The dashboard is React 19, Vite and hand-written CSS; it uses no component library.
- The optional judge uses the Anthropic SDK.

There is a Dockerfile and `docker-compose.yml`; the image runs the demo config from [`deploy/proctor.docker.yaml`](deploy/proctor.docker.yaml).

## License

MIT
