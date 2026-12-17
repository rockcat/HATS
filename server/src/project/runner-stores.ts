// A project's own credentials and scheduled actions, where its runner reads them.
//
// With a runner manager each project runs on a runner of its own, whose data
// directory is runners/<project>/ inside the installation's. Those files live
// there, not beside the main runner's, so an import done on the main runner
// writes them there: otherwise the project's runner starts without them.

import { mkdir, readFile, writeFile } from 'fs/promises';
import * as path from 'path';
import type { AgentSecrets } from '../api/agent-store.js';
import { ScheduledActionStore } from '../api/scheduled-action-store.js';
import type { TransferDeps } from './project-transfer.js';

/** The folder a managed runner keeps its projects' shared files in. Pure. */
export const runnerProjectsDir = (dataRoot: string, projectId: string): string =>
  path.join(dataRoot, 'runners', projectId, 'projects');

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

/** The stores an import writes a project's credentials and actions to, on its own runner. */
export async function runnerStoresFor(dataRoot: string, projectId: string): Promise<Pick<TransferDeps, 'secrets' | 'actions'>> {
  const dir = runnerProjectsDir(dataRoot, projectId);
  await mkdir(dir, { recursive: true });

  const secretsFile = path.join(dir, 'agent-credentials.json');
  const secrets = await readJson<Record<string, AgentSecrets>>(secretsFile, {});
  const actions = new ScheduledActionStore(path.join(dir, 'scheduled-actions.json'));
  await actions.load();

  return {
    secrets: {
      get: (id) => structuredClone(secrets[id] ?? {}),
      set: async (id, value) => {
        secrets[id] = structuredClone(value);
        await writeFile(secretsFile, JSON.stringify(secrets, null, 2), 'utf-8');
      },
    },
    actions,
  };
}
