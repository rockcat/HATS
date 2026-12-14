import { describe, it, expect } from 'vitest';
import { promptEdits } from './prompt-edits.js';

describe('promptEdits', () => {
  it('takes only what was sent, so the rest stays as saved', () => {
    expect(promptEdits(new URLSearchParams('instructions=x'))).toEqual({});
    expect(promptEdits(new URLSearchParams('email=&name=Poppy'))).toEqual({ email: '', name: 'Poppy' });
  });

  it('reads the AI switch either way', () => {
    expect(promptEdits(new URLSearchParams('identifyAsAI=false'))).toEqual({ identifyAsAI: false });
    expect(promptEdits(new URLSearchParams('identifyAsAI=true'))).toEqual({ identifyAsAI: true });
  });
});
