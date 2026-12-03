import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { BUILTIN_CATALOGUE } from './catalogue-store.js';
import { envVarName } from './mcp-catalogue.js';

const shipped = JSON.parse(readFileSync(
  fileURLToPath(new URL('../../../../runtime_data/config/mcp-catalogue.json', import.meta.url)), 'utf-8',
)) as { id: string }[];

/** The entry's stdio settings (its config is a union by transport). */
const stdio = (id: string) => {
  const c = BUILTIN_CATALOGUE.find(e => e.id === id)?.config;
  return c?.transport === 'stdio' ? c : undefined;
};

describe('Google Analytics and Google Ads in the catalogue', () => {
  for (const id of ['google-analytics', 'google-ads']) {
    it(`offers ${id}, built in and in the shipped catalogue`, () => {
      const entry = BUILTIN_CATALOGUE.find(e => e.id === id);
      expect(stdio(id)?.command).toBe('uvx');
      expect(entry?.envVars?.map(envVarName))
        .toEqual(['GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_CLOUD_PROJECT']);
      expect(shipped.some(e => e.id === id)).toBe(true);
    });
  }

  it('starts Analytics without its write tools', () => {
    expect(stdio('google-analytics')?.args).not.toContain('--allow-write');
  });
});
