import { describe, it, expect } from 'vitest';
import { voiceChange } from './agent-voice.js';
import { speakerNames } from './voice.js';

describe('changing an agent\'s voice', () => {
  it('sends nothing when the choice is the one it has', () => {
    expect(voiceChange({ voice: 'amy', speakerName: '' }, { voice: 'amy', speakerName: '' })).toBeNull();
    expect(voiceChange({}, { voice: '', speakerName: '' })).toBeNull();
  });

  it('sends a new voice or a new speaker', () => {
    expect(voiceChange({ voice: 'amy' }, { voice: 'libritts', speakerName: 'p12' }))
      .toEqual({ voice: 'libritts', speakerName: 'p12' });
    expect(voiceChange({ voice: 'libritts', speakerName: 'p12' }, { voice: 'libritts', speakerName: 'p3' }))
      .toEqual({ voice: 'libritts', speakerName: 'p3' });
  });

  it('drops the speaker when the voice goes back to the default', () => {
    expect(voiceChange({ voice: 'libritts', speakerName: 'p12' }, { voice: '', speakerName: 'p12' }))
      .toEqual({ voice: '', speakerName: '' });
  });
});

describe('a voice\'s speakers', () => {
  it('lists names in natural order, whatever form they come in', () => {
    expect(speakerNames({ speakers: ['p10', { name: 'p2' }, 'p1'] })).toEqual(['p1', 'p2', 'p10']);
    expect(speakerNames(undefined)).toEqual([]);
  });
});
