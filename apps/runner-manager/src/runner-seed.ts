// ── A project's first runner of its own ──────────────────────────────────────
//
// Installations used to run one main runner over the whole data folder, and
// it kept its settings, MCP catalogue, Google sign-ins, agents' credentials
// and scheduled actions at the top of it. Every project now runs on a runner
// of its own, in runners/<project>/. The first time a project gets one, that
// folder starts as a copy of what the main runner kept, so the project carries
// on where it left off instead of starting with nothing set up.
//
// Copied once: a runner folder that exists already is never touched. The
// originals stay where they are.

import { cp, stat } from 'fs/promises';
import * as path from 'path';

/**
 * What a runner keeps for itself, relative to its data folder. Users and
 * sessions are not among them: the auth service holds those for everyone.
 */
export const RUNNER_OWN_FILES = [
  'config/mcp-catalogue.json',
  'config/mcp-discovered-tools.json',
  'config/settings.env',
  // The key settings.env's secrets are encrypted with. Without it they cannot be read.
  'config/settings.key',
  'data/google-adc.json',
  'data/google-tokens.json',
  'data/google-agent-tokens',
  'data/model-context.json',
  'data/model-pricing.json',
  'projects/agent-credentials.json',
  'projects/scheduled-actions.json',
  // MCP servers' own state, such as the email server's accounts.
  'state',
] as const;

/** A project's runner folder, inside the installation's data folder. Pure. */
export const runnerFolder = (dataDir: string, project: string): string =>
  path.join(dataDir, 'runners', project);

const exists = (p: string) => stat(p).then(() => true, () => false);

/**
 * Give `project` a runner folder seeded from the main runner's files, unless
 * it has one. Returns what was copied: empty when the folder was there, or
 * there was nothing to copy.
 */
export async function seedRunnerFolder(dataDir: string, project: string): Promise<string[]> {
  const target = runnerFolder(dataDir, project);
  if (await exists(target)) return [];
  const copied: string[] = [];
  for (const rel of RUNNER_OWN_FILES) {
    const from = path.join(dataDir, rel);
    if (!(await exists(from))) continue;
    await cp(from, path.join(target, rel), { recursive: true, errorOnExist: false, force: false });
    copied.push(rel);
  }
  return copied;
}
