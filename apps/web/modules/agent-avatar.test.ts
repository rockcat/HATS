import { describe, it, expect } from 'vitest';
import { avatarChange } from './agent-avatar.js';

describe('changing an agent\'s avatar', () => {
  it('sends nothing when the choice is the one it has', () => {
    expect(avatarChange('ava.vrm', 'ava.vrm')).toBeNull();
    expect(avatarChange(undefined, '')).toBeNull();
  });

  it('sends the new file', () => {
    expect(avatarChange('ava.vrm', 'bob.glb')).toEqual({ avatar: 'bob.glb' });
    expect(avatarChange(null, 'bob.glb')).toEqual({ avatar: 'bob.glb' });
  });

  it('sends a blank to go back to the one named like the agent', () => {
    expect(avatarChange('ava.vrm', '')).toEqual({ avatar: '' });
  });
});
