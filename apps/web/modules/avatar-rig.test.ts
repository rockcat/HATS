import { describe, it, expect } from 'vitest';
// @ts-expect-error plain JS module with no types
import { visemeAt, isVrmFile, makeLoader, makeRig, stepRig } from './avatar-rig.js';

describe('visemeAt', () => {
  const cues = [
    { viseme: 'viseme_O', start: 0.0, end: 0.2 },
    { viseme: 'viseme_E', start: 0.3, end: 0.5 },
  ];

  it('follows the cue at that moment', () => {
    expect(visemeAt(0.1, 1, cues)).toBe('viseme_O');
    expect(visemeAt(0.4, 1, cues)).toBe('viseme_E');
  });

  it('keeps the lips moving between cues while the audio plays', () => {
    expect(['viseme_aa', 'viseme_sil']).toContain(visemeAt(0.25, 1, cues));
    expect(visemeAt(0.0, 1, null)).toBe('viseme_aa');
    expect(visemeAt(0.2, 1, null)).toBe('viseme_sil');
  });

  it('closes the mouth once the audio has finished', () => {
    expect(visemeAt(1.5, 1, cues)).toBe('viseme_sil');
    expect(visemeAt(1.5, 1, null)).toBe('viseme_sil');
  });
});

describe('loading', () => {
  class FakeLoader { plugins: unknown[] = []; register(p: unknown) { this.plugins.push(p); } }
  class FakeVrmPlugin { constructor(public parser: unknown) {} }

  it('registers the VRM plugin for a .vrm file, in any case', () => {
    expect(isVrmFile('chris.VRM')).toBe(true);
    const loader = makeLoader('chris.vrm', FakeLoader, FakeVrmPlugin);
    expect(loader.plugins).toHaveLength(1);
  });

  it('leaves a .glb as plain glTF', () => {
    expect(isVrmFile('max.glb')).toBe(false);
    expect(makeLoader('max.glb', FakeLoader, FakeVrmPlugin).plugins).toHaveLength(0);
  });
});

describe('a VRM rig', () => {
  /** Enough of a VRM to see what the rig does to it. */
  function fakeVrm() {
    const values: Record<string, number> = {};
    const updates: number[] = [];
    return {
      values, updates,
      vrm: {
        humanoid: { getNormalizedBoneNode: () => null },
        expressionManager: { setValue: (k: string, v: number) => { values[k] = v; } },
        update: (d: number) => { updates.push(d); },
      },
    };
  }

  it('settles the model once on load, then updates it every frame', () => {
    const f = fakeVrm();
    const rig = makeRig({ scene: { traverse() {} }, userData: { vrm: f.vrm } }, null);
    expect(f.updates).toEqual([0]);
    stepRig(rig, 'viseme_sil', 0.016);
    expect(f.updates).toEqual([0, 0.016]);
  });

  it('opens the mouth towards the viseme', () => {
    const f = fakeVrm();
    const rig = makeRig({ scene: { traverse() {} }, userData: { vrm: f.vrm } }, null);
    for (let i = 0; i < 20; i++) stepRig(rig, 'viseme_aa', 0.016);
    expect(f.values['aa']).toBeGreaterThan(0.9);
    expect(f.values['oh']).toBe(0);
  });
});
