import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { GoogleTokenStore, GOOGLE_OAUTH_SCOPES } from './google-token-store.js';
import { SHARED_GOOGLE_ADC, SHARED_GOOGLE_REFRESH_TOKEN } from '../../../packages/core/src/mcp/config.js';

const dirs: string[] = [];
async function store() {
  const dir = await mkdtemp(join(tmpdir(), 'gts-'));
  dirs.push(dir);
  return { dir, store: new GoogleTokenStore(join(dir, 'google-tokens.json')) };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

describe('the shared sign-in as a credentials file', () => {
  it('names the file before anyone signs in', async () => {
    const { dir } = await store();
    expect(process.env[SHARED_GOOGLE_ADC]).toBe(join(dir, 'google-adc.json'));
    expect(existsSync(join(dir, 'google-adc.json'))).toBe(false);
  });

  it('writes it on sign-in, in the authorized_user form, and removes it on sign-out', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'client-id');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'client-secret');
    const { dir, store: s } = await store();
    await s.saveTokens('access', 'refresh', 3600);

    const adc = JSON.parse(await readFile(join(dir, 'google-adc.json'), 'utf-8'));
    expect(adc).toEqual({
      type: 'authorized_user', client_id: 'client-id', client_secret: 'client-secret', refresh_token: 'refresh',
    });

    await s.clear();
    expect(existsSync(join(dir, 'google-adc.json'))).toBe(false);
  });

  it('writes it again when a saved sign-in is loaded', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'client-id');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'client-secret');
    const { dir, store: first } = await store();
    await first.saveTokens('access', 'refresh', 3600);
    await rm(join(dir, 'google-adc.json'));

    await new GoogleTokenStore(join(dir, 'google-tokens.json')).load();
    expect(existsSync(join(dir, 'google-adc.json'))).toBe(true);
  });

  it('asks Google for Ads access', () => {
    expect(GOOGLE_OAUTH_SCOPES).toContain('https://www.googleapis.com/auth/adwords');
  });
});

describe('the shared sign-in\'s refresh token', () => {
  it('is published for servers that ask for it, and withdrawn on sign-out', async () => {
    vi.stubEnv(SHARED_GOOGLE_REFRESH_TOKEN, '');
    const { store: s } = await store();
    await s.saveTokens('access', 'refresh', 3600);
    expect(process.env[SHARED_GOOGLE_REFRESH_TOKEN]).toBe('refresh');

    await s.clear();
    expect(process.env[SHARED_GOOGLE_REFRESH_TOKEN]).toBeUndefined();
  });
});
