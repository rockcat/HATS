// Which project the runner opens when it starts.
//
//   GET /api/project/startup   → { id, canRestart }
//   PUT /api/project/startup   ← { id }  → { id, restarting }
//
// It is the Project Server's active project, or with no Project Server the
// one in last-project.json. A runner with a runner manager never switches
// project while running (another runner might hold the new one), so setting
// another project restarts it instead: in a container Docker brings it
// straight back, now on the new project. Out of one, it says to restart it.

import type { IncomingMessage, ServerResponse } from 'http';
import { writeFile } from 'fs/promises';
import * as path from 'path';
import { log } from '../../../packages/core/src/logger.js';
import type { ProjectServerClient } from '../../../packages/clients/src/project-server-client.js';

export interface StartupProjectDeps {
  projectServer: Pick<ProjectServerClient, 'getActive' | 'setActive'> | null;
  projectsRoot(): string | null;
  currentProjectId(): string;
  /** True on a runner kept to one project, which always starts on that one. */
  locked(): boolean;
  /** Restart this runner, or null when nothing would start it again. */
  restart: (() => void) | null;
  isAdmin(req: IncomingMessage): boolean;
  json(res: ServerResponse, status: number, body: unknown): void;
  readBody(req: IncomingMessage): Promise<string>;
}

/**
 * Remember `id` as the project to start with. False if the Project Server
 * does not have it, in which case nothing is changed.
 */
export async function rememberStartupProject(
  id: string, deps: Pick<StartupProjectDeps, 'projectServer' | 'projectsRoot'>,
): Promise<boolean> {
  if (deps.projectServer && !(await deps.projectServer.setActive(id))) return false;
  const root = deps.projectsRoot();
  if (root) await writeFile(path.join(root, 'last-project.json'), JSON.stringify({ id }), 'utf-8').catch(() => {});
  return true;
}

export class StartupProjectRouter {
  constructor(private readonly deps: StartupProjectDeps) {}

  async handleRoutes(pathname: string, method: string, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    // Written as route-inventory.ts reads them, so the API document test sees both.
    if (pathname === '/api/project/startup' && method === 'GET') {
      const active = this.deps.projectServer ? await this.deps.projectServer.getActive().catch(() => null) : null;
      this.deps.json(res, 200, { id: active?.activeProjectId ?? this.deps.currentProjectId(), canRestart: this.deps.restart !== null });
      return true;
    }
    if (pathname === '/api/project/startup' && method === 'PUT') {
      await this.put(req, res);
      return true;
    }
    return false;
  }

  private async put(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const { json } = this.deps;
    if (!this.deps.isAdmin(req)) { json(res, 403, { error: 'Only an admin can choose the project this runner starts with' }); return; }
    if (this.deps.locked()) { json(res, 409, { error: 'This runner is kept to its own project. Choose on the main runner, the one on port 3001.' }); return; }

    const { id } = JSON.parse(await this.deps.readBody(req)) as { id?: string };
    if (!id?.trim()) { json(res, 400, { error: 'id is required' }); return; }
    if (!(await rememberStartupProject(id, this.deps))) { json(res, 404, { error: `No project "${id}"` }); return; }

    const restarting = id !== this.deps.currentProjectId() && this.deps.restart !== null;
    log.info(`[Project] "${id}" is now the project this runner starts with${restarting ? '; restarting' : ''}`);
    json(res, 200, { id, restarting });
    // After the answer has gone, so the dashboard knows to wait for it.
    if (restarting) setTimeout(() => this.deps.restart?.(), 300);
  }
}
