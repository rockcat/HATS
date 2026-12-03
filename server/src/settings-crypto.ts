/**
 * Encryption for the secrets the Settings panel saves.
 *
 * In a container, Settings writes to a file in the data volume, so the volume
 * holds every API key the runner uses. Secret values in that file are
 * encrypted with AES-256-GCM and written as
 *
 *   enc:v1:<iv>.<auth tag>.<ciphertext>      (each part base64)
 *
 * "v1" names the scheme, so a later version can still read what this one
 * wrote, whatever it writes itself.
 *
 * The key must outlive the container, and never be in the image: the
 * repository is public. It is HATS_SECRET_KEY when that is set (any passphrase;
 * keep it in .env or a Docker secret, away from the volume). Otherwise it is a
 * random key the runner writes beside the settings file on first use. That
 * stops the settings file being readable on its own — copied, backed up, or
 * shared — but not by someone who has the whole volume.
 *
 * Both keys are tried when reading, so setting HATS_SECRET_KEY later still
 * reads what the key file encrypted; the runner then rewrites the file with
 * the new key.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';

const PREFIX = 'enc:v1:';
export const KEY_FILE_NAME = 'settings.key';

/** Names whose values are secret: encrypted on file, hidden in the panel. */
export const SECRET_PATTERN = /(_API_KEY|_KEY|_SECRET|_TOKEN|_PASSWORD|_PASS)$/i;

/** Settings that are never kept on file: the key cannot be stored with what it locks. */
export const NEVER_SAVED = new Set(['HATS_SECRET_KEY']);

export const isSecretKey = (name: string): boolean => SECRET_PATTERN.test(name);
export const isEncrypted = (value: string): boolean => value.startsWith(PREFIX);

/** A 32-byte key from a passphrase of any length. */
export const keyFromPassphrase = (passphrase: string): Buffer =>
  createHash('sha256').update(`hats-settings:${passphrase}`).digest();

export function encryptValue(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `${PREFIX}${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${data.toString('base64')}`;
}

/** The plain value, or null when none of the keys opens it (or it is not one of ours). */
export function decryptValue(stored: string, keys: Buffer[]): { plain: string; key: Buffer } | null {
  if (!isEncrypted(stored)) return null;
  const parts = stored.slice(PREFIX.length).split('.');
  if (parts.length !== 3) return null;
  const [iv, tag, data] = parts.map(p => Buffer.from(p, 'base64'));
  for (const key of keys) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      return { plain, key };
    } catch { /* not this key */ }
  }
  return null;
}

export interface SettingsKeys {
  /** What new values are encrypted with. */
  primary: Buffer;
  /** Every key to try when reading, the primary first. */
  all: Buffer[];
}

/**
 * The keys for a settings file: HATS_SECRET_KEY if set, and the key file
 * beside the settings file — made now if there is none and no passphrase.
 */
export function settingsKeys(settingsPath: string, env: Record<string, string | undefined> = process.env): SettingsKeys {
  const keyFile = path.join(path.dirname(settingsPath), KEY_FILE_NAME);
  const fromFile = existsSync(keyFile)
    ? Buffer.from(readFileSync(keyFile, 'utf8').trim(), 'base64')
    : null;
  const passphrase = env['HATS_SECRET_KEY']?.trim();
  if (passphrase) {
    const primary = keyFromPassphrase(passphrase);
    return { primary, all: fromFile?.length === 32 ? [primary, fromFile] : [primary] };
  }
  if (fromFile?.length === 32) return { primary: fromFile, all: [fromFile] };

  const made = randomBytes(32);
  mkdirSync(path.dirname(keyFile), { recursive: true });
  writeFileSync(keyFile, made.toString('base64') + '\n', { mode: 0o600 });
  try { chmodSync(keyFile, 0o600); } catch { /* Windows: no modes */ }
  return { primary: made, all: [made] };
}

/** Values as they go on file: secrets encrypted, unless already. */
export function sealValues(values: Record<string, string>, key: Buffer): Record<string, string> {
  return Object.fromEntries(Object.entries(values).map(([k, v]) =>
    [k, isSecretKey(k) && v !== '' && !isEncrypted(v) ? encryptValue(v, key) : v]));
}

export interface Opened {
  values: Record<string, string>;
  /** Keys whose value no key could open: kept on file, not applied. */
  unreadable: string[];
  /** True when something should be rewritten: plain secrets, or ones sealed with an old key. */
  needsReseal: boolean;
}

/** Values as the runner uses them: encrypted ones decrypted. */
export function openValues(stored: Record<string, string>, keys: SettingsKeys): Opened {
  const values: Record<string, string> = {};
  const unreadable: string[] = [];
  let needsReseal = false;
  for (const [k, v] of Object.entries(stored)) {
    if (!isEncrypted(v)) {
      values[k] = v;
      if (isSecretKey(k) && v !== '') needsReseal = true;
      continue;
    }
    const opened = decryptValue(v, keys.all);
    if (!opened) { unreadable.push(k); continue; }
    values[k] = opened.plain;
    if (!opened.key.equals(keys.primary)) needsReseal = true;
  }
  return { values, unreadable, needsReseal };
}
