import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { AgentGoogleTokenStore } from './agent-google-token-store.js';
import { GoogleTokenStore } from './google-token-store.js';
import { GOOGLE_FRESH_FOR_MS, GOOGLE_REFRESH_MS, refreshAgentGoogleServers, refreshTeamGoogleServers } from './google-agent-refresh.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'gar-'));
  vi.stubEnv('GOOGLE_CLIENT_ID', 'id');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'secret');
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ access_token: 'new', expires_in: 3600 }) })));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

describe('keeping a token fresh until the next refresh', () => {
  // Each holds a token with 15 minutes left: what a 45-minute timer finds.
  const stores = {
    agent: async () => {
      const s = new AgentGoogleTokenStore(dir);
      await s.saveTokens('Poppy', 'old', 'refresh', 15 * 60);
      return (ms?: number) => s.getAccessToken('Poppy', ms);
    },
    shared: async () => {
      const s = new GoogleTokenStore(join(dir, 'google-tokens.json'));
      await s.saveTokens('old', 'refresh', 15 * 60);
      return (ms?: number) => s.getAccessToken(ms);
    },
  };

  for (const [name, make] of Object.entries(stores)) {
    it(`renews the ${name} token when it would run out before then`, async () => {
      expect(await (await make())(GOOGLE_FRESH_FOR_MS)).toBe('new');
    });
    it(`keeps the ${name} token for a single use`, async () => {
      expect(await (await make())()).toBe('old');
    });
  }

  it('asks for longer than the wait, and less than an hour, so a new token is kept', () => {
    expect(GOOGLE_FRESH_FOR_MS).toBeGreaterThan(GOOGLE_REFRESH_MS);
    expect(GOOGLE_FRESH_FOR_MS).toBeLessThan(60 * 60 * 1000);
  });
});

describe('refreshAgentGoogleServers', () => {
  const team = (held: Record<string, Record<string, string>> = {}, disabled: string[] = []) => ({
    listAgents: () => [{ name: 'Poppy' }, { name: 'Rhoda' }],
    enablePersonalMcp: vi.fn(async (_agent: string, _id: string, _creds: Record<string, string>) => {}),
    getPersonalMcpCredentials: () => held,
    getDisabledPersonalMcpServers: () => new Set(disabled),
  });
  const started = (t: ReturnType<typeof team>) => t.enablePersonalMcp.mock.calls.map((c) => c[1]);

  it('restarts servers holding an old token, and leaves off what was switched off', async () => {
    const t = team({ 'google-gmail-personal': { GOOGLE_GMAIL_ACCESS_TOKEN: 'old' } }, ['google-chat-personal']);
    expect(await refreshAgentGoogleServers(t, 'Poppy', 'new')).toBe(true);
    expect(t.enablePersonalMcp).toHaveBeenCalledWith('Poppy', 'google-gmail-personal', { GOOGLE_GMAIL_ACCESS_TOKEN: 'new' });
    expect(started(t)).not.toContain('google-chat-personal');
  });

  it('leaves a server already on this token running', async () => {
    const t = team({ 'google-gmail-personal': { GOOGLE_GMAIL_ACCESS_TOKEN: 'new' } });
    await refreshAgentGoogleServers(t, 'Poppy', 'new');
    expect(started(t)).not.toContain('google-gmail-personal');
  });

  it('carries on when one server fails', async () => {
    const t = team();
    t.enablePersonalMcp.mockRejectedValueOnce(new Error('401'));
    await refreshAgentGoogleServers(t, 'Poppy', 'new');
    expect(started(t)).toHaveLength(5);
  });

  it('finds the agent by its own name, from a sign-in saved to disk', async () => {
    // The store files it under "poppy". Asking the team for that found nobody.
    await new AgentGoogleTokenStore(dir).saveTokens('Poppy', 'old', 'refresh', -60);
    const saved = new AgentGoogleTokenStore(dir);
    await saved.loadAll();
    const t = team({ 'google-gmail-personal': { GOOGLE_GMAIL_ACCESS_TOKEN: 'old' } });
    expect(await refreshTeamGoogleServers(t, saved)).toBe(true);
    expect(t.enablePersonalMcp.mock.calls.map((c) => c[0])).toEqual(Array(5).fill('Poppy'));
    expect(t.enablePersonalMcp).toHaveBeenCalledWith('Poppy', 'google-gmail-personal', { GOOGLE_GMAIL_ACCESS_TOKEN: 'new' });
  });
});
