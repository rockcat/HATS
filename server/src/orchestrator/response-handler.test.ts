import { describe, it, expect } from 'vitest';
import { makeResponseHandler } from './meeting-runner.js';
import { buildMessage } from './orchestrator-utils.js';
import type { EventStore } from '../store/event-store.js';
import type { TeamMessage } from './types.js';

function setup(resting: Set<string>) {
  const delivered: Array<{ to: string; msg: TeamMessage }> = [];
  const store = { append: async () => undefined } as unknown as EventStore;
  const handle = makeResponseHandler({
    store,
    deliverToAgent: (to, msg) => delivered.push({ to, msg }),
    buildMessage,
    isResting: (name) => resting.has(name),
  });
  return { handle, delivered };
}

describe('makeResponseHandler', () => {
  const fromYuki = buildMessage('Yuki', 'Casey', 'direct', 'Standing by.');

  it('sends a working agent\'s reply back to the agent that wrote', async () => {
    const { handle, delivered } = setup(new Set());
    await handle('Casey', fromYuki, 'Acknowledged.');
    expect(delivered.map((d) => d.to)).toEqual(['Yuki']);
  });

  it('keeps a resting agent\'s sign-off to itself, so the exchange ends', async () => {
    const { handle, delivered } = setup(new Set(['Casey']));
    await handle('Casey', fromYuki, 'I have disengaged.');
    expect(delivered).toEqual([]);
  });
});
