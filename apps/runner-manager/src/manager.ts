// ── Starting and stopping runners ────────────────────────────────────────────

import { mkdir, readFile } from 'fs/promises';
import * as path from 'path';
import type { Docker } from './docker.js';
import { Registry, freePort } from './registry.js';
import { containerName, parseEnvFile, projectProblem, runnerSpec } from './runner-spec.js';
import type { RunnerInfo } from './types.js';
import { MOUNTS_FILE, readRunnerMounts } from './runner-mounts.js';
import { seedRunnerFolder } from './runner-seed.js';

export interface ManagerOptions {
  docker: Pick<Docker, 'self' | 'runners' | 'create' | 'start' | 'stop' | 'remove' | 'imageId'>;
  registry: Registry;
  /** This container's id: Docker names it after it unless told otherwise. */
  selfId: string;
  /** The shared data folder, as this container sees it. */
  dataDir: string;
  /** The runner image, the same one the installation's own runner uses. */
  image: string;
  ports: { from: number; to: number };
  /** The installation's .env, mounted read-only, or null for none. */
  envFile: string | null;
  /** Fixed for every runner: where the services are, and how to report in. */
  overrides: Record<string, string>;
  /** Project ids and names from the Project Server. */
  listProjects: () => Promise<Array<{ id: string; name: string }>>;
  /** The project the installation last had open, from the Project Server. */
  activeProject?: () => Promise<string | null>;
}

export class LaunchError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** One row of the dashboard's project list: a project, and its runner if any. */
export interface ProjectRow { id: string; name: string; runner: RunnerInfo | null }

export class RunnerManager {
  constructor(private readonly o: ManagerOptions) {}

  async runners(): Promise<RunnerInfo[]> {
    return this.o.registry.list(await this.o.docker.runners().catch(() => []));
  }

