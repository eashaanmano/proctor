# Proctor

A firewall and flight recorder for AI agents.

Proctor sits between an AI agent and the MCP tool servers it uses. It decides every tool call against a policy you can read, holds risky calls for a person, scans what comes back for secrets and injected instructions, and records all of it in a tamper-evident ledger.

> **Work in progress.** So far: the hash-chained ledger every later piece writes to, and the scanner that checks tool output before an agent reads it.

## What's here

`packages/core` holds the shared types and utilities, the response scanner, the ledger's hash chain, and the evidence-report renderer.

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

## Develop

Requires Node 22.13 or later.

```sh
npm install
npm run build
npm test
```

## License

MIT
