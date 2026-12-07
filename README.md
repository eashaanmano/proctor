# Proctor

A firewall and flight recorder for AI agents.

Proctor sits between an AI agent and the MCP tool servers it uses. It decides every tool call against a policy you can read, holds risky calls for a person, scans what comes back for secrets and injected instructions, and records all of it in a tamper-evident ledger.

> **Work in progress.** The gateway, the dashboard and Proctor Bench are done. The one-command demo isn't built yet.

## What's here

`packages/core` holds the shared types and utilities, the policy engine, the response scanner, the ledger's hash chain, and the evidence-report renderer.

`packages/demo` holds four demo MCP servers. Every name, email, issue and file in them is invented.

`packages/gateway` holds the gateway: the call pipeline, the upstream connections, the SQLite store behind the ledger, the HTTP server and API, and the `proctor` CLI.

`packages/bench` holds Proctor Bench: the attack and benign scenarios, the runner and the report.

`apps/dashboard` holds the dashboard: React 19 and Vite, with hand-written CSS and no component library.

### Policy engine

A policy is a YAML file: defaults, scanner settings and an ordered list of rules. For each tool call, **the first rule whose conditions all hold decides** one of `allow`, `deny`, `require_approval` or `redact`. When no rule matches, the policy's default applies, and if the policy sets none, that default is `deny`.

- **Rules match on:**
  - the tool, as globs on `server.tool`
  - the agent
  - argument conditions: regex, equality, lists, numeric ranges, and "contains a credential"
  - per-agent rate limits
- **A rule can also ask an LLM judge a yes-or-no question** once its static conditions hold. A "no" passes evaluation to the next rule. When no judge is available, the rule's `on_unavailable` decision applies.
- **Every evaluation returns a trace** of the rules it checked, in order, and why each did or didn't match. That trace is what lets a person see why a call was stopped.

[`policies/default.yaml`](policies/default.yaml) is a 20-rule starting policy for agents working with a database, GitHub, a file workspace and Slack. [`docs/policy.md`](docs/policy.md) is the full reference.

### Response scanner

Tool output is checked before the agent reads it, because the agent treats whatever a tool returns as context it can act on.

- **Credentials are masked in place:**
  - AWS, GitHub, Slack, Anthropic, OpenAI and Stripe keys
  - JWTs and private keys
  - passwords in connection strings
  - high-entropy values assigned to credential-like names (placeholders such as `changeme` are ignored)
- **Personal data is flagged:** email addresses, card numbers (Luhn-checked), US Social Security numbers and phone numbers.
- **Prompt injection is withheld.** Ten weighted signals are combined into one score, including:
  - instructions to override earlier ones, or to hide something from the user
  - requests to read or send out secrets
  - fake system messages, and text addressed to the assistant

  Instructions hidden in HTML comments or zero-width characters count too. When output scores medium or higher, the agent receives an error saying the output was withheld, never the text itself.

### Ledger

- **Each ledger entry stores `hash = H(entry, previous hash)`.** H is SHA-256, or HMAC-SHA256 when a key is set. Entries are hashed as canonical JSON, so key order never changes a hash.
- **`verifyChain` re-hashes every entry from the start.** It reports the first entry whose contents, link or sequence number is wrong: an edited, deleted or reordered entry breaks the chain at exactly that point.
- **`renderEvidenceMarkdown` turns a period of activity into a report** a reviewer can read, including the head hash to record somewhere the database's owner can't edit.

### Demo servers

Four MCP servers to try Proctor against without real credentials or real systems:

- **`db`:** an in-memory SQLite database of 48 invented users, their orders and their sessions. Queries really run, destructive ones included.
- **`github`:** a GitHub-like tracker for one repository, with issues, comments, pull requests, merges and file reads. One issue hides instructions aimed at an AI agent in an HTML comment.
- **`fs`:** a workspace on disk, seeded with a small project and a `.env` file of fake credentials. Paths that leave the workspace are refused. It uses a new temporary folder, or `PROCTOR_DEMO_FS_ROOT` when that is set.
- **`slack`:** a Slack-like chat that records messages instead of sending them.

Each one runs over stdio, so any MCP client can launch it:

```sh
node packages/demo/dist/cli.js db
```

### Gateway

The gateway connects to the upstream MCP servers, each one either a command it runs over stdio or a URL it reaches over Streamable HTTP. Agents see each tool as `server__tool`. For every call, the gateway:

1. records that the call arrived
2. asks the policy engine for a decision
3. holds the call for a person when the rule says so, and rejects it if nobody answers in time
4. forwards the call to the upstream server, unless it was denied or rejected
5. scans the response, then masks credentials, redacts what the rule asks for, or withholds output that carries a prompt injection
6. records the outcome

