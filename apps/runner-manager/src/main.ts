/**
 * HATS runner manager, and the launcher.
 *
 * Knows every team runner, so the dashboard's project switcher can open the
 * runner for another project, and starts a runner for a project that has
 * none. Its page, the launcher, is where an installation starts: every
 * project, with buttons to start, stop and open its runner, make a new one
 * or bring one in. Several runners share one set of services: this one, the auth
 * service, the Agent Template Library, the Project Server and Speech.
 *
 * Launching needs the Docker socket mounted. Without it the manager still
 * lists runners; it just cannot start them.
 *
 * Start it with `npm run runner-manager`.
 */

import { existsSync } from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { metaRoutes, runnerGate, runnerToken, startService } from '../../../packages/service-kit/src/index.js';
import { runtimeDir } from '../../../packages/core/src/runtime-dir.js';
import { remoteAuthenticator } from '../../../packages/auth/src/authenticator.js';
import { Docker } from './docker.js';
import { Registry } from './registry.js';
import { RunnerManager } from './manager.js';
import { runnerRoutes } from './routes.js';
import { launcherRoutes } from './launcher-routes.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(HERE, '..', 'public');
/** The dashboard's, beside this app in the source and in the runner image. The launcher borrows a few of its modules. */
const WEB_DIR = path.join(HERE, '..', '..', 'web');

const env = process.env;
const [portFrom, portTo] = (env['RUNNER_PORTS'] ?? '4100-4199').split('-').map(Number);

const config = {
  name: 'RunnerManager',
  version: '1.0.0',
  port: Number(env['RUNNER_MANAGER_PORT'] ?? 4000),
  /** Where people open the launcher: compose publishes this service on 4000. */
  publicPort: Number(env['HATS_LAUNCHER_PORT'] || env['RUNNER_MANAGER_PORT'] || 4000),
  socket: env['DOCKER_SOCKET'] ?? '/var/run/docker.sock',
  image: env['RUNNER_IMAGE'] ?? 'ghcr.io/rockcat/hats/runner:latest',
  projectServerUrl: env['PROJECT_SERVER_URL'] ?? 'http://localhost:4002',
  agentLibraryUrl: env['AGENT_LIBRARY_URL'] || null,
  authServiceUrl: env['AUTH_SERVICE_URL'] || null,
} as const;

/**
 * What every launched runner is told, whatever the .env says: where the
 * services are, and where to report in. Taken from this service's own
 * settings, which compose gives it.
 */
const OVERRIDE_KEYS = [
  'AGENT_LIBRARY_URL', 'PROJECT_SERVER_URL', 'SPEECH_SERVICE_URL', 'AUTH_SERVICE_URL',
  'RUNNER_MANAGER_URL', 'OLLAMA_BASE_URL', 'LM_STUDIO_BASE_URL', 'ANALYTICS_MCP_URL',
];

async function listProjects(): Promise<Array<{ id: string; name: string }>> {
  const res = await fetch(`${config.projectServerUrl.replace(/\/$/, '')}/api/v1/projects`, { signal: AbortSignal.timeout(5_000) });
  if (!res.ok) return [];
  const body = await res.json() as { projects?: Array<{ id: string; name?: string }> };
  return (body.projects ?? []).map((p) => ({ id: p.id, name: p.name ?? p.id }));
}

/** A little over a runner's heartbeat, 30 seconds. */
const STARTUP_CHECK_MS = 35_000;

/**
 * The project the installation last had open, or null. Asked a few times:
 * the Project Server may still be starting alongside this service.
 */
async function activeProject(): Promise<string | null> {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const res = await fetch(`${config.projectServerUrl.replace(/\/$/, '')}/api/v1/active`, { signal: AbortSignal.timeout(5_000) });
      if (res.ok) return ((await res.json()) as { activeProjectId?: string | null }).activeProjectId ?? null;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 3_000));
  }
  return null;
}

async function main(): Promise<void> {
  const registry = new Registry();
  const manager = new RunnerManager({
    docker: new Docker(config.socket),
    registry,
    selfId: env['HOSTNAME'] ?? '',
    dataDir: runtimeDir(),
    image: config.image,
    ports: { from: portFrom ?? 4100, to: portTo ?? 4199 },
    envFile: env['HATS_ENV_FILE'] || null,
    overrides: Object.fromEntries(OVERRIDE_KEYS.flatMap((k) => (env[k] ? [[k, env[k]!]] : []))),
    listProjects,
    activeProject,
  });

  if (!config.authServiceUrl) {
    console.warn(`[${config.name}] no AUTH_SERVICE_URL: nobody can be signed in, so runners are not listed or started`);
  }

  const auth = config.authServiceUrl ? remoteAuthenticator(config.authServiceUrl) : null;
  await startService({
    name: config.name,
    port: config.port,
    publicDir: PUBLIC_DIR,
    mounts: [
      { prefix: '/web/', dir: path.join(WEB_DIR, 'modules') },
      { prefix: '/web-assets/', dir: path.join(WEB_DIR, 'assets') },
    ],
    routes: [
      ...metaRoutes({
        base: '/api/v1',
        health: () => ({ service: 'runner-manager', version: config.version, docker: existsSync(config.socket) }),
      }),
      ...runnerRoutes({
        manager,
        registry,
        auth,
        canLaunch: () => existsSync(config.socket),
        isRunner: runnerGate(runnerToken()),
        launcherPort: config.publicPort,
      }),
      ...launcherRoutes({
        manager, auth,
        authServiceUrl: config.authServiceUrl,
        projectServerUrl: config.projectServerUrl,
        agentLibraryUrl: config.agentLibraryUrl,
        dataDir: runtimeDir(),
        publicPort: config.publicPort,
      }),
    ],
    banner: [
      `runner image: ${config.image}`,
      `docker:       ${existsSync(config.socket) ? config.socket : 'not mounted — listing only'}`,
      `ports:        ${portFrom}-${portTo}`,
      `launcher:     port ${config.publicPort} on this machine`,
    ],
  });

  // After every runner has had time to report in, so one running outside
  // Docker, from a source checkout say, is known and not started twice.
  if (existsSync(config.socket)) {
    setTimeout(() => {
      manager.atStartup()
        .then((done) => { for (const line of done) console.log(`[${config.name}] ${line}`); })
        .catch((err: Error) => console.warn(`[${config.name}] could not check the runners: ${err.message}`));
    }, STARTUP_CHECK_MS);
  }
}

main().catch((err) => {
  console.error('[RunnerManager] failed to start:', err);
  process.exit(1);
});
