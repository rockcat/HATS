import type { HumanRequest } from '../orchestrator/types.js';

/**
 * Words too common to say what a request is about. Addresses, names and
 * nouns are what make two requests the same.
 */
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'has', 'have',
  'had', 'was', 'were', 'this', 'that', 'with', 'from', 'they', 'them', 'their',
  'will', 'would', 'could', 'should', 'please', 'need', 'needs', 'until', 'into',
  'onto', 'our', 'out', 'its', 'any', 'still', 'yet', 'been', 'being', 'does',
  'did', 'there', 'here', 'what', 'when', 'which', 'who', 'how', 'why', 'than',
  'then', 'also', 'just', 'only', 'about', 'some', 'more', 'other', 'your',
  'human', 'approve', 'approved', 'approval', 'blocked', 'waiting', 'escalate',
]);

/** The words that say what a request is about, lower-cased. */
export function keyTerms(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z0-9@._-]+/g) ?? [];
  return new Set(
    words
      .map((w) => w.replace(/^[._-]+|[._-]+$/g, ''))
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w)),
  );
}

/**
 * How much of the shorter request the longer one covers, 0 to 1.
 *
 * Measured against the shorter so that a terse repeat ("support@ still not
 * on the allowlist") matches the fuller first asking.
 */
export function overlap(a: string, b: string): number {
  const ta = keyTerms(a);
  const tb = keyTerms(b);
  const smaller = Math.min(ta.size, tb.size);
  if (smaller === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  // One word in common is chance, however short the request.
  return shared < 2 ? 0 : shared / smaller;
}

const SIMILAR = 0.6;

/**
 * The pending request that asks much the same thing, if any.
 *
 * Only questions an agent asked count: a schedule problem is the runner's
 * notice, and nobody waits on it.
 */
export function findSimilarRequest(
  requests: readonly HumanRequest[],
  message: string,
): HumanRequest | undefined {
  let best: HumanRequest | undefined;
  let bestScore = SIMILAR;
  for (const r of requests) {
    if (r.status !== 'pending' || r.kind === 'schedule_problem') continue;
    const score = overlap(r.message, message);
    if (score >= bestScore) { best = r; bestScore = score; }
  }
  return best;
}

/** Everyone who should hear the answer to a request. */
export function requestWaiters(request: HumanRequest): string[] {
  return [request.agentName, ...(request.alsoWaiting ?? [])];
}

/** What the store must do for {@link checkEscalation}. */
export interface RequestLedger {
  list(): HumanRequest[];
  addWaiting(id: string, agentName: string): Promise<HumanRequest | undefined>;
}

/**
 * Before an escalation becomes a new request: if one much the same is
 * already pending, join it instead, and say so to the agent.
 *
 * Returns the reply for the agent, or null when the escalation is new.
 */
export async function checkEscalation(
  ledger: RequestLedger,
  agentName: string,
  message: string,
): Promise<string | null> {
  const existing = findSimilarRequest(ledger.list(), message);
  if (!existing) return null;
  const asked = `"${existing.message}" (raised ${existing.createdAt})`;
  if (requestWaiters(existing).includes(agentName)) {
    return `You have already asked the human this, and it is still waiting for an answer: ${asked}. `
      + 'It has not been raised again. Do not escalate it again; you will be told when the human answers.';
  }
  await ledger.addWaiting(existing.id, agentName);
  return `${existing.agentName} has already asked the human much the same thing: ${asked}. `
    + 'You have been added to that request rather than raising a new one, and will get the answer too.';
}
