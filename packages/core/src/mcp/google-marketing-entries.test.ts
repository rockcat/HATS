import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { BUILTIN_CATALOGUE } from './catalogue-store.js';
import { envVarName, resolveConfig } from './mcp-catalogue.js';
import { interpolate, usesSharedGoogleToken, SHARED_GOOGLE_ADC } from './config.js';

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
  it('runs with uvx, signed in with the runner\'s Google account as an ADC file', () => {
    const config = entry('google-ads')?.config;
    expect(config?.transport === 'stdio' ? config.command : '').toBe('uvx');
    const env = config?.transport === 'stdio' ? config.env ?? {} : {};
    expect(env.GOOGLE_APPLICATION_CREDENTIALS).toBe(`\${${SHARED_GOOGLE_ADC}}`);
    // Only what no sign-in can supply is asked for, and both are optional.
    expect(entry('google-ads')?.envVars?.map(envVarName))
      .toEqual(['GOOGLE_ADS_DEVELOPER_TOKEN', 'GOOGLE_ADS_LOGIN_CUSTOMER_ID']);
  });

  it('points at the file the runner wrote, once resolved', () => {
    vi.stubEnv(SHARED_GOOGLE_ADC, '/data/google-adc.json');
    vi.stubEnv('GOOGLE_APPLICATION_CREDENTIALS', undefined);
    try {
      const resolved = resolveConfig(entry('google-ads')!.config);
      const env = resolved.transport === 'stdio' ? resolved.env ?? {} : {};
      expect(env.GOOGLE_APPLICATION_CREDENTIALS).toBe('/data/google-adc.json');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('matches the shipped catalogue', () => {
    const ads = shipped.find(e => e.id === 'google-ads') as { config?: { env?: Record<string, string> } } | undefined;
    expect(ads?.config?.env?.GOOGLE_APPLICATION_CREDENTIALS).toBe(`\${${SHARED_GOOGLE_ADC}}`);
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
