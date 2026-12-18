// Which project a runner opens when it starts, when nothing fixes one.
//
// It is the Project Server's active project, or with no Project Server the
// one in last-project.json. A runner on its own switches between projects and
// remembers the last; the runner manager starts the one last open when the
// installation moves to a runner per project.

import { writeFile } from 'fs/promises';
import * as path from 'path';
import type { ProjectServerClient } from '../../../packages/clients/src/project-server-client.js';

export interface StartupProjectDeps {
  projectServer: Pick<ProjectServerClient, 'setActive'> | null;
  projectsRoot(): string | null;
}

/**
 * Remember `id` as the project to start with. False if the Project Server
 * does not have it, in which case nothing is changed.
 */
export async function rememberStartupProject(id: string, deps: StartupProjectDeps): Promise<boolean> {
  if (deps.projectServer && !(await deps.projectServer.setActive(id))) return false;
  const root = deps.projectsRoot();
  if (root) await writeFile(path.join(root, 'last-project.json'), JSON.stringify({ id }), 'utf-8').catch(() => {});
  return true;
}
