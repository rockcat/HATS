import { describe, it, expect } from 'vitest';
import { tipPosition } from './tip-position.js';

describe('tipPosition', () => {
  it('sits to the right of the pointer when it fits', () => {
    expect(tipPosition(100, 200, 150, 80, 1000, 800)).toEqual({ left: 114, top: 140 });
  });

  it('flips to the left of the pointer near the right edge', () => {
    expect(tipPosition(900, 200, 300, 80, 1000, 800).left).toBe(900 - 14 - 300);
  });

  it('never runs off either side, even when wider than the space left', () => {
    const { left } = tipPosition(100, 200, 400, 80, 450, 800);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left + 400).toBeLessThanOrEqual(450 - 8);
  });

  it('stays inside the top and bottom of the window', () => {
    expect(tipPosition(100, 10, 150, 80, 1000, 800).top).toBe(8);
    expect(tipPosition(100, 790, 150, 80, 1000, 800).top).toBe(800 - 8 - 80);
  });
});
