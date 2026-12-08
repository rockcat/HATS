import { describe, it, expect } from 'vitest';
import os from 'os';
import { resolveConfig } from './mcp-catalogue.js';

describe('a stdio server\'s working folder', () => {
  it('is passed on, with placeholders expanded', () => {
    const resolved = resolveConfig({ transport: 'stdio', command: 'node', args: ['src/server.ts'], cwd: '{HOME}/servers/admin' });
    expect(resolved.transport === 'stdio' && resolved.cwd).toBe(`${os.homedir()}/servers/admin`);
  });

  it('is left out when the entry has none, so the runner\'s own folder is used', () => {
    const resolved = resolveConfig({ transport: 'stdio', command: 'node' });
    expect(resolved.transport === 'stdio' && 'cwd' in resolved).toBe(false);
  });
});
