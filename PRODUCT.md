# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Delegated, then confirmed by the user: a TypeScript monorepo. The Node gateway is built on the official MCP TypeScript SDK. A React + Vite dashboard is built to static files and served by the gateway. Storage is SQLite. It starts as one process with npm. A Dockerfile and compose file ship too, but they are untested on the author's machine because Docker isn't installed there.

## Users

- **Primary: a developer or small team running AI agents.** They have given Claude Code, Cursor or their own agent access to real tools such as a database, GitHub, Slack and the filesystem. During a working session they keep the dashboard open next to the agent. They watch tool calls as they happen and approve or reject held calls within seconds, so the agent isn't left waiting.
- **Secondary: a security or compliance reviewer.** They come in occasionally, after the fact. They read the audit trail, check that the ledger has not been tampered with, and export an evidence report showing what agents did and who approved what.

## Product Purpose

Proctor sits between an AI agent and its tools, speaking MCP on both sides. It checks every tool call against policy: low-risk calls pass, risky calls wait for a human, and dangerous calls are denied. Tool responses are scanned for secrets and prompt injection before the agent sees them. Every step is written to a hash-chained ledger that can be replayed and verified.

Success for the user means they can give an agent production access without fear. A bad call gets stopped before it does damage. A risky call gets a fast human decision. Afterwards, there is a record anyone can prove has not been edited.

This is also a portfolio project. A reviewer of the GitHub repo should come away convinced of two things equally: deep systems and security engineering, and a polished product. The README leads with benchmark numbers and a demo of the dashboard.

## Positioning

Proctor is open source and bundles four things in one process:
1. Policy enforcement at the MCP layer.
2. Human-in-the-loop approvals that hold the agent's call open until a person decides.
3. A tamper-evident, hash-chained audit ledger with a `verify` command.
4. A published attack benchmark (Proctor Bench) that measures block rate and false-alarm rate.

Commercial MCP gateways exist. This combination, open source and measured, is the claim.

## Operating Context

- The agent connects to Proctor as if it were one MCP server, over stdio or Streamable HTTP. Proctor connects to the real upstream MCP servers.
- Policies are YAML files in the repository, versioned with code.
- Approvals happen in the dashboard, with an optional Slack webhook notification. Unanswered approvals time out and become denials.
- Reviewers export evidence reports as Markdown or JSON.
- `proctor verify` is run from a terminal to check the ledger's integrity.
- Demo and bench scenarios use bundled demo upstream servers, so the project runs without real credentials.

## Capabilities and Constraints

- Decisions: `allow`, `deny`, `require_approval`, `redact`.
- An LLM judge for fuzzy rules is optional. It runs only when an Anthropic API key is configured, and the core never depends on it.
- The ledger is append-only. Each entry stores the previous entry's hash.
- Terminology: *agent*, *session*, *tool call*, *decision*, *policy rule*, *approval*, *ledger entry*, *finding* (from the response scanner).
- Undecided: hosted or multi-tenant deployment, and authentication for the dashboard beyond a single admin token.

## Brand Commitments

- The name is Proctor.
- The tagline from planning, "a firewall and flight recorder for AI agents", is the working description. It is not yet a binding brand line.

## Evidence on Hand

- No real users, customers, testimonials or third-party benchmarks exist.
- Benchmark numbers must come only from running Proctor Bench in this repo.
- Demonstration data such as agents, sessions and calls is synthetic and must be labeled that way wherever a visitor could take it for real usage.

## Product Principles

1. Never leave the agent hanging silently. Every held call shows who must decide, what is being asked and when it times out.
2. Every decision explains itself: which rule matched, why, and what the agent saw.
3. The record is the product. Anything that happened can be replayed and proven.
4. Safe by default. Unknown tools and failed checks fail closed, and the UI says so plainly.
5. Measured, not claimed. Security numbers come from the bench, never from copy.

## Accessibility & Inclusion

WCAG 2.2 AA for the dashboard. The approval flow must be fully keyboard-operable, because approving fast is the core job. Status is never shown by color alone.
