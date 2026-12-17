import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import * as path from 'path';
import type { IncomingMessage, ServerResponse } from 'http';
import { StartupProjectRouter, type StartupProjectDeps } from './startup-project-router.js';

let dirs: string[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

/** The main runner on "paige", with a Project Server that has paige and precis. */
async function runner(opts: { admin?: boolean; locked?: boolean; restart?: boolean } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'hats-startup-'));
  dirs.push(root);
  let active = 'paige';
  const restart = vi.fn();
  const replies: { status: number; body: Record<string, unknown> }[] = [];
  const deps: StartupProjectDeps = {
    projectServer: {
      getActive: async () => ({ activeProjectId: active, project: null }),
      setActive: async (id) => {
        if (!['paige', 'precis'].includes(id)) return undefined;
        active = id;
        return { project: { id } as never };
      },
    },
    projectsRoot: () => root,
    currentProjectId: () => 'paige',
    locked: () => opts.locked ?? false,
    restart: opts.restart === false ? null : restart,
    isAdmin: () => opts.admin ?? true,
    json: (_res, status, body) => { replies.push({ status, body: body as Record<string, unknown> }); },
    readBody: async (req) => (req as unknown as { text: string }).text,
  };
  const router = new StartupProjectRouter(deps);
  const put = (id: string) => router.handleRoutes('/api/project/startup', 'PUT',
    { text: JSON.stringify({ id }) } as unknown as IncomingMessage, {} as ServerResponse);
  return { root, restart, replies, put, active: () => active, router };
}

describe('choosing the project the runner starts with', () => {
  it('makes it the active project, and restarts onto it', async () => {
    vi.useFakeTimers();
    const r = await runner();
    await r.put('precis');
    expect(r.replies.at(-1)).toEqual({ status: 200, body: { id: 'precis', restarting: true } });
    expect(r.active()).toBe('precis');
    expect(JSON.parse(await readFile(path.join(r.root, 'last-project.json'), 'utf8'))).toEqual({ id: 'precis' });
    expect(r.restart).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(r.restart).toHaveBeenCalledOnce();
  });

  it('does not restart for the project it already has', async () => {
    vi.useFakeTimers();
    const r = await runner();
    await r.put('paige');
    expect(r.replies.at(-1)?.body).toEqual({ id: 'paige', restarting: false });
    vi.advanceTimersByTime(1000);
    expect(r.restart).not.toHaveBeenCalled();
  });

  it('says so when nothing would start it again', async () => {
    const r = await runner({ restart: false });
    await r.put('precis');
    expect(r.replies.at(-1)?.body).toEqual({ id: 'precis', restarting: false });
  });

  it('refuses a project that does not exist, and changes nothing', async () => {
    const r = await runner();
    await r.put('nope');
    expect(r.replies.at(-1)?.status).toBe(404);
    expect(r.active()).toBe('paige');
  });

  it('is for admins, on a runner not kept to its own project', async () => {
    expect((await (async () => { const r = await runner({ admin: false }); await r.put('precis'); return r.replies.at(-1)?.status; })())).toBe(403);
    const locked = await runner({ locked: true });
    await locked.put('precis');
    expect(locked.replies.at(-1)?.status).toBe(409);
    expect(locked.active()).toBe('paige');
  });

  it('tells the dashboard which project it is, and whether it can restart', async () => {
    const r = await runner();
    await r.router.handleRoutes('/api/project/startup', 'GET', {} as IncomingMessage, {} as ServerResponse);
    expect(r.replies.at(-1)?.body).toEqual({ id: 'paige', canRestart: true });
  });
});
