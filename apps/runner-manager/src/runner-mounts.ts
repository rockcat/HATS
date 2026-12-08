// ── Extra folders for one project's runner ───────────────────────────────────
//
// Some MCP servers have to run from a checkout on this machine, with
// credentials kept on it: a local admin server reading a product's database,
// say. A launched runner sees only its own data, so anything more is mounted,
// for that project alone, from <data>/config/runner-mounts.json:
//
//   {
//     "precis": [
//       { "source": "F:/workspace/publishing-services", "target": "/mnt/publishing-services" },
//       { "source": "precis-admin-node-modules", "target": "/mnt/publishing-services/node_modules" },
//       { "source": "C:/Users/me/.aws", "target": "/root/.aws" }
//     ]
//   }
//
// A source is a folder on the host or a Docker volume's name. Every mount is
// read-only: a runner may read what it is given, never change it. The file is
// read at each launch, so a change takes effect when the runner is next started.

import { readFile } from 'fs/promises';
import path from 'path';

export const MOUNTS_FILE = path.join('config', 'runner-mounts.json');

export interface RunnerMount {
  /** A host folder (F:/work/app, /home/me/app) or a Docker volume's name. */
  source: string;
  /** Where it appears inside the runner. */
  target: string;
}

/** Inside the runner these belong to it; a mount there could hide or replace them. */
const RESERVED = ['/app', '/usr', '/bin', '/sbin', '/lib', '/etc', '/proc', '/sys', '/dev'];

/** Why a mount will not do, or null. Pure. */
export function mountProblem(m: Partial<RunnerMount>): string | null {
  const source = m.source?.trim() ?? '';
  const target = m.target?.trim() ?? '';
  if (!source || !target) return 'each mount needs a source and a target';
  if (!target.startsWith('/') || target.includes(':') || target.split('/').includes('..')) {
    return `target ${target} must be an absolute path inside the runner, without : or ..`;
  }
  if (target === '/' || RESERVED.some(r => target === r || target.startsWith(`${r}/`))) {
    return `target ${target} is one the runner needs for itself`;
  }
  if (source.includes(',')) return `source ${source} cannot contain a comma`;
  return null;
}

/** One project's mounts from the file's text, matched without regard to case. Pure. */
export function mountsFor(text: string, project: string): { mounts: RunnerMount[]; problems: string[] } {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return { mounts: [], problems: [`${MOUNTS_FILE} is not valid JSON`] }; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { mounts: [], problems: [`${MOUNTS_FILE} must be an object of project → mounts`] };
  }
  const key = Object.keys(parsed).find(k => k.toLowerCase() === project.toLowerCase());
  const list = key ? (parsed as Record<string, unknown>)[key] : [];
  if (!Array.isArray(list)) return { mounts: [], problems: [`${project}'s mounts must be a list`] };

  const mounts: RunnerMount[] = [];
  const problems: string[] = [];
  for (const m of list as Partial<RunnerMount>[]) {
    const problem = mountProblem(m ?? {});
    if (problem) problems.push(problem);
    else mounts.push({ source: m.source!.trim(), target: m.target!.trim().replace(/\/+$/, '') });
  }
  return { mounts, problems };
}

/** Docker bind strings for these mounts, all read-only. Pure. */
export const mountBinds = (mounts: RunnerMount[]): string[] =>
  mounts.map(m => `${m.source.replace(/[/\\]+$/, '')}:${m.target}:ro`);

/** A project's mounts from the data folder's file; none when there is no file. */
export async function readRunnerMounts(dataDir: string, project: string): Promise<{ mounts: RunnerMount[]; problems: string[] }> {
  const text = await readFile(path.join(dataDir, MOUNTS_FILE), 'utf8').catch(() => null);
  return text === null ? { mounts: [], problems: [] } : mountsFor(text, project);
}