  /**
   * Every project, with its runner. A runner whose project the Project Server
   * does not know (a source checkout's local project, say) is listed too.
   */
  async overview(): Promise<ProjectRow[]> {
    const [runners, projects] = await Promise.all([this.runners(), this.o.listProjects().catch(() => [])]);
    const byProject = new Map(runners.map((r) => [r.project.toLowerCase(), r]));
    const rows: ProjectRow[] = projects.map((p) => {
      const runner = byProject.get(p.id.toLowerCase()) ?? null;
      byProject.delete(p.id.toLowerCase());
      return { id: p.id, name: p.name, runner };
    });
    for (const r of byProject.values()) rows.push({ id: r.project, name: r.project, runner: r });
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Start `project`'s runner. `preferredPort` keeps a runner that is being
   * replaced on the port it had, when that is free.
   */
  async launch(project: string, preferredPort?: number): Promise<RunnerInfo> {
    const problem = projectProblem(project);
    if (problem) throw new LaunchError(400, problem);
    // Checked before anything is stopped or removed: a bad file leaves the old runner as it was.
    const extra = await readRunnerMounts(this.o.dataDir, project);
    if (extra.problems.length) throw new LaunchError(400, `${MOUNTS_FILE}: ${extra.problems.join('; ')}`);

    const runners = await this.runners();
    const existing = runners.find((r) => r.project.toLowerCase() === project.toLowerCase());
    // A stopped runner of this manager's is replaced. A stopped one it did
    // not start, such as the installed runner, is started again as it was:
    // a second runner would have two writing one project's state if the
    // first came back.
    if (existing?.managed && existing.status === 'stopped') {
      await this.remove(project);
    } else if (existing?.status === 'stopped' && existing.container) {
      await this.o.docker.start(existing.container);
      this.o.registry.starting(project);
      return { ...existing, status: 'starting' };
    } else if (existing?.status === 'stopped') {
      throw new LaunchError(409, `${project}'s runner on port ${existing.port} is stopped, and was not started from here. Start it where it was started.`);
    } else if (existing?.status === 'unreachable') {
      throw new LaunchError(409, `${project} has a runner on port ${existing.port} that is not answering. Start that one again instead.`);
    } else if (existing) {
      throw new LaunchError(409, `${project} already has a runner, on port ${existing.port}.`);
    }
    const others = runners.filter((r) => r !== existing);
    const used = others.map((r) => r.port);
    const port = preferredPort !== undefined && this.inRange(preferredPort) && !used.includes(preferredPort)
      ? preferredPort
      : freePort(used, this.o.ports.from, this.o.ports.to);
    if (port === null) throw new LaunchError(503, `No free port between ${this.o.ports.from} and ${this.o.ports.to}.`);

    const { hostData, network } = await this.o.docker.self(this.o.selfId, this.o.dataDir);
    // Before its folder is made below, which would count as having one.
    const seeded = await seedRunnerFolder(this.o.dataDir, project);
    if (seeded.length) console.log(`[RunnerManager] ${project}'s first runner starts with the main runner's ${seeded.join(', ')}`);
    // Made here rather than left to Docker, which would create them as root.
    for (const dir of [['runners', project], ['projects', project], ['avatars']]) {
      await mkdir(path.join(this.o.dataDir, ...dir), { recursive: true });
    }
    const settings = this.o.envFile ? parseEnvFile(await readFile(this.o.envFile, 'utf8').catch(() => '')) : {};

    const id = await this.o.docker.create(containerName(project), runnerSpec({
      project, port, image: this.o.image, hostData, network, settings, overrides: this.o.overrides,
      mounts: extra.mounts,
    }));
    await this.o.docker.start(id);
    return { project, port, status: 'starting', managed: true };
  }

  /**
   * Stop a runner's container: one this manager started, or one that reported
   * its container. The runner lets turns in progress finish and saves first.
   * The container stays, stopped, and Launch starts it again.
   */
  async stop(project: string): Promise<void> {
    const runner = (await this.runners()).find((r) => r.project.toLowerCase() === project.toLowerCase());
    if (!runner) throw new LaunchError(404, `No runner is running ${project}.`);
    if (!runner.container) {
      throw new LaunchError(409, `${project}'s runner is not in a container this manager can reach. Stop it where it was started.`);
    }
    if (runner.status === 'stopped') return;
    await this.o.docker.stop(runner.container);
    this.o.registry.goodbye(project);
  }

  /**
   * Run once as the manager starts. Every runner left running on an older
   * image is replaced by one on the current image, on the same port, so
   * pulling a new version updates every project. One on a port outside
   * RUNNER_PORTS, as after the range changes, moves into it. And on an installation
   * that had a single main runner, the project it last had open is started if
   * it has no runner of its own yet, so the team carries on by itself.
   *
   * Returns what was done, for the log. Nothing here stops the manager
   * starting: a runner that fails is left for someone to start by hand.
   */
  private inRange(port: number): boolean {
    return port >= this.o.ports.from && port <= this.o.ports.to;
  }

  async atStartup(): Promise<string[]> {
    const done: string[] = [];
    const containers = await this.o.docker.runners();
    const current = await this.o.docker.imageId(this.o.image).catch(() => null);
    for (const c of containers) {
      if (!c.running) continue;
      const oldImage = Boolean(current && c.image && c.image !== current);
      const moved = !this.inRange(c.port);
      if (!oldImage && !moved) continue;
      try {
        await this.remove(c.project);
        const r = await this.launch(c.project, c.port);
        done.push(moved
          ? `moved ${c.project}'s runner from port ${c.port} to ${r.port}, in RUNNER_PORTS`
          : `replaced ${c.project}'s runner with one on the current image`);
      } catch (err) {
        done.push(`could not replace ${c.project}'s runner: ${(err as Error).message}`);
      }
    }
    // A runner stopped on purpose keeps its container, so it is not started here.
    const active = await this.o.activeProject?.().catch(() => null);
    if (active && !containers.some((c) => c.project.toLowerCase() === active.toLowerCase())) {
      await this.launch(active).then(
        (r) => done.push(`started ${active}, the project last open, on port ${r.port}`),
        (err: Error) => done.push(`could not start ${active}: ${err.message}`));
    }
    return done;
  }

  /** Stop and remove a runner this manager started. Its data folder stays. */
  async remove(project: string): Promise<void> {
    const container = (await this.o.docker.runners()).find((c) => c.project.toLowerCase() === project.toLowerCase());
    if (!container) throw new LaunchError(404, `No runner this manager started is running ${project}.`);
    await this.o.docker.remove(container.id);
    this.o.registry.forget(project);
  }
}
