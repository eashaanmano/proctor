# Proctor

A firewall and flight recorder for AI agents.

Proctor sits between an AI agent and the MCP tool servers it uses. It decides every tool call against a policy you can read, holds risky calls for a person, scans what comes back for secrets and injected instructions, and records all of it in a tamper-evident ledger.

> **Work in progress.** This first commit lays the foundation: the monorepo and the hash-chained ledger that every later piece writes to.

## What's here

`packages/core` holds the shared types and utilities, the ledger's hash chain, and the evidence-report renderer.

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
