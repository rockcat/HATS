import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { existsSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { rememberStartupProject } from './startup-project.js';

let dirs: string[] = [];
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }); });

async function setup() {
  const root = await mkdtemp(path.join(tmpdir(), 'hats-startup-'));
  dirs.push(root);
  let active = 'paige';
  const projectServer = {
    setActive: async (id: string) => {
      if (!['paige', 'precis'].includes(id)) return undefined;
      active = id;
      return { project: { id } as never };
    },
  };
  return { root, projectServer, active: () => active };
}

describe('remembering the project to start with', () => {
  it('makes it the active project, and writes it beside the projects', async () => {
    const { root, projectServer, active } = await setup();
    expect(await rememberStartupProject('precis', { projectServer, projectsRoot: () => root })).toBe(true);
    expect(active()).toBe('precis');
    expect(JSON.parse(await readFile(path.join(root, 'last-project.json'), 'utf-8'))).toEqual({ id: 'precis' });
  });

  it('refuses a project the Project Server does not have, and changes nothing', async () => {
    const { root, projectServer, active } = await setup();
    expect(await rememberStartupProject('nope', { projectServer, projectsRoot: () => root })).toBe(false);
    expect(active()).toBe('paige');
    expect(existsSync(path.join(root, 'last-project.json'))).toBe(false);
  });
});
