import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { BUILTIN_CATALOGUE } from './catalogue-store.js';
import { interpolateArgs } from './config.js';
import { resolveConfig } from './mcp-catalogue.js';
import { CRM_SERVER_DEFAULT } from './crm-entry.js';

const read = (file: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../../${file}`, import.meta.url)), 'utf-8');

const entry = BUILTIN_CATALOGUE.find(e => e.id === 'crm')!;

describe('the CRM in the catalogue', () => {
  it('sends nothing, so saving a contact\'s address needs no approval', () => {
    expect(entry.sendsMessages).toBe(false);
  });

  it('keeps each project\'s data in that project\'s folder', () => {
    const resolved = resolveConfig(entry.config, '/data/projects/paige');
    expect(resolved.transport === 'stdio' && resolved.env?.CRM_DB_PATH).toBe('/data/projects/paige/crm.db');
  });

  it('runs the copy in the runner image, or the one CRM_SERVER names', () => {
    const args = entry.config.transport === 'stdio' ? entry.config.args ?? [] : [];
    expect(interpolateArgs(args, {})).toEqual([CRM_SERVER_DEFAULT]);
    expect(interpolateArgs(args, { CRM_SERVER: 'C:/crm/src/stdio.ts' })).toEqual(['C:/crm/src/stdio.ts']);
  });

  it('matches the shipped catalogue', () => {
    const shipped = JSON.parse(read('runtime_data/config/mcp-catalogue.json')) as { id: string }[];
    expect(shipped.find(e => e.id === 'crm')).toEqual(entry);
  });

  it('is built into the runner image from a fixed commit, so a build never changes by itself', () => {
    expect(read('Dockerfile')).toMatch(/ARG CRM_COMMIT=[0-9a-f]{40}\s/);
    expect(read('Dockerfile')).toContain(CRM_SERVER_DEFAULT.replace('/src/stdio.ts', ''));
  });
});
