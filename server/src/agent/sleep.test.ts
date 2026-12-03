import { describe, it, expect } from 'vitest';
import { Agent } from './agent.js';
import { HatType } from '../../../packages/core/src/hats/types.js';
import { MockProvider } from '../providers/mock.js';
import { definitionOf, configFrom } from '../orchestrator/agent-definition.js';

const settle = () => new Promise((r) => setTimeout(r, 50));

function poppy(provider: MockProvider, sleeping?: boolean): Agent {
  return new Agent({
    identity: { name: 'Poppy', visualDescription: 'An assistant.' },
    hatType: [HatType.Blue], provider, model: 'mock-model', sleeping,
  });
}

const hello = { id: 'm', ts: new Date().toISOString(), type: 'direct' as const, from: 'human', to: 'Poppy', content: 'Hi' };

describe('a sleeping agent', () => {
  it('does nothing with what it is sent, even an interruption', async () => {
    const provider = new MockProvider({ content: 'ok' });
    const agent = poppy(provider, true);
    agent.receive(hello);
    agent.interrupt({ ...hello, id: 'i' });
    await settle();
    expect(provider.calls).toHaveLength(0);
    expect(agent.isSleeping()).toBe(true);
    agent.stop();
  });

  it('works through what waited once woken', async () => {
    const provider = new MockProvider({ content: 'ok' });
    const agent = poppy(provider);
    agent.setSleeping(true);
    agent.receive(hello);
    await settle();
    expect(provider.calls).toHaveLength(0);

    agent.setSleeping(false);
    await settle();
    expect(provider.calls).toHaveLength(1);
    expect(agent.isSleeping()).toBe(false);
    agent.stop();
  });

  it('is still asleep when the team is saved and opened again', () => {
    const provider = new MockProvider({ content: 'ok' });
    const asleep = definitionOf(poppy(provider, true), []);
    expect(asleep.sleeping).toBe(true);
    expect(configFrom(asleep, provider, undefined).sleeping).toBe(true);
    // Awake is the usual case, so it is not written at all.
    expect('sleeping' in definitionOf(poppy(provider), [])).toBe(false);
  });
});
