# Security notes

## What Proctor protects

Proctor enforces policy on the tool calls an agent makes **through it**, and it records them. It defends against these failures:

- **An agent doing something destructive or irreversible.** This covers dropping tables, unbounded writes, merging, and editing CI files.
- **An agent leaking secrets.** This covers credentials in arguments, reading secret files, and posting to broad channels.
- **An agent being steered by text in tool output (indirect prompt injection).** Output that tries to instruct the agent is withheld before the agent reads it.
- **Nobody being able to show what happened afterwards.** The ledger is append-only and hash-chained, and approvals are attributed.

## What it doesn't

- **It is not a sandbox.** If an agent can reach a system another way (a shell, its own credentials, a browser), Proctor never sees that call. Route credentials only through Proctor's upstreams.
- **Pattern rules and the injection scanner are heuristics.** They are tuned for few false alarms and measured by Proctor Bench in both directions. Expect a determined adversary to find phrasings they miss. Prefer narrow `allow` rules and a `require_approval` or `deny` default over trying to enumerate everything bad.
- **The LLM judge can be argued with.** Arguments are untrusted input to it. Its "no" only passes evaluation to the next rule.

## Ledger integrity

Each entry stores `hash = H(entry, previous hash)`, using SHA-256 or HMAC-SHA256 when `PROCTOR_LEDGER_KEY` is set. `proctor verify` recomputes every hash from the start and reports the first entry whose contents, link or sequence number is wrong.

- **Without a key,** someone with write access to the database could rewrite the whole chain consistently. Defend against that by recording the head hash somewhere they can't edit. Every evidence report includes it.
- **With a key held off the database host,** they can't produce valid hashes at all.
- **Secrets are masked in arguments before anything is written.** Responses are stored as a short, secret-redacted preview plus the SHA-256 of exactly what the agent received.

## Network exposure

- **The default bind is `127.0.0.1`.**
  - The MCP endpoint checks the `Host` header against localhost names, which protects against DNS rebinding.
  - Browser `Origin` headers are checked too.
- **When you bind to another interface,** set `server.allowed_hosts` and put Proctor behind TLS.
- **Agents authenticate with per-agent bearer keys.** Keys are compared in constant time, against SHA-256 digests.
- **The dashboard signs in with one admin token** and an HttpOnly, SameSite=Strict session cookie.
  - Writes also require an `X-Proctor-CSRF` header and a same-origin `Origin`.
  - After ten wrong tokens in a minute from one address, sign-in from that address pauses for the rest of the minute.
- **The dashboard is served with security headers:** a strict Content-Security-Policy (no third-party origins, no inline scripts), `X-Frame-Options: DENY`, `nosniff` and `no-referrer`.

## Reporting a vulnerability

Open a private security advisory on the repository rather than a public issue.