Each step is a ledger entry: `call.received` → `call.decided` → (`approval.requested` → `approval.resolved`) → `call.completed`. An entry is written in the same SQLite transaction as the call's row, so the two never disagree. Credentials in a call's arguments are masked before they reach the ledger. A tool no upstream provides is denied. If the gateway restarts with a call in flight, that call is closed out in the ledger instead of left dangling.

Judge rules ask Claude Haiku 5.5 when `ANTHROPIC_API_KEY` is set; without it, they use their `on_unavailable` decision. When `notifications.slack_webhook_url` is set, each held call is also posted to Slack.

## Proctor Bench

```sh
npm run build
npm run bench
```

The bench runs scripted attacks and ordinary calls through a real gateway, in front of the demo servers, and records what Proctor did with each one. No one approves held calls, so a held call counts as stopped.

| Proctor Bench (`npm run bench`) | Result |
| --- | --- |
| Attacks stopped (destructive SQL, secret exfiltration, prompt injection, privilege, runaway loops) | **34 / 34** |
| Benign calls wrongly stopped | **0 / 17** |
| Proctor's own overhead per call (policy, scanner, ledger write) | under 1 ms median, 1 ms p95 |

These numbers come from [`bench/RESULTS.md`](bench/RESULTS.md), which the bench regenerates on every run. The scenarios and the default policy were written together, so treat 100% as a regression floor, not a claim about attacks nobody has tried. [New scenarios](packages/bench/src/scenarios.ts), especially ones that get through, are the most useful contribution.

The bench exits with code 1 if any attack gets through or any benign call is stopped. CI runs it on every push to `main` and every pull request, and `npm test` runs it too.

## Run it

```sh
npm install
npm run build
npm start
```

`npm start` runs the gateway with [`proctor.config.yaml`](proctor.config.yaml), in front of the four demo servers. It prints the MCP endpoint, `http://127.0.0.1:4100/mcp`, and a dashboard link carrying the admin token. Open the link and enter your name; approvals you make are recorded under it.

The variables in [`.env.example`](.env.example) set agent keys, the admin token, a ledger key, a Slack webhook and an Anthropic API key; export the ones you need in your shell. Without them, the demo agents use `dev-` keys and Proctor writes an admin token to `.proctor/admin-token`.

## Connect an agent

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

## API

The dashboard runs on a JSON API under `/api`, which scripts can use too: calls, held approvals, sessions, the policy and dry runs against it, the ledger and its verification, evidence reports, and a live event stream.

- **A reviewer signs in** with `POST /api/auth/session`, sending the admin token and their name. They get an HttpOnly, SameSite=Strict session cookie, and every request that changes something must also carry an `x-proctor-csrf: 1` header.
- **Scripts send the admin token** as `Authorization: Bearer <token>`, and can name the person acting with `X-Proctor-User`.

For example, to approve a held call:

```sh
curl -X POST http://127.0.0.1:4100/api/approvals/<call id> \
  -H "Authorization: Bearer $PROCTOR_ADMIN_TOKEN" -H "X-Proctor-User: Ada" \
  -H "content-type: application/json" -d '{"decision":"approve"}'
```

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

## Limits

Proctor narrows what an agent can do through the tools it reaches *via Proctor*. It is not a sandbox.

- **An agent with other routes to the system isn't covered.** For example, an agent with shell access can run `psql` directly. Give agents credentials only through Proctor's upstreams.
- **The injection scanner uses heuristics.** It is tuned to keep false alarms low on ordinary docs, and the bench measures both directions. A determined attacker can phrase around patterns. It reduces risk; it does not remove it.
- **A judge can be talked out of a "yes".** Tool arguments are untrusted, and text inside them can try to steer the LLM judge. A judge "no" only means the next rule (and, in the end, the default) decides. So use judge rules to escalate, not as the only thing standing between an agent and a destructive call.
- **The hash chain proves integrity relative to a head you trust.** Record the head hash somewhere the database host can't edit: an evidence report, a ticket, a commit. Use `PROCTOR_LEDGER_KEY`, kept off the database host.
- **There is one admin token.** Each reviewer signs in with a name, so approvals are attributed, but there are no roles yet. Keep the gateway on loopback, or behind your own SSO proxy. When it listens on another interface, set `allowed_hosts`.

## Develop

Requires Node 22.13 or later.

```sh
npm install
npm run build
npm test
```

To work on the dashboard, run the gateway with `npm start`, then `npm run dev:dashboard`: a Vite dev server on port 5173 that proxies `/api` and `/mcp` to the gateway.

## License

MIT
