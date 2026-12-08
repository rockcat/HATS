import { describe, it, expect } from 'vitest';
import { mkdtemp, mkdir, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { mountBinds, mountProblem, mountsFor, readRunnerMounts } from './runner-mounts.js';
import { runnerSpec } from './runner-spec.js';

const file = JSON.stringify({
  Precis: [
    { source: 'F:/workspace/publishing-services/', target: '/mnt/publishing-services' },
    { source: 'precis-admin-node-modules', target: '/mnt/publishing-services/node_modules/' },
  ],
  other: [{ source: '/home/me/x', target: '/mnt/x' }],
});

describe('a project\'s extra mounts', () => {
  it('are that project\'s alone, whatever the case of its name', () => {
    const { mounts, problems } = mountsFor(file, 'precis');
    expect(problems).toEqual([]);
    expect(mounts.map(m => m.target)).toEqual(['/mnt/publishing-services', '/mnt/publishing-services/node_modules']);
    expect(mountsFor(file, 'paige').mounts).toEqual([]);
  });

  it('are always read-only, host folders and volumes alike', () => {
    expect(mountBinds(mountsFor(file, 'precis').mounts)).toEqual([
      'F:/workspace/publishing-services:/mnt/publishing-services:ro',
      'precis-admin-node-modules:/mnt/publishing-services/node_modules:ro',
    ]);
  });

  it('cannot cover what the runner needs for itself', () => {
    for (const target of ['/app', '/app/runtime_data', '/', '/etc/x', '/usr/local/bin']) {
      expect(mountProblem({ source: '/x', target })).toMatch(/needs for itself/);
    }
  });

  it('need an absolute target, and both ends', () => {
    expect(mountProblem({ source: '/x', target: 'mnt/x' })).toMatch(/absolute/);
    expect(mountProblem({ source: '/x', target: '/mnt/../app' })).toMatch(/absolute/);
    expect(mountProblem({ target: '/mnt/x' })).toMatch(/source and a target/);
  });

  it('report a file that cannot be read, rather than launching without them', () => {
    expect(mountsFor('{nope', 'precis').problems[0]).toMatch(/not valid JSON/);
    expect(mountsFor('{"precis": {}}', 'precis').problems[0]).toMatch(/must be a list/);
  });

  it('are none when there is no file', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'hats-mounts-'));
    expect(await readRunnerMounts(dir, 'precis')).toEqual({ mounts: [], problems: [] });
    await mkdir(path.join(dir, 'config'));
    await writeFile(path.join(dir, 'config', 'runner-mounts.json'), file);
    expect((await readRunnerMounts(dir, 'precis')).mounts).toHaveLength(2);
  });

  it('are added after the runner\'s own folders', () => {
    const spec = runnerSpec({
      project: 'precis', port: 3101, image: 'hats:latest', hostData: 'F:/data', network: 'n',
      settings: {}, overrides: {}, mounts: mountsFor(file, 'precis').mounts,
    }) as { HostConfig: { Binds: string[] } };
    expect(spec.HostConfig.Binds.slice(0, 3).every(b => b.startsWith('F:/data/'))).toBe(true);
    expect(spec.HostConfig.Binds.slice(3)).toEqual(mountBinds(mountsFor(file, 'precis').mounts));
  });
});
