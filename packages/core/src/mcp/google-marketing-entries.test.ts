import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { BUILTIN_CATALOGUE } from './catalogue-store.js';
import { envVarName } from './mcp-catalogue.js';
import { interpolate, usesSharedGoogleToken } from './config.js';

const shipped = JSON.parse(readFileSync(
  fileURLToPath(new URL('../../../../runtime_data/config/mcp-catalogue.json', import.meta.url)), 'utf-8',
)) as { id: string; config?: { transport?: string } }[];

const entry = (id: string) => BUILTIN_CATALOGUE.find(e => e.id === id);

describe('Google Analytics in the catalogue', () => {
  it('signs in with the runner\'s Google account, over HTTP', () => {
    const config = entry('google-analytics')?.config;
    expect(config?.transport).toBe('http');
    expect(usesSharedGoogleToken(config)).toBe(true);
    expect(entry('google-analytics')?.envVars ?? []).toEqual([]);
  });

  it('finds the server at ANALYTICS_MCP_URL, or on this machine by default', () => {
    const config = entry('google-analytics')?.config;
    const url = config?.transport === 'http' ? config.url : '';
    expect(interpolate(url, {})).toBe('http://localhost:3075/mcp');
    expect(interpolate(url, { ANALYTICS_MCP_URL: 'http://analytics-mcp:3075/mcp' })).toBe('http://analytics-mcp:3075/mcp');
  });

  it('matches the shipped catalogue', () => {
    expect(shipped.find(e => e.id === 'google-analytics')?.config?.transport).toBe('http');
  });
});

describe('Google Ads in the catalogue', () => {
  it('runs with uvx and Application Default Credentials', () => {
    const config = entry('google-ads')?.config;
    expect(config?.transport === 'stdio' ? config.command : '').toBe('uvx');
    expect(entry('google-ads')?.envVars?.map(envVarName))
      .toEqual(['GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_CLOUD_PROJECT']);
    expect(shipped.some(e => e.id === 'google-ads')).toBe(true);
  });
});

describe('which servers use the shared Google token', () => {
  it('is those whose headers name it, and no others', () => {
    expect(usesSharedGoogleToken(entry('google-gmail')?.config)).toBe(true);
    expect(usesSharedGoogleToken(entry('google-ads')?.config)).toBe(false);
    expect(usesSharedGoogleToken(undefined)).toBe(false);
  });
});

describe('filling in placeholders', () => {
  it('uses a fallback only when the setting is unset or empty', () => {
    expect(interpolate('${A:-x}', { A: 'set' })).toBe('set');
    expect(interpolate('${A:-x}', { A: '' })).toBe('x');
    expect(interpolate('${A:-x}', {})).toBe('x');
    expect(interpolate('Bearer ${T}', {})).toBe('Bearer ');
  });
});
