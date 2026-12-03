# Proctor

A firewall and flight recorder for AI agents.

Proctor sits between an AI agent and the MCP tool servers it uses. It decides every tool call against a policy you can read, holds risky calls for a person, scans what comes back for secrets and injected instructions, and records all of it in a tamper-evident ledger.

> **Work in progress.** So far there are five pieces:
> - the policy engine that decides each tool call
> - the scanner that checks tool output before an agent reads it
> - the hash-chained ledger every later piece writes to
> - four demo MCP servers with synthetic data, for Proctor to sit in front of
> - the gateway's call pipeline, which runs each call through all of the above
>
> Agents can't connect to the gateway over the network yet.

## What's here

`packages/core` holds the shared types and utilities, the policy engine, the response scanner, the ledger's hash chain, and the evidence-report renderer.

`packages/demo` holds four demo MCP servers. Every name, email, issue and file in them is invented.

`packages/gateway` holds the gateway: the call pipeline, the upstream connections and the SQLite store behind the ledger.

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

## Develop

Requires Node 22.13 or later.

```sh
npm install
npm run build
npm test
```

## License

MIT
