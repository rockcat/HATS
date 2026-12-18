// ── The launcher's own API ───────────────────────────────────────────────────
//
// The launcher is the page at the installation's address (port 3001) that
// lists every project and starts, stops and opens their runners. It needs no
// runner to be up, so it is where an installation starts, and where projects
// are made and brought in.
//
//   POST /api/auth/login | /api/auth/logout, GET /api/auth/me
//                         signing in, answered by the auth service. The
//                         cookie it sets is good on every runner's port too.
//   POST /api/v1/projects  a new, empty project: { name }       admin only
//   POST /api/projects/import[?as=<id>]
//                         a project exported from a runner, as a zip body
//                                                               admin only
//   GET  /api/projects/:id/export[?credentials=true]
//                         a project as a zip, while its runner is stopped:
//                         a running one exports from its own dashboard,
//                         which saves first                     admin only
//
// Export and import are the runner's own code, run here: the manager runs
// from the runner's image.

import type { IncomingMessage, ServerResponse } from 'http';
import * as path from 'path';
import { badRequest, fail, get, json, post, readJsonBody, type Route } from '../../../packages/service-kit/src/index.js';
import type { Authenticator } from '../../../packages/auth/src/authenticator.js';
import type { Session } from '../../../packages/auth/src/session-store.js';
import { forwardRequest } from '../../../packages/auth/src/auth-proxy.js';
import { ProjectServerClient } from '../../../packages/clients/src/project-server-client.js';
import { AgentLibraryClient } from '../../../packages/clients/src/agent-library-client.js';
import { ProjectTransferRouter } from '../../../server/src/api/project-transfer-router.js';
import { runnerStoresFor } from '../../../server/src/project/runner-stores.js';
import type { TransferDeps } from '../../../server/src/project/project-transfer.js';
import type { RunnerManager } from './manager.js';

/** Long enough for a large definition or template; these are local services. */
const SERVICE_TIMEOUT_MS = 30_000;
/** A project with its outputs and databases can be large, but not this large. */
export const MAX_IMPORT_BYTES = 1024 * 1024 * 1024;

export interface LauncherDeps {
  manager: Pick<RunnerManager, 'runners'>;
  auth: Authenticator | null;
  authServiceUrl: string | null;
  projectServerUrl: string;
  agentLibraryUrl: string | null;
  /** The installation's data folder, as this service sees it. */
  dataDir: string;
  /** The port people reach the launcher on, for links the auth service makes. */
  publicPort: number;
}

/** Everything export and import need. Every project's credentials are on its own runner. */
export function launcherTransfer(d: Pick<LauncherDeps, 'projectServerUrl' | 'agentLibraryUrl' | 'dataDir'>): TransferDeps | null {
  if (!d.agentLibraryUrl) return null;
  const unused = () => { throw new Error('Every project keeps its credentials on its own runner'); };
  return {
    projectsRoot: path.join(d.dataDir, 'projects'),
    dataRoot: d.dataDir,
    projectServer: new ProjectServerClient(d.projectServerUrl, SERVICE_TIMEOUT_MS),
    library: new AgentLibraryClient(d.agentLibraryUrl, SERVICE_TIMEOUT_MS),
    secrets: { get: unused, set: unused },
    actions: { get: unused, addIfMissing: unused },
    runnerStoresFor: (id) => runnerStoresFor(d.dataDir, id),
  };
}

async function readBuffer(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buf.length;
    if (size > MAX_IMPORT_BYTES) throw new Error('The file is too large to import');
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export function launcherRoutes(d: LauncherDeps): Route[] {
  const signIn = (pathname: string) => async ({ req, res }: { req: IncomingMessage; res: ServerResponse }) => {
    if (!d.authServiceUrl) { fail(res, 503, 'There is no sign-in service: set AUTH_SERVICE_URL'); return; }
    await forwardRequest(`${d.authServiceUrl.replace(/\/$/, '')}${pathname}`, req, res, d.publicPort, 'The sign-in service');
  };

  const admin = async (req: IncomingMessage, res: ServerResponse): Promise<Session | null> => {
    const session = d.auth ? await d.auth.authenticate(req) : null;
    if (!session) { fail(res, 401, 'Not signed in'); return null; }
    if (session.role !== 'admin') { fail(res, 403, 'Only an admin can do this'); return null; }
    return session;
  };

  const transfer = new ProjectTransferRouter({
    getTransfer: () => launcherTransfer(d),
    // No project is open here, so there is nothing in memory to save first.
    getProjectId: () => '',
    saveCurrentState: async () => {},
    // A runner reads the library when it starts.
    reloadAgents: async () => {},
    importRefusal: () => null,
    // Checked before the router is asked.
    isAdmin: () => true,
    json,
    readBodyBuffer: readBuffer,
  });

  const moving = async ({ req, res, url }: { req: IncomingMessage; res: ServerResponse; url: URL }) => {
    if (!(await admin(req, res))) return;
    const exporting = /^\/api\/projects\/([^/]+)\/export$/.exec(url.pathname);
    if (exporting) {
      const id = decodeURIComponent(exporting[1]!).toLowerCase();
      const runner = (await d.manager.runners()).find((r) => r.project.toLowerCase() === id);
      if (runner && runner.status !== 'stopped') {
        fail(res, 409, 'Its runner is running. Export it from its own dashboard, which saves it first, or stop it here.');
        return;
      }
    }
    try {
      await transfer.handleRoutes(url.pathname, req.method ?? 'GET', url, req, res);
    } catch (err) {
      if (!res.headersSent) fail(res, 400, (err as Error).message);
    }
  };

  return [
    post('/api/auth/login', signIn('/api/auth/login')),
    post('/api/auth/logout', signIn('/api/auth/logout')),
    get('/api/auth/me', signIn('/api/auth/me')),

    post('/api/v1/projects', async ({ req, res }) => {
      if (!(await admin(req, res))) return;
      const body = await readJsonBody<{ name?: string }>(req);
      const name = body?.name?.trim();
      if (!name) { badRequest(res, 'A name is required'); return; }
      const upstream = await fetch(`${d.projectServerUrl.replace(/\/$/, '')}/api/v1/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
        signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS),
      }).catch(() => null);
      if (!upstream) { fail(res, 503, 'The Project Server is not answering'); return; }
      json(res, upstream.status, await upstream.json().catch(() => ({})));
    }),

    post('/api/projects/import', moving),
    get('/api/projects/:id/export', moving),
  ];
}
