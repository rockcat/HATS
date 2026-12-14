import { describe, it, expect } from 'vitest';
import { Agent } from './agent.js';
import { HatType } from '../../../packages/core/src/hats/types.js';
import { MockProvider } from '../providers/mock.js';
import type { AgentConfig } from './types.js';
import type { TeamMessage } from '../orchestrator/types.js';

function makeAgent(provider: MockProvider, overrides: Partial<AgentConfig> = {}): Agent {
  return new Agent({
    identity: { name: 'Poppy', visualDescription: 'An assistant.' },
    hatType: [HatType.Blue], provider, model: 'mock-model', ...overrides,
  });
}

async function promptSent(agent: Agent, provider: MockProvider, extras: Partial<TeamMessage> = {}): Promise<string> {
  agent.receive({ id: 'm', ts: new Date().toISOString(), type: 'direct', from: 'human', to: 'Poppy', content: 'Hi', ...extras });
  await new Promise((r) => setTimeout(r, 50));
  return provider.calls.at(-1)?.systemPrompt ?? '';
}

describe('the email address and saying it is an AI', () => {
  it('take effect on the next message', async () => {
    const provider = new MockProvider({ content: 'ok' });
    const agent = makeAgent(provider);
    agent.setEmail('poppy@example.com');
    const on = await promptSent(agent, provider);
    expect(on).toContain('poppy@example.com');
    expect(on).toContain('always identify yourself as an AI agent');
    agent.setIdentifyAsAI(false);
    expect(await promptSent(agent, provider)).toContain('do not volunteer that you are an AI');
  });
});

describe('which prompt an agent is given', () => {
  it('is the full one by default', async () => {
    const provider = new MockProvider({ content: 'ok' });
    const agent = makeAgent(provider);
    expect(await promptSent(agent, provider)).toBe(agent.previewPrompt().text);
  });

  it('is the condensed one when set, and its extra instructions are in it', async () => {
    const provider = new MockProvider({ content: 'ok' });
    const agent = makeAgent(provider);
    agent.setPromptSettings('Reply in French.', 'condensed');
    const sent = await promptSent(agent, provider);
    expect(sent).toBe(agent.previewPrompt().condensed);
    expect(sent).toContain('Reply in French.');
  });

  it('is the one a scheduled run asks for, for that run only', async () => {
    const provider = new MockProvider({ content: 'ok' });
    const agent = makeAgent(provider);
    expect(await promptSent(agent, provider, { isScheduled: true, promptMode: 'condensed' })).toBe(agent.previewPrompt().condensed);
    expect(await promptSent(agent, provider)).toBe(agent.previewPrompt().text);
    agent.setPromptSettings(undefined, 'condensed');
    expect(await promptSent(agent, provider, { isScheduled: true, promptMode: 'full' })).toBe(agent.previewPrompt().text);
  });

  it('previews an unsaved email and AI switch, exactly as they would be once applied', () => {
    const agent = makeAgent(new MockProvider({ content: 'ok' }));
    const before = agent.previewPrompt();
    const draft = agent.previewPrompt({ email: 'poppy@example.com', identifyAsAI: false });
    expect(agent.previewPrompt()).toEqual(before);
    agent.setEmail('poppy@example.com');
    agent.setIdentifyAsAI(false);
    expect(draft).toEqual(agent.previewPrompt());
    expect(draft.text).toContain('poppy@example.com');
    // Cleared in the form, it is gone from the preview too.
    expect(agent.previewPrompt({ email: '' }).text).not.toContain('poppy@example.com');
  });

  it('previews unsaved instructions without changing what the agent is given', () => {
    const agent = makeAgent(new MockProvider({ content: 'ok' }), { instructions: 'Saved.' });
    expect(agent.previewPrompt({ instructions: 'Draft.' }).text).toContain('Draft.');
    expect(agent.previewPrompt().text).toContain('Saved.');
  });
});
