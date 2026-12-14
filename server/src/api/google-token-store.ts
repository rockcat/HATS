import { readFile, writeFile, rm } from 'fs/promises';
import { dirname, join } from 'path';
import { log } from '../../../packages/core/src/logger.js';
import { SHARED_GOOGLE_ADC, SHARED_GOOGLE_REFRESH_TOKEN } from '../../../packages/core/src/mcp/config.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export const GOOGLE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/contacts',
  'https://www.googleapis.com/auth/chat.messages',
  // For the Google Analytics server. An account connected before this was
  // added has to connect again to grant it.
  'https://www.googleapis.com/auth/analytics.readonly',
  // For the Google Ads server, which has no narrower scope.
  'https://www.googleapis.com/auth/adwords',
].join(' ');

/**
 * The shared sign-in as an Application Default Credentials file, for servers
 * that read only that (Google Ads). It holds the refresh token, so the server
 * refreshes on its own and never needs reconnecting.
 */
export function adcFileContents(clientId: string, clientSecret: string, refreshToken: string): string {
  return JSON.stringify({
    type: 'authorized_user', client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken,
  }, null, 2);
}

/** Single env var name injected into process.env for all Google HTTP MCPs. */
export const GOOGLE_TOKEN_ENV_VAR = 'GOOGLE_ACCESS_TOKEN';

interface StoredTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch ms
}

export class GoogleTokenStore {
  private filePath: string;
  private adcPath: string;
  private tokens: StoredTokens | null = null;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.adcPath  = join(dirname(filePath), 'google-adc.json');
    // Set before any sign-in, so a server started first finds the file once
    // the account is connected.
    process.env[SHARED_GOOGLE_ADC] = this.adcPath;
  }

  async load(): Promise<void> {
    try {
      const raw = await readFile(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<StoredTokens>;
      if (parsed.accessToken && parsed.refreshToken && parsed.expiresAt) {
        this.tokens = parsed as StoredTokens;
      }
    } catch { /* no tokens yet */ }
    await this.writeAdc();
  }

  /** Write the ADC file for the current sign-in, if there is one, and publish its refresh token. */
  private async writeAdc(): Promise<void> {
    if (this.tokens?.refreshToken) process.env[SHARED_GOOGLE_REFRESH_TOKEN] = this.tokens.refreshToken;
    const clientId     = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret || !this.tokens?.refreshToken) return;
    try {
      await writeFile(this.adcPath, adcFileContents(clientId, clientSecret, this.tokens.refreshToken),
        { encoding: 'utf-8', mode: 0o600 });
    } catch (err) {
      log.warn('[GoogleAuth] Could not write the ADC file:', (err as Error).message);
    }
  }

  isAuthenticated(): boolean {
    return !!this.tokens?.refreshToken;
  }

  /** An access token good for at least `validForMs` more, refreshing if needed. Null if not authenticated. */
  async getAccessToken(validForMs = 60_000): Promise<string | null> {
    if (!this.tokens?.refreshToken) return null;
    if (Date.now() < this.tokens.expiresAt - validForMs) return this.tokens.accessToken;
    return this.refresh();
  }

  async saveTokens(accessToken: string, refreshToken: string, expiresInSeconds: number): Promise<void> {
    this.tokens = { accessToken, refreshToken, expiresAt: Date.now() + expiresInSeconds * 1000 };
    await writeFile(this.filePath, JSON.stringify(this.tokens, null, 2), 'utf-8');
    process.env[GOOGLE_TOKEN_ENV_VAR] = accessToken;
    await this.writeAdc();
  }

  /** Refresh token if needed and update process.env. */
  async syncToEnv(validForMs?: number): Promise<boolean> {
    const token = await this.getAccessToken(validForMs);
    if (token) {
      process.env[GOOGLE_TOKEN_ENV_VAR] = token;
      return true;
    }
    return false;
  }

  async clear(): Promise<void> {
    this.tokens = null;
    delete process.env[GOOGLE_TOKEN_ENV_VAR];
    delete process.env[SHARED_GOOGLE_REFRESH_TOKEN];
    try { await writeFile(this.filePath, '{}', 'utf-8'); } catch { /* ignore */ }
    await rm(this.adcPath, { force: true }).catch(() => {});
  }

  private async refresh(): Promise<string | null> {
    const clientId     = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret || !this.tokens?.refreshToken) return null;
    try {
      const res = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id:     clientId,
          client_secret: clientSecret,
          refresh_token: this.tokens.refreshToken,
          grant_type:    'refresh_token',
        }),
      });
      const data = await res.json() as { access_token?: string; expires_in?: number; error?: string };
      if (!data.access_token) {
        log.warn('[GoogleAuth] Token refresh failed:', data.error);
        return null;
      }
      this.tokens.accessToken = data.access_token;
      this.tokens.expiresAt   = Date.now() + (data.expires_in ?? 3600) * 1000;
      await writeFile(this.filePath, JSON.stringify(this.tokens, null, 2), 'utf-8');
      return this.tokens.accessToken;
    } catch (err) {
      log.error('[GoogleAuth] Token refresh error:', (err as Error).message);
      return null;
    }
  }
}
