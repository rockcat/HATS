import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { BUILTIN_CATALOGUE } from './catalogue-store.js';
import { interpolate } from './config.js';

const read = (file: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../../${file}`, import.meta.url)), 'utf-8');

const entry = BUILTIN_CATALOGUE.find(e => e.id === 'crm');

describe('the CRM in the catalogue', () => {
  it('is found at CRM_MCP_URL, or on this machine by default', () => {
    const url = entry?.config.transport === 'http' ? entry.config.url : '';
    expect(interpolate(url, {})).toBe('http://localhost:3873/mcp');
    expect(interpolate(url, { CRM_MCP_URL: 'http://crm:3873/mcp' })).toBe('http://crm:3873/mcp');
  });

  it('matches the shipped catalogue', () => {
    const shipped = JSON.parse(read('runtime_data/config/mcp-catalogue.json')) as { id: string }[];
    expect(shipped.find(e => e.id === 'crm')).toEqual(entry);
  });

  it('is built from a fixed commit, so a build never changes by itself', () => {
    expect(read('docker-compose.services.yml')).toMatch(/rockcat\/agent-crm\.git#[0-9a-f]{40}\s/);
  });
});
