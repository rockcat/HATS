/**
 * Where the Settings panel keeps what it saves, and loading it back.
 *
 * Run from the repo, that is .env, which `--env-file` loads at startup. In a
 * container it is not: compose copies .env into the environment once, when the
 * container is created, and nothing read the /app/.env the panel wrote — so a
 * setting lasted until the next restart. HATS_SETTINGS_FILE names a file in the
 * data directory instead, and it is loaded here before anything reads config.
 *
 * Some values must not come from it. Compose points service URLs at
 * host.docker.internal because localhost in a container is the container; a
 * saved localhost would undo that. HATS_ENV_LOCKED names them, and a saved
 * value for one is kept on file but never applied.
 */

import { readFileSync, writeFileSync } from 'fs';
import { readFile, writeFile } from 'fs/promises';
import path from 'path';
import { parseEnv, updateEnvText, type EnvEntry } from './api/env-manager.js';
import { NEVER_SAVED, openValues, sealValues, settingsKeys } from './settings-crypto.js';

export const DEFAULT_SETTINGS_FILE = './.env';

/** The file the Settings panel reads and writes. */
export function settingsFile(env: Record<string, string | undefined> = process.env): string {
  return env['HATS_SETTINGS_FILE'] || DEFAULT_SETTINGS_FILE;
}

/** Keys the settings file may not change, from HATS_ENV_LOCKED. */
export function lockedKeys(env: Record<string, string | undefined> = process.env): Set<string> {
  return new Set((env['HATS_ENV_LOCKED'] ?? '').split(',').map(k => k.trim()).filter(Boolean));
}

/**
 * Saved values to apply: everything but the locked keys and the blanks. The
 * panel saves every field it shows, so a key that was not yet in .env the
 * first time someone pressed Save sits in the file as KEY= — and applied, that
 * blank would hide the key added to .env afterwards, on every start.
 */
export function applicable(saved: Record<string, string>, locked: Set<string>): Record<string, string> {
  return Object.fromEntries(Object.entries(saved).filter(([k, v]) => !locked.has(k) && v !== ''));
}

/**
 * Apply the settings file to the environment. Only when one is named: the
 * default .env is already loaded by --env-file, and reloading it would undo
 * anything the shell set on purpose.
 */
export function loadSettingsFile(env: Record<string, string | undefined> = process.env): string[] {
  if (!env['HATS_SETTINGS_FILE']) return [];
  const { entries, unreadable } = readSettings(env['HATS_SETTINGS_FILE'], env);
  if (unreadable.length) {
    console.warn(`[Settings] Could not decrypt ${unreadable.join(', ')}: HATS_SECRET_KEY, or the `
      + `settings.key beside the settings file, is not the one they were saved with. Set them again in Settings.`);
  }
  const saved = Object.fromEntries(entries.map(e => [e.key, e.value]));
  const apply = applicable(saved, lockedKeys(env));
  Object.assign(env, apply);
  return Object.keys(apply);
}

type Env = Record<string, string | undefined>;

/**
 * Whether a file's secrets are encrypted: only the settings file in the data
 * directory. Run from the repo, settings are .env, which node's --env-file
 * reads as it is, so it stays plain.
 */
export function encrypts(filePath: string, env: Env = process.env): boolean {
  const named = env['HATS_SETTINGS_FILE'];
  return !!named && path.resolve(filePath) === path.resolve(named);
}

/**
 * The saved settings, decrypted. A file with secrets still in plain text, or
 * sealed with a key no longer the primary one, is rewritten sealed.
 */
export function readSettings(filePath: string, env: Env = process.env): { entries: EnvEntry[]; unreadable: string[] } {
  let raw = '';
  try { raw = readFileSync(filePath, 'utf-8'); } catch { return { entries: [], unreadable: [] }; }
  const entries = parseEnv(raw);
  if (!encrypts(filePath, env)) return { entries, unreadable: [] };

  const keys = settingsKeys(filePath, env);
  const opened = openValues(Object.fromEntries(entries.map(e => [e.key, e.value])), keys);
  if (opened.needsReseal) {
    const resealed = sealValues(opened.values, keys.primary);
    try { writeFileSync(filePath, updateEnvText(raw, resealed), { encoding: 'utf-8', mode: 0o600 }); } catch { /* read-only: next save */ }
  }
  return {
    entries: entries.filter(e => e.key in opened.values).map(e => ({ ...e, value: opened.values[e.key]! })),
    unreadable: opened.unreadable,
  };
}

/** Save values from the Settings panel: secrets encrypted where the file is the data directory's. */
export async function saveSettings(filePath: string, updates: Record<string, string>, env: Env = process.env): Promise<void> {
  const kept = Object.fromEntries(Object.entries(updates).filter(([k]) => !NEVER_SAVED.has(k)));
  const toWrite = encrypts(filePath, env) ? sealValues(kept, settingsKeys(filePath, env).primary) : kept;
  let raw = '';
  try { raw = await readFile(filePath, 'utf-8'); } catch { /* new file */ }
  await writeFile(filePath, updateEnvText(raw, toWrite), { encoding: 'utf-8', mode: 0o600 });
}
