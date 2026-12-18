import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile, stat } from 'fs/promises';
import { tmpdir } from 'os';
import * as path from 'path';
import { Registry } from './registry.js';
import { RunnerManager, LaunchError } from './manager.js';
import type { ManagedContainer } from './types.js';

/** A Docker that records what it is asked to do. */
function fakeDocker(containers: ManagedContainer[] = []) {
  const created: Array<{ name: string; spec: Record<string, unknown> }> = [];
  const removed: string[] = [];
  return {
    created, removed,
    self: async () => ({ hostData: '/host/hats/data', network: 'hats_default' }),
    runners: async () => containers,
    create: async (name: string, spec: Record<string, unknown>) => { created.push({ name, spec }); return `id-${name}`; },
    start: async (_id: string) => {},
    stop: async (_id: string) => {},
    remove: async (id: string) => {
      removed.push(id);
      const at = containers.findIndex((c) => c.id === id);
      if (at >= 0) containers.splice(at, 1);
    },
    imageId: async () => 'sha256:new' as string | null,
  };
}

let dataDir: string;
beforeEach(async () => { dataDir = await mkdtemp(path.join(tmpdir(), 'runner-manager-')); });
afterEach(async () => { await rm(dataDir, { recursive: true, force: true }); });

function managerWith(
  docker: ReturnType<typeof fakeDocker>, registry = new Registry(), envFile: string | null = null,
  activeProject?: () => Promise<string | null>,
) {
  return new RunnerManager({
    ...(activeProject && { activeProject }),
    docker, registry, selfId: 'self', dataDir, image: 'hats-runner:test',
    ports: { from: 4100, to: 4102 }, envFile,
    overrides: { AGENT_LIBRARY_URL: 'http://agent-library:4001' },
    listProjects: async () => [{ id: 'paige', name: 'Paige' }, { id: 'rhoda', name: 'Rhoda' }],
  });
}

describe('launching a runner', () => {
  it('starts one container on the first free port, with its folders made', async () => {
    const docker = fakeDocker([{ id: 'c', project: 'paige', port: 4100, running: true }]);
    const envFile = path.join(dataDir, '.env');
    await writeFile(envFile, 'ANTHROPIC_API_KEY=k\n');

    const runner = await managerWith(docker, new Registry(), envFile).launch('rhoda');

    expect(runner).toMatchObject({ project: 'rhoda', port: 4101, status: 'starting', managed: true });
    expect(docker.created).toHaveLength(1);
    expect(docker.created[0]?.name).toBe('hats-runner-rhoda');
    expect((docker.created[0]?.spec as { Env: string[] }).Env).toContain('ANTHROPIC_API_KEY=k');
    for (const dir of ['runners/rhoda', 'projects/rhoda', 'avatars']) {
      expect((await stat(path.join(dataDir, dir))).isDirectory(), dir).toBe(true);
    }
  });

  it('refuses a second runner for one project, which would overwrite its state', async () => {
    const registry = new Registry();
    registry.heartbeat({ project: 'Paige', port: 3001 });
    await expect(managerWith(fakeDocker(), registry).launch('paige'))
      .rejects.toMatchObject({ status: 409 });
  });

  it('replaces a stopped runner it started, but not one it did not that has gone quiet', async () => {
    const docker = fakeDocker([{ id: 'old', project: 'rhoda', port: 4100, running: false }]);
    expect(await managerWith(docker).launch('rhoda')).toMatchObject({ port: 4100, status: 'starting' });
    expect(docker.removed).toEqual(['old']);

    let now = 0;
    const registry = new Registry(() => now);
    registry.heartbeat({ project: 'evan', port: 3001 });
    now = 10 * 60_000;
    await expect(managerWith(fakeDocker(), registry).launch('evan')).rejects.toMatchObject({ status: 409 });
  });

  it('says so when every port is taken', async () => {
    const docker = fakeDocker([4100, 4101, 4102].map((port) => ({ id: `c${port}`, project: `p${port}`, port, running: true })));
    await expect(managerWith(docker).launch('rhoda')).rejects.toMatchObject({ status: 503 });
  });

  it('will not use a project name as a path outside the data folder', async () => {
    await expect(managerWith(fakeDocker()).launch('../etc')).rejects.toBeInstanceOf(LaunchError);
  });
});

describe('the project list', () => {
  it('shows every project with its runner, and runners for projects it does not know', async () => {
    const registry = new Registry();
    registry.heartbeat({ project: 'paige', port: 3001 });
    registry.heartbeat({ project: 'scratch', port: 3005 });
    const rows = await managerWith(fakeDocker(), registry).overview();
    expect(rows.map((r) => [r.id, r.runner?.port ?? null])).toEqual([['paige', 3001], ['rhoda', null], ['scratch', 3005]]);
  });
});

