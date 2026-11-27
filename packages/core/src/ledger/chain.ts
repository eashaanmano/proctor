import { canonicalJson, hmacSha256Hex, sha256Hex } from '../util.js';

export const GENESIS_HASH = '0'.repeat(64);

/** Every kind of entry Proctor writes. */
export const LEDGER_EVENT_TYPES = [
  'gateway.started',
  'policy.loaded',
  'session.started',
  'call.received',
  'call.decided',
  'approval.requested',
  'approval.resolved',
  'call.completed',
  'ledger.verified',
] as const;
export type LedgerEventType = (typeof LEDGER_EVENT_TYPES)[number];

export interface LedgerEntryInput {
  ts: string;
  type: LedgerEventType;
  sessionId: string | null;
  agentId: string | null;
  callId: string | null;
  payload: unknown;
}

export interface LedgerEntry extends LedgerEntryInput {
  seq: number;
  prevHash: string;
  hash: string;
}

/** The exact bytes that get hashed. Changing this breaks every existing chain, so it is versioned. */
export function entryMaterial(entry: Omit<LedgerEntry, 'hash'>): string {
  return canonicalJson({
    v: 1,
    seq: entry.seq,
    ts: entry.ts,
    type: entry.type,
    sessionId: entry.sessionId,
    agentId: entry.agentId,
    callId: entry.callId,
    payload: entry.payload,
    prevHash: entry.prevHash,
  });
}

/**
 * SHA-256 of the entry, or HMAC-SHA256 when a ledger key is configured. With a key,
 * someone who can edit the database still can't recompute a valid chain.
 */
export function computeEntryHash(entry: Omit<LedgerEntry, 'hash'>, key?: string): string {
  const material = entryMaterial(entry);
  return key ? hmacSha256Hex(key, material) : sha256Hex(material);
}

export function sealEntry(input: LedgerEntryInput, seq: number, prevHash: string, key?: string): LedgerEntry {
  const unsealed = { ...input, seq, prevHash };
  return { ...unsealed, hash: computeEntryHash(unsealed, key) };
}

export type ChainBreakReason = 'hash_mismatch' | 'broken_link' | 'sequence_gap';

export interface ChainVerification {
  ok: boolean;
  checked: number;
  headSeq: number;
  headHash: string;
  firstBad?: {
    seq: number;
    reason: ChainBreakReason;
    expected: string;
    actual: string;
  };
}

const REASON_TEXT: Record<ChainBreakReason, string> = {
  hash_mismatch: 'its contents no longer match its hash, so it was edited after it was written',
  broken_link: 'it does not point at the entry before it, so an entry was removed or reordered',
  sequence_gap: 'the sequence skips a number, so an entry was deleted',
};

export function describeChainBreak(v: ChainVerification): string {
  if (v.ok || !v.firstBad) return `Chain intact: ${v.checked} entries, head #${v.headSeq} ${v.headHash.slice(0, 12)}…`;
  return `Chain broken at entry #${v.firstBad.seq}: ${REASON_TEXT[v.firstBad.reason]}.`;
}

/**
 * Walks entries in sequence order and recomputes every hash. Streams, so it works on
 * ledgers far larger than memory. Stops at the first break: everything after it is suspect.
 */
export function verifyChain(entries: Iterable<LedgerEntry>, key?: string): ChainVerification {
  let prevHash = GENESIS_HASH;
  let prevSeq = 0;
  let checked = 0;
  for (const entry of entries) {
    if (entry.seq !== prevSeq + 1) {
      return {
        ok: false,
        checked,
        headSeq: prevSeq,
        headHash: prevHash,
        firstBad: { seq: entry.seq, reason: 'sequence_gap', expected: String(prevSeq + 1), actual: String(entry.seq) },
      };
    }
    if (entry.prevHash !== prevHash) {
      return {
        ok: false,
        checked,
        headSeq: prevSeq,
        headHash: prevHash,
        firstBad: { seq: entry.seq, reason: 'broken_link', expected: prevHash, actual: entry.prevHash },
      };
    }
    const expected = computeEntryHash(entry, key);
    if (expected !== entry.hash) {
      return {
        ok: false,
        checked,
        headSeq: prevSeq,
        headHash: prevHash,
        firstBad: { seq: entry.seq, reason: 'hash_mismatch', expected, actual: entry.hash },
      };
    }
    prevHash = entry.hash;
    prevSeq = entry.seq;
    checked++;
  }
  return { ok: true, checked, headSeq: prevSeq, headHash: prevHash };
}
