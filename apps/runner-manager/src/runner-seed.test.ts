import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, writeFile } from 'fs/promises';
import { existsSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { runnerFolder, seedRunnerFolder } from './runner-seed.js';

async function dataFolder(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'hats-seed-'));
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), text);
  }
  return dir;
}

describe('a project\'s first runner folder', () => {
  it('starts as a copy of what the main runner kept', async () => {
    const data = await dataFolder({
      'config/settings.env': 'BRAVE_API_KEY=enc:x',
      'config/settings.key': 'key',
      'data/google-agent-tokens/poppy.json': '{}',
      'projects/agent-credentials.json': '{"a":{}}',
      'state/email-mcp/accounts.json': '[]',
    });
    const copied = await seedRunnerFolder(data, 'paige');
    expect(copied).toEqual(['config/settings.env', 'config/settings.key', 'data/google-agent-tokens',
      'projects/agent-credentials.json', 'state']);
    const runner = runnerFolder(data, 'paige');
    expect(await readFile(path.join(runner, 'config/settings.env'), 'utf8')).toBe('BRAVE_API_KEY=enc:x');
    expect(existsSync(path.join(runner, 'data/google-agent-tokens/poppy.json'))).toBe(true);
    expect(existsSync(path.join(runner, 'state/email-mcp/accounts.json'))).toBe(true);
    // The originals stay.
    expect(existsSync(path.join(data, 'config/settings.env'))).toBe(true);
  });

  it('leaves out the users and sessions, which the auth service holds', async () => {
    const data = await dataFolder({ 'data/users.json': '[]', 'data/sessions.json': '{}', 'data/model-pricing.json': '{}' });
    await seedRunnerFolder(data, 'paige');
    const runner = runnerFolder(data, 'paige');
    expect(existsSync(path.join(runner, 'data/users.json'))).toBe(false);
    expect(existsSync(path.join(runner, 'data/sessions.json'))).toBe(false);
    expect(existsSync(path.join(runner, 'data/model-pricing.json'))).toBe(true);
  });

  it('never touches a runner folder that is there already', async () => {
    const data = await dataFolder({
      'config/settings.env': 'A=main',
      'runners/precis/config/settings.env': 'A=its-own',
    });
    expect(await seedRunnerFolder(data, 'precis')).toEqual([]);
    expect(await readFile(path.join(runnerFolder(data, 'precis'), 'config/settings.env'), 'utf8')).toBe('A=its-own');
  });
});