describe('removing a runner', () => {
  it('removes only a container it started', async () => {
    const docker = fakeDocker([{ id: 'c1', project: 'paige', port: 4100, running: true }]);
    await managerWith(docker).remove('Paige');
    expect(docker.removed).toEqual(['c1']);
    await expect(managerWith(docker).remove('evan')).rejects.toMatchObject({ status: 404 });
  });
});

describe('stopping a runner', () => {
  /** A Docker that records which containers it stopped and started. */
  function recordingDocker(containers: ManagedContainer[] = []) {
    const docker = fakeDocker(containers);
    const stopped: string[] = [];
    const started: string[] = [];
    return {
      ...docker, stopped, started,
      stop: async (id: string) => { stopped.push(id); },
      start: async (id: string) => { started.push(id); },
    };
  }

  it('stops a container it started, and shows it stopped', async () => {
    const docker = recordingDocker([{ id: 'c1', project: 'paige', port: 4100, running: true }]);
    const registry = new Registry();
    registry.heartbeat({ project: 'paige', port: 4100 });
    await managerWith(docker, registry).stop('Paige');
    expect(docker.stopped).toEqual(['c1']);
    expect((await managerWith(docker, registry).runners())[0]?.status).toBe('stopped');
  });

  it('stops a runner it did not start, by the container the runner reported', async () => {
    const docker = recordingDocker();
    const registry = new Registry();
    registry.heartbeat({ project: 'evan', port: 3001, container: 'hats-1' });
    await managerWith(docker, registry).stop('evan');
    expect(docker.stopped).toEqual(['hats-1']);
  });

  it('refuses a runner whose container it cannot reach, or none at all', async () => {
    const registry = new Registry();
    registry.heartbeat({ project: 'evan', port: 3001 });
    await expect(managerWith(recordingDocker(), registry).stop('evan')).rejects.toMatchObject({ status: 409 });
    await expect(managerWith(recordingDocker(), registry).stop('nobody')).rejects.toMatchObject({ status: 404 });
  });

  it('starts a stopped runner it did not start again, rather than making a second one', async () => {
    const docker = recordingDocker();
    const registry = new Registry();
    registry.heartbeat({ project: 'paige', port: 3001, container: 'hats-1' });
    registry.goodbye('paige');

    const runner = await managerWith(docker, registry).launch('paige');

    expect(docker.started).toEqual(['hats-1']);
    expect(docker.created).toEqual([]);
    expect(runner).toMatchObject({ project: 'paige', port: 3001, status: 'starting' });
  });
});

describe('when the manager starts', () => {
  it('replaces runners left on an older image, on the ports they had', async () => {
    const docker = fakeDocker([
      { id: 'old', project: 'paige', port: 4101, running: true, image: 'sha256:old' },
      { id: 'cur', project: 'rhoda', port: 4100, running: true, image: 'sha256:new' },
      { id: 'off', project: 'evan', port: 4102, running: false, image: 'sha256:old' },
    ]);
    const done = await managerWith(docker).atStartup();
    expect(docker.removed).toEqual(['old']);
    expect(docker.created.map((c) => c.name)).toEqual(['hats-runner-paige']);
    expect((docker.created[0]?.spec as { Labels: Record<string, string> }).Labels['hats.runner.port']).toBe('4101');
    expect(done).toEqual(["replaced paige's runner with one on the current image"]);
  });

  it('moves a runner on a port outside the range into it', async () => {
    const docker = fakeDocker([{ id: 'old', project: 'paige', port: 3102, running: true, image: 'sha256:new' }]);
    const done = await managerWith(docker).atStartup();
    expect(docker.removed).toEqual(['old']);
    expect((docker.created[0]?.spec as { Labels: Record<string, string> }).Labels['hats.runner.port']).toBe('4100');
    expect(done).toEqual(["moved paige's runner from port 3102 to 4100, in RUNNER_PORTS"]);
  });

  it('starts the project last open when it has no runner, as after the main runner is retired', async () => {
    const docker = fakeDocker([{ id: 'p', project: 'precis', port: 4100, running: true, image: 'sha256:new' }]);
    const done = await managerWith(docker, new Registry(), null, async () => 'paige').atStartup();
    expect(docker.created.map((c) => c.name)).toEqual(['hats-runner-paige']);
    expect(done[0]).toMatch(/^started paige/);
  });

  it('leaves the project last open alone when its runner was stopped on purpose', async () => {
    const docker = fakeDocker([{ id: 'p', project: 'paige', port: 4100, running: false, image: 'sha256:new' }]);
    expect(await managerWith(docker, new Registry(), null, async () => 'paige').atStartup()).toEqual([]);
    expect(docker.created).toEqual([]);
  });
});
