import { describe, it, expect } from 'vitest';
import { checkEscalation, findSimilarRequest, overlap, type RequestLedger } from './similar-request.js';
import type { HumanRequest } from '../orchestrator/types.js';

const ALLOWLIST = 'Please approve support@precisdocs.com on the email allowlist so I can triage the support inbox.';

function request(over: Partial<HumanRequest> = {}): HumanRequest {
  return {
    id: 'req-1', agentName: 'Casey', message: ALLOWLIST, urgency: 'high',
    status: 'pending', createdAt: '2026-12-10T16:20:00.000Z', ...over,
  };
}

function ledger(requests: HumanRequest[]): RequestLedger {
  return {
    list: () => requests,
    addWaiting: async (id, name) => {
      const r = requests.find((x) => x.id === id);
      if (r) r.alsoWaiting = [...(r.alsoWaiting ?? []), name];
      return r;
    },
  };
}

describe('overlap', () => {
  it('sees a shorter rewording of the same question', () => {
    expect(overlap(ALLOWLIST, 'support@precisdocs.com is still not on the allowlist, triage blocked')).toBeGreaterThanOrEqual(0.6);
  });

  it('keeps different questions apart', () => {
    expect(overlap(ALLOWLIST, 'Which logo should go on the March newsletter?')).toBeLessThan(0.6);
  });

  it('does not match on a single shared word', () => {
    expect(overlap('allowlist?', ALLOWLIST)).toBe(0);
  });
});

describe('findSimilarRequest', () => {
  it('ignores answered requests and schedule notices', () => {
    expect(findSimilarRequest([request({ status: 'answered' })], ALLOWLIST)).toBeUndefined();
    expect(findSimilarRequest([request({ kind: 'schedule_problem' })], ALLOWLIST)).toBeUndefined();
  });
});

describe('checkEscalation', () => {
  it('lets a new question through', async () => {
    expect(await checkEscalation(ledger([request()]), 'Casey', 'Can I have a budget for ads?')).toBeNull();
  });

  it('tells an agent repeating itself that it already asked', async () => {
    const reply = await checkEscalation(ledger([request()]), 'Casey', 'Still need support@precisdocs.com approved on the allowlist');
    expect(reply).toMatch(/already asked/);
  });

  it('adds a second agent to the first one\'s request', async () => {
    const reqs = [request()];
    const reply = await checkEscalation(ledger(reqs), 'Yuki', 'support@precisdocs.com needs allowlist approval for the support inbox');
    expect(reply).toMatch(/Casey has already asked/);
    expect(reqs[0].alsoWaiting).toEqual(['Yuki']);
  });
});
