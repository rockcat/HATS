import { describe, it, expect } from 'vitest';
import { mkdtemp, readFile, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import * as path from 'path';
import { applicable, loadSettingsFile, lockedKeys, readSettings, saveSettings, settingsFile } from './settings-file.js';
import { withEffective } from './api/env-manager.js';

const saved = async (text: string) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hats-settings-'));
  const file = path.join(dir, 'settings.env');
  await writeFile(file, text);
  return file;
};

describe('where settings are kept', () => {
  it('is .env unless the container names a file in the data directory', () => {
    expect(settingsFile({})).toBe('./.env');
    expect(settingsFile({ HATS_SETTINGS_FILE: '/app/runtime_data/config/settings.env' }))
      .toBe('/app/runtime_data/config/settings.env');
  });
});

describe('loading them at startup', () => {
  it('applies what was saved, over what the container started with', async () => {
    const env: Record<string, string | undefined> = {
      HATS_SETTINGS_FILE: await saved('ANTHROPIC_MODEL=claude-haiku-4-5\nOLLAMA_MODEL=llama3.2\n'),
      ANTHROPIC_MODEL: 'from-dotenv',
    };
    expect(loadSettingsFile(env).sort()).toEqual(['ANTHROPIC_MODEL', 'OLLAMA_MODEL']);
    expect(env['ANTHROPIC_MODEL']).toBe('claude-haiku-4-5');
  });

  it('never lets a saved value replace a locked one', async () => {
    // Compose points Ollama at the host; a localhost saved in the panel must not undo it.
    const env: Record<string, string | undefined> = {
      HATS_SETTINGS_FILE: await saved('OLLAMA_BASE_URL=http://localhost:11434/v1\n'),
      HATS_ENV_LOCKED: 'OLLAMA_BASE_URL, SPEECH_SERVICE_URL',
      OLLAMA_BASE_URL: 'http://host.docker.internal:11434/v1',
    };
    expect(loadSettingsFile(env)).toEqual([]);
    expect(env['OLLAMA_BASE_URL']).toBe('http://host.docker.internal:11434/v1');
  });

  it('never lets a blank saved by the panel hide a key from .env', async () => {
    const env: Record<string, string | undefined> = {
      HATS_SETTINGS_FILE: await saved('BRAVE_API_KEY=\nOLLAMA_MODEL=llama3.2\n'),
      BRAVE_API_KEY: 'from-dotenv',
    };
    expect(loadSettingsFile(env)).toEqual(['OLLAMA_MODEL']);
    expect(env['BRAVE_API_KEY']).toBe('from-dotenv');
  });

  it('does nothing without a named file — .env is already loaded by --env-file', () => {
    const env: Record<string, string | undefined> = { A: '1' };
    expect(loadSettingsFile(env)).toEqual([]);
    expect(env).toEqual({ A: '1' });
  });

  it('starts fine when the file does not exist yet', () => {
    expect(loadSettingsFile({ HATS_SETTINGS_FILE: path.join(tmpdir(), 'no-such-settings.env') })).toEqual([]);
  });
});

describe('the locked list', () => {
  it('ignores blanks and spacing', () => {
    expect([...lockedKeys({ HATS_ENV_LOCKED: ' A, ,B ' })]).toEqual(['A', 'B']);
    expect(applicable({ A: '1', C: '3' }, new Set(['A']))).toEqual({ C: '3' });
  });
});

describe('what the Settings panel is shown', () => {
  it('is the file, plus the running value of anything it does not mention', () => {
    const shown = withEffective(
      [{ key: 'ANTHROPIC_MODEL', value: 'saved', isSecret: false }],
      ['ANTHROPIC_MODEL', 'ANTHROPIC_API_KEY', 'NOT_SET'],
      { ANTHROPIC_MODEL: 'running', ANTHROPIC_API_KEY: 'sk-x' },
    );
    expect(shown).toEqual([
      { key: 'ANTHROPIC_MODEL', value: 'saved', isSecret: false },
      { key: 'ANTHROPIC_API_KEY', value: 'sk-x', isSecret: true },
    ]);
  });

  it('shows the running value, not a blank on file that is never applied', () => {
    const shown = withEffective([{ key: 'BRAVE_API_KEY', value: '', isSecret: true }], [], { BRAVE_API_KEY: 'b-1' });
    expect(shown).toEqual([{ key: 'BRAVE_API_KEY', value: 'b-1', isSecret: true }]);
  });
});

describe('secrets on file', () => {
  it('are encrypted when saved to the data directory, and read back by the next start', async () => {
    const file = await saved('');
    await saveSettings(file, { OPENAI_API_KEY: 'sk-live-1', OPENAI_MODEL: 'gpt-4.1' }, { HATS_SETTINGS_FILE: file });
    const text = await readFile(file, 'utf-8');
    expect(text).not.toContain('sk-live-1');
    expect(text).toContain('OPENAI_MODEL=gpt-4.1');

    const env: Record<string, string | undefined> = { HATS_SETTINGS_FILE: file };
    loadSettingsFile(env);
    expect(env['OPENAI_API_KEY']).toBe('sk-live-1');
  });

  it('that are still plain on file are encrypted the next time it is read', async () => {
    const file = await saved('# mine\nBRAVE_API_KEY=b-1\nOLLAMA_MODEL=llama3.2\n');
    const env: Record<string, string | undefined> = { HATS_SETTINGS_FILE: file };
    loadSettingsFile(env);
    expect(env['BRAVE_API_KEY']).toBe('b-1');
    const text = await readFile(file, 'utf-8');
    expect(text).toContain('# mine');
    expect(text).not.toContain('b-1');
    expect(text).toContain('OLLAMA_MODEL=llama3.2');
  });

  it('stay plain in .env, which node reads as it is', async () => {
    const file = await saved('');
    await saveSettings(file, { OPENAI_API_KEY: 'sk-1' }, {});
    expect(await readFile(file, 'utf-8')).toBe('OPENAI_API_KEY=sk-1\n');
    expect(readSettings(file, {}).entries[0]?.value).toBe('sk-1');
  });

  it('never include the key that locks them', async () => {
    const file = await saved('');
    await saveSettings(file, { HATS_SECRET_KEY: 'p', OLLAMA_MODEL: 'x' }, { HATS_SETTINGS_FILE: file });
    expect(await readFile(file, 'utf-8')).not.toContain('HATS_SECRET_KEY');
  });

  it('that no key opens are left out, not applied as ciphertext', async () => {
    const file = await saved('');
    await saveSettings(file, { OPENAI_API_KEY: 'sk-1' }, { HATS_SETTINGS_FILE: file, HATS_SECRET_KEY: 'one' });
    const env: Record<string, string | undefined> = { HATS_SETTINGS_FILE: file, HATS_SECRET_KEY: 'another' };
    expect(loadSettingsFile(env)).toEqual([]);
    expect(env['OPENAI_API_KEY']).toBeUndefined();
  });
});
