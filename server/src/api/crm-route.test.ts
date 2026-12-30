import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http, { type Server } from 'http';
import type { AddressInfo } from 'net';
import { handleCrmRoute, type CrmRouteDeps } from './crm-route.js';

const LAUNCH = { command: 'node', entry: '/opt/agent-crm/src/server.ts', env: { CRM_DB_PATH: '/p/crm.db' } };

// The CRM web server: says what it was asked.
let crm: Server;
let crmUrl = '';
// The runner: only the CRM route, with deps each test sets.
let runner: Server;
let runnerUrl = '';
let deps: CrmRouteDeps;

const listen = (server: Server) => new Promise<string>((resolve) =>
  server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));

beforeAll(async () => {
  crm = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ method: req.method, path: req.url, body }));
    });
  });
  crmUrl = await listen(crm);
  runner = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!(await handleCrmRoute(url.pathname, url.search, req, res, deps))) { res.writeHead(418); res.end(); }
  });
  runnerUrl = await listen(runner);
});
afterAll(() => { crm.close(); runner.close(); });

const signedIn = (launch: typeof LAUNCH | null = LAUNCH, url = async () => crmUrl): CrmRouteDeps =>
  ({ signedIn: async () => true, launch: () => launch, url, runnerPort: 4100 });
const get = (p: string, init?: RequestInit) => fetch(`${runnerUrl}${p}`, { redirect: 'manual', ...init });

describe('handleCrmRoute', () => {
  it('passes the CRM its own paths, with the query and body', async () => {
    deps = signedIn();
    expect(await get('/crm/api/contacts?q=ann').then(r => r.json())).toEqual({ method: 'GET', path: '/api/contacts?q=ann', body: '' });
    const put = await get('/crm/api/contacts/4', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"name":"Ann"}' });
    expect(await put.json()).toEqual({ method: 'PUT', path: '/api/contacts/4', body: '{"name":"Ann"}' });
    expect((await get('/crm/').then(r => r.json())).path).toBe('/');
  });

  it('adds the slash the CRM\'s relative addresses need', async () => {
    deps = signedIn();
    const res = await get('/crm');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/crm/');
  });

  it('sends someone not signed in to the dashboard', async () => {
    deps = { ...signedIn(), signedIn: async () => false };
    const res = await get('/crm/api/contacts');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/');
  });

  it('says so when the project has the CRM off', async () => {
    deps = signedIn(null);
    const res = await get('/crm/');
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('not turned on for this project');
  });

  it('says why when the CRM will not start', async () => {
    deps = signedIn(LAUNCH, async () => { throw new Error('it stopped with code 1: <no db>'); });
    const res = await get('/crm/');
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('it stopped with code 1: &lt;no db&gt;');
  });

  it('leaves other paths alone', async () => {
    deps = signedIn();
    expect((await get('/crmx')).status).toBe(418);
    expect((await get('/api/crm')).status).toBe(418);
  });
});
