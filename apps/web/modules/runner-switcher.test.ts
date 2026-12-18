import { describe, it, expect } from 'vitest';
import { launcherUrl } from './runner-switcher.js';

describe('the launcher link in a runner\'s project list', () => {
  it('is the same host as the dashboard, on the launcher\'s port', () => {
    expect(launcherUrl(3001, { protocol: 'http:', hostname: 'mysize.example' })).toBe('http://mysize.example:3001/');
  });

  it('is left out when the runner manager did not say where the launcher is', () => {
    expect(launcherUrl(null, { protocol: 'http:', hostname: 'localhost' })).toBeNull();
  });
});
