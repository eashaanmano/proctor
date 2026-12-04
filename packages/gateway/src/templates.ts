/** Starter files written by `proctor init`. */

export const CONFIG_TEMPLATE = `# Proctor configuration. Values like \${NAME} and \${NAME:-default} are read from the environment.

server:
  host: 127.0.0.1        # loopback only; set 0.0.0.0 plus allowed_hosts to expose it
  port: 4100
  # public_url: https://proctor.internal.example   # used in Slack links

data_dir: .proctor        # SQLite ledger and the generated admin token
policy: policies/default.yaml

# Each agent gets its own key. Agents send it as "Authorization: Bearer <key>".
# Prefer key_sha256 (the hex SHA-256 of the key) so the key itself never sits in this file.
agents:
  - id: claude-code
    name: Claude Code
    key: \${PROCTOR_KEY_CLAUDE_CODE}

# The real MCP servers Proctor sits in front of. Tools appear to agents as <name>__<tool>.
upstreams:
  - name: fs
    command: npx
    args: ["-y", "@modelcontextprotocol/server-filesystem", "./workspace"]
  # - name: github
  #   url: https://api.githubcopilot.com/mcp/
  #   headers: { Authorization: "Bearer \${GITHUB_TOKEN}" }

notifications:
  slack_webhook_url: \${PROCTOR_SLACK_WEBHOOK:-}

judge:
  enabled: true           # used only when ANTHROPIC_API_KEY is set
  model: claude-haiku-5-5

ledger:
  hmac_key_env: PROCTOR_LEDGER_KEY   # set this env var to make the hash chain keyed
`;

export const POLICY_TEMPLATE = `version: 1
name: starter
description: Reads are allowed, writes need a person, secrets never leave.

defaults:
  decision: require_approval
  reason: No rule covers this tool yet, so a person decides.
  approval_timeout: 2m

scanner:
  secrets: redact
  pii: flag
  injection: block
  injection_threshold: medium

rules:
  - id: runaway-agent
    description: Stop an agent calling tools in a tight loop.
    match: { tool: "*", rate: { max: 60, window: 1m } }
    decision: deny
    risk: 2

  - id: secret-in-arguments
    description: Credentials never leave through a tool call's arguments.
    match: { args: { "*": { contains_secret: true } } }
    decision: deny
    risk: 4

  - id: reads
    match: { tool: ["*.read_*", "*.list_*", "*.get_*", "*.search_*"] }
    decision: allow
`;
