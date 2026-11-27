import { describe, expect, it } from 'vitest';
import {
  canonicalJson,
  describeChainBreak,
  GENESIS_HASH,
  renderEvidenceMarkdown,
  sealEntry,
  verifyChain,
  type EvidenceData,
  type LedgerEntry,
} from '@proctor/core';

function build(count: number, key?: string): LedgerEntry[] {
  const out: LedgerEntry[] = [];
  let prev = GENESIS_HASH;
  for (let i = 1; i <= count; i++) {
    const e = sealEntry(
      { ts: `2026-11-27T10:00:${String(i).padStart(2, '0')}Z`, type: 'call.received', sessionId: 's', agentId: 'a', callId: `c${i}`, payload: { i } },
      i,
      prev,
      key,
    );
    out.push(e);
    prev = e.hash;
  }
  return out;
}

describe('canonical JSON', () => {
  it('ignores key order and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: undefined, c: [2, 'x'] } })).toBe('{"a":{"c":[2,"x"]},"b":1}');
  });
});

describe('hash chain', () => {
  it('verifies an untouched chain', () => {
    const chain = build(50);
    const v = verifyChain(chain);
    expect(v).toMatchObject({ ok: true, checked: 50, headSeq: 50, headHash: chain[49]?.hash });
  });

  it('detects an edited payload', () => {
    const chain = build(10);
    chain[4] = { ...chain[4]!, payload: { i: 999 } };
    const v = verifyChain(chain);
    expect(v.ok).toBe(false);
    expect(v.firstBad).toMatchObject({ seq: 5, reason: 'hash_mismatch' });
    expect(describeChainBreak(v)).toMatch(/entry #5/);
  });

  it('detects a deleted entry', () => {
    const chain = build(10);
    chain.splice(3, 1);
    expect(verifyChain(chain).firstBad).toMatchObject({ seq: 5, reason: 'sequence_gap' });
  });

  it('detects a re-hashed entry whose link no longer fits', () => {
    const chain = build(10);
    const forged = sealEntry({ ...chain[6]!, payload: { forged: true } }, 7, chain[5]!.hash);
    chain[6] = forged;
    expect(verifyChain(chain).firstBad).toMatchObject({ seq: 8, reason: 'broken_link' });
  });

  it('cannot be recomputed without the HMAC key', () => {
    const chain = build(5, 'ledger-key');
    expect(verifyChain(chain, 'ledger-key').ok).toBe(true);
    expect(verifyChain(chain).ok).toBe(false);
    expect(verifyChain(chain, 'wrong').ok).toBe(false);
  });
});

describe('evidence report', () => {
  it('renders totals, approvals and integrity status', () => {
    const data: EvidenceData = {
      generatedAt: '2026-11-27T12:00:00Z',
      period: { from: '2026-11-26', to: '2026-11-27' },
      policy: { name: 'default', hash: 'a'.repeat(64), rules: 12, defaultDecision: 'require_approval' },
      ledger: { ...verifyChain(build(3)), hmac: false },
      totals: { calls: 10, allowed: 5, redacted: 1, approved: 1, denied: 1, rejected: 1, timed_out: 0, blocked: 1, error: 0 },
      agents: [{ agentId: 'claude-code', name: 'Claude Code', calls: 10, stopped: 3, held: 2 }],
      approvals: [
        {
          callId: 'c1',
          requestedAt: '2026-11-27T10:00:00Z',
          agentId: 'claude-code',
          tool: 'db.query',
          summary: 'DELETE FROM users | WHERE id = 3',
          ruleId: 'sql-destructive-needs-approval',
          verdict: 'rejected',
          by: 'admin',
          note: 'scope it first',
          waitedMs: 12_000,
        },
      ],
      stops: [],
      findings: [],
      sessions: 2,
    };
    const md = renderEvidenceMarkdown(data);
    expect(md).toContain('**Verified.**');
    expect(md).toContain('| Tool calls | 10 | 100% |');
    expect(md).toContain('DELETE FROM users \\| WHERE id = 3');
    expect(md).toContain('_None in this period._');
  });
});
