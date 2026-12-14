import { describe, it, expect } from 'vitest';
import { generateSystemPrompt } from './generator.js';
import type { PromptContext } from './types.js';

const IDENTIFY = 'always identify yourself as an AI agent';
const WITHHOLD = 'do not volunteer that you are an AI';

const prompts = (extra: Partial<PromptContext>): string[] => {
  const { text, condensed } = generateSystemPrompt({
    name: 'Poppy', visualDescription: 'An assistant.', hatLabel: 'Blue Hat',
    thinkingStyle: 'Organised.', communicationTone: 'Clear.', directives: ['Plan.'],
    avoidances: ['Rambling.'], teamRole: 'Lead.', email: 'poppy@example.com', ...extra,
  });
  return [text, condensed];
};

describe('saying it is an AI, in the full and condensed prompts', () => {
  it('is the rule when switched on, and when nobody chose', () => {
    for (const identifyAsAI of [true, undefined]) {
      for (const prompt of prompts({ identifyAsAI })) {
        expect(prompt).toContain(IDENTIFY);
        expect(prompt).not.toContain(WITHHOLD);
      }
    }
  });

  it('is not volunteered when switched off, but never denied', () => {
    for (const prompt of prompts({ identifyAsAI: false })) {
      expect(prompt).toContain(WITHHOLD);
      expect(prompt).toContain('never deny it');
      expect(prompt).not.toContain(IDENTIFY);
    }
  });

  it('does not depend on having an email address', () => {
    for (const prompt of prompts({ email: undefined })) expect(prompt).toContain(IDENTIFY);
    for (const prompt of prompts({ email: undefined, identifyAsAI: false })) expect(prompt).toContain(WITHHOLD);
  });

  it('is only about people outside the team', () => {
    for (const identifyAsAI of [true, false]) {
      for (const prompt of prompts({ identifyAsAI })) expect(prompt).toContain('With people outside your team');
    }
  });

  it('never puts the setting itself in the prompt', () => {
    for (const identifyAsAI of [true, false]) {
      expect(prompts({ identifyAsAI })[0]).not.toMatch(/^(true|false)$/m);
    }
  });
});
