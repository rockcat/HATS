// ── /crm/: the project's CRM, in the browser ────────────────────────────────
//
// A page, not an API: the browser opens it from the dashboard's menu, and the
// sign-in cookie goes along. Everything under /crm/ is passed to the project's
// CRM web server (see crm/crm-web.ts) with the prefix taken off; the CRM's
// pages use relative addresses, so they work under it.

import type { IncomingMessage, ServerResponse } from 'http';
import { forwardRequest } from '../../../packages/auth/src/auth-proxy.js';
import type { CrmWebLaunch } from '../crm/crm-web.js';

export interface CrmRouteDeps {
  /** Whether the request carries a valid sign-in. */
  signedIn(req: IncomingMessage): Promise<boolean>;
  /** How to start this project's CRM web server, or null when its CRM is off. */
  launch(): CrmWebLaunch | null;
  /** The running server's address, starting it if need be. */
  url(launch: CrmWebLaunch): Promise<string>;
  runnerPort: number;
}

/** Answer a request for /crm or anything under it. False for any other path. */
export async function handleCrmRoute(
  pathname: string, search: string, req: IncomingMessage, res: ServerResponse, deps: CrmRouteDeps,
): Promise<boolean> {
  if (pathname !== '/crm' && !pathname.startsWith('/crm/')) return false;
  // Not signed in: the dashboard asks, and links back here.
  if (!(await deps.signedIn(req))) { redirect(res, '/'); return true; }
  // The CRM's relative addresses need the trailing slash.
  if (pathname === '/crm') { redirect(res, `/crm/${search}`); return true; }

  const launch = deps.launch();
  if (!launch) {
    page(res, 404, 'The CRM is not turned on for this project. Turn it on under MCP Servers in the dashboard.');
    return true;
  }
  let base: string;
  try { base = await deps.url(launch); }
  catch (err) { page(res, 503, `The CRM would not start: ${(err as Error).message}`); return true; }
  await forwardRequest(`${base}${pathname.slice('/crm'.length)}${search}`, req, res, deps.runnerPort, 'The CRM');
  return true;
}

function redirect(res: ServerResponse, location: string): void {
  res.writeHead(302, { Location: location });
  res.end();
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function page(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><meta charset="utf-8"><title>CRM</title>`
    + `<p>${escapeHtml(message)}</p><p><a href="/">Back to the dashboard</a></p>`);
}
