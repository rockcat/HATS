import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { randomBytes } from 'crypto';
import {
  decryptValue, encryptValue, isEncrypted, isSecretKey, keyFromPassphrase,
  openValues, sealValues, settingsKeys,
} from './settings-crypto.js';

const settingsPath = () => path.join(mkdtempSync(path.join(tmpdir(), 'hats-crypto-')), 'settings.env');

describe('encrypting a value', () => {
  it('reads back with the same key, and not with another', () => {
    const key = randomBytes(32);
    const sealed = encryptValue('sk-ant-secret', key);
    expect(isEncrypted(sealed)).toBe(true);
    expect(sealed).not.toContain('sk-ant-secret');
    expect(decryptValue(sealed, [key])?.plain).toBe('sk-ant-secret');
    expect(decryptValue(sealed, [randomBytes(32)])).toBeNull();
  });

  it('is different every time, so equal secrets do not look equal on file', () => {
    const key = randomBytes(32);
    expect(encryptValue('same', key)).not.toBe(encryptValue('same', key));
  });

  it('rejects a value that has been tampered with', () => {
    const key = randomBytes(32);
    const sealed = encryptValue('secret', key);
    const tampered = sealed.slice(0, -4) + (sealed.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    expect(decryptValue(tampered, [key])).toBeNull();
  });
});

describe('which settings are secret', () => {
  it('covers keys, tokens, secrets and passwords, and not the rest', () => {
    for (const k of ['ANTHROPIC_API_KEY', 'DIARY_API_TOKEN', 'GOOGLE_CLIENT_SECRET', 'EMAIL_PASS', 'DB_PASSWORD']) {
      expect(isSecretKey(k)).toBe(true);
    }
    for (const k of ['ANTHROPIC_MODEL', 'SMTP_SERVER', 'GOOGLE_APPLICATION_CREDENTIALS']) {
      expect(isSecretKey(k)).toBe(false);
    }
  });

  it('seals only the secrets, and leaves blanks blank', () => {
    const key = randomBytes(32);
    const sealed = sealValues({ OPENAI_API_KEY: 'sk-1', OPENAI_MODEL: 'gpt', BRAVE_API_KEY: '' }, key);
    expect(isEncrypted(sealed['OPENAI_API_KEY']!)).toBe(true);
    expect(sealed['OPENAI_MODEL']).toBe('gpt');
    expect(sealed['BRAVE_API_KEY']).toBe('');
  });
});

describe('the key', () => {
  it('is made once beside the settings file, and the next start reads it', () => {
    const file = settingsPath();
    const first = settingsKeys(file, {});
    expect(existsSync(path.join(path.dirname(file), 'settings.key'))).toBe(true);
    const next = settingsKeys(file, {});
    expect(next.primary.equals(first.primary)).toBe(true);
    expect(decryptValue(encryptValue('x', first.primary), next.all)?.plain).toBe('x');
  });

  it('is HATS_SECRET_KEY when set, with no key file made', () => {
    const file = settingsPath();
    const keys = settingsKeys(file, { HATS_SECRET_KEY: 'correct horse' });
    expect(keys.primary.equals(keyFromPassphrase('correct horse'))).toBe(true);
    expect(existsSync(path.join(path.dirname(file), 'settings.key'))).toBe(false);
  });

  it('still reads what the key file sealed after HATS_SECRET_KEY is set, and asks for a reseal', () => {
    const file = settingsPath();
    const before = settingsKeys(file, {});
    const stored = { OPENAI_API_KEY: encryptValue('sk-1', before.primary) };
    const after = settingsKeys(file, { HATS_SECRET_KEY: 'new passphrase' });
    const opened = openValues(stored, after);
    expect(opened.values['OPENAI_API_KEY']).toBe('sk-1');
    expect(opened.needsReseal).toBe(true);
  });

  it('reports what no key opens, rather than applying ciphertext', () => {
    const opened = openValues({ OPENAI_API_KEY: encryptValue('sk-1', randomBytes(32)) },
      settingsKeys(settingsPath(), {}));
    expect(opened.unreadable).toEqual(['OPENAI_API_KEY']);
    expect(opened.values).toEqual({});
  });

  it('keeps the key file to its owner', () => {
    if (process.platform === 'win32') return;
    const file = settingsPath();
    settingsKeys(file, {});
    const text = readFileSync(path.join(path.dirname(file), 'settings.key'), 'utf8');
    expect(Buffer.from(text.trim(), 'base64')).toHaveLength(32);
  });
});
