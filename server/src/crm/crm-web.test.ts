import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { CrmWeb, crmWebLaunch, parseCrmUrl, webEntryFor } from './crm-web.js';

// Stands in for agent-crm's src/server.ts: listens where it is told, prints
// the same start-up line, and answers with what it was started with.
const FAKE_CRM = `
import http from 'node:http';
const server = http.createServer((req, res) => res.end(JSON.stringify({
  path: req.url, db: process.env.CRM_DB_PATH, secret: process.env.HATS_CRM_TEST_SECRET ?? null,
})));
server.listen(Number(process.env.CRM_PORT), process.env.CRM_HOST, () =>
  console.log('CRM running on http://' + process.env.CRM_HOST + ':' + server.address().port + ' (REST: /api/*, MCP: /mcp)'));
`;

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'crm-web-'));
  writeFileSync(path.join(dir, 'server.mjs'), FAKE_CRM);
  writeFileSync(path.join(dir, 'broken.mjs'), 'console.error("no database"); process.exit(3);');
});

const launch = (db: string, script = 'server.mjs') =>
  ({ command: process.execPath, entry: path.join(dir, script), env: { CRM_DB_PATH: db } });

describe('parseCrmUrl', () => {
  it('reads the address from the start-up line', () => {
    expect(parseCrmUrl('CRM running on http://127.0.0.1:41234 (REST: /api/*, MCP: /mcp)\n')).toBe('http://127.0.0.1:41234');
    expect(parseCrmUrl('CRM running on http://[::1]:3873/ (REST')).toBe('http://[::1]:3873');
  });
  it('is null until the line arrives', () => {
    expect(parseCrmUrl('Migrating crm.db')).toBeNull();
  });
});

describe('webEntryFor', () => {
  it('is server.ts beside the stdio entry', () => {
    expect(webEntryFor('/opt/agent-crm/src/stdio.ts')).toBe('/opt/agent-crm/src/server.ts');
    expect(webEntryFor('C:\\crm\\src\\stdio.ts')).toBe('C:\\crm\\src\\server.ts');
  });
});

describe('crmWebLaunch', () => {
  const config = {
    transport: 'stdio' as const, command: 'node',
    args: ['${CRM_SERVER:-/opt/agent-crm/src/stdio.ts}'], env: { CRM_DB_PATH: '/data/projects/paige/crm.db' },
  };
  it('runs the image copy, with the project database', () => {
    expect(crmWebLaunch(config, {})).toEqual({
      command: 'node', entry: '/opt/agent-crm/src/server.ts', env: { CRM_DB_PATH: '/data/projects/paige/crm.db' },
    });
  });
  it('or the copy CRM_SERVER names', () => {
    expect(crmWebLaunch(config, { CRM_SERVER: 'C:/crm/src/stdio.ts' })?.entry).toBe('C:/crm/src/server.ts');
  });
  it('is null for a CRM reached over HTTP', () => {
    expect(crmWebLaunch({ transport: 'http', url: 'http://localhost:3873/mcp' }, {})).toBeNull();
  });
});

describe('CrmWeb', () => {
  const crm = new CrmWeb(10_000);
  afterEach(() => { crm.stop(); delete process.env['HATS_CRM_TEST_SECRET']; });

  it('starts the server on 127.0.0.1, against the project database', async () => {
    const url = await crm.url(launch('/p/a/crm.db'));
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const body = await fetch(`${url}/api/contacts`).then(r => r.json());
    expect(body).toMatchObject({ path: '/api/contacts', db: '/p/a/crm.db' });
  });

  it('keeps one server while the launch is the same', async () => {
    const first = await crm.url(launch('/p/a/crm.db'));
    expect(await crm.url(launch('/p/a/crm.db'))).toBe(first);
  });

  it('restarts for another project', async () => {
    const first = await crm.url(launch('/p/a/crm.db'));
    const second = await crm.url(launch('/p/b/crm.db'));
    expect((await fetch(second).then(r => r.json())).db).toBe('/p/b/crm.db');
    await expect(fetch(first)).rejects.toThrow();
  });

  it('does not pass on the runner\'s secrets', async () => {
    process.env['HATS_CRM_TEST_SECRET'] = 'sk-test';
    const url = await crm.url(launch('/p/a/crm.db'));
    expect((await fetch(url).then(r => r.json())).secret).toBeNull();
  });

  it('says why when the server will not start, and tries again next time', async () => {
    await expect(crm.url(launch('/p/a/crm.db', 'broken.mjs'))).rejects.toThrow('it stopped with code 3: no database');
    await expect(crm.url(launch('/p/a/crm.db'))).resolves.toMatch(/^http:/);
  });

  it('stops the server', async () => {
    const url = await crm.url(launch('/p/a/crm.db'));
    crm.stop();
    await new Promise(r => setTimeout(r, 200));
    await expect(fetch(url)).rejects.toThrow();
  });
});
