// ── The CRM's own web pages, one per project ────────────────────────────────
//
// Agents reach a project's CRM over stdio, as an MCP server. People get its web
// pages: the runner starts the CRM's web server (src/server.ts, beside the
// stdio entry) against the same crm.db, the first time someone opens /crm/,
// and passes requests through. It listens on a free port on 127.0.0.1 only,
// so the runner's sign-in is the only way in.
//
// Both processes share crm.db safely: the CRM runs SQLite in WAL mode and
// waits for the write lock.

import { spawn, type ChildProcess } from 'child_process';
import { getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { interpolateArgs, type MCPServerConfig } from '../../../packages/core/src/mcp/config.js';

/** How to start one project's CRM web server. */
export interface CrmWebLaunch {
  command: string;
  /** The CRM's src/server.ts. */
  entry: string;
  /** CRM_DB_PATH, and anything else the catalogue entry sets. */
  env: Record<string, string>;
}

const START_TIMEOUT_MS = 15_000;

/** The address in the CRM's start-up line: "CRM running on http://127.0.0.1:41234 (REST: …". */
export function parseCrmUrl(output: string): string | null {
  const m = /CRM running on (https?:\/\/[^\s/]+)/.exec(output);
  return m ? m[1]! : null;
}

/** The web server sits beside the stdio entry: src/stdio.ts → src/server.ts. */
export function webEntryFor(stdioEntry: string): string {
  return stdioEntry.replace(/[^/\\]+$/, 'server.ts');
}

/**
 * The web server for the CRM the catalogue entry starts, or null when the
 * entry does not start one over stdio. `vars` fills in ${CRM_SERVER:-…}.
 */
export function crmWebLaunch(config: MCPServerConfig, vars: Record<string, string | undefined>): CrmWebLaunch | null {
  if (config.transport !== 'stdio') return null;
  const env = config.env ?? {};
  const [stdioEntry] = interpolateArgs(config.args ?? [], { ...vars, ...env });
  if (!stdioEntry) return null;
  return { command: config.command, entry: webEntryFor(stdioEntry), env };
}

/** One CRM web server at a time: the project's, started when first asked for. */
export class CrmWeb {
  private child: ChildProcess | null = null;
  private starting: Promise<string> | null = null;
  private key = '';

  constructor(private readonly startTimeoutMs = START_TIMEOUT_MS) {}

  /** The running server's address, starting it, or restarting it if the launch has changed. */
  url(launch: CrmWebLaunch): Promise<string> {
    const key = JSON.stringify(launch);
    if (this.starting && key === this.key) return this.starting;
    this.stop();
    this.key = key;
    const started = this.start(launch);
    this.starting = started;
    started.catch(() => { if (this.starting === started) this.starting = null; });
    return started;
  }

  /** Stop the server. On Windows this ends it at once; the stdio CRM still writes back the WAL when it closes. */
  stop(): void {
    const child = this.child;
    this.child = null;
    this.starting = null;
    if (child && child.exitCode === null) child.kill('SIGTERM');
  }

  private start(launch: CrmWebLaunch): Promise<string> {
    return new Promise((resolve, reject) => {
      // The same environment the MCP SDK gives a stdio server: no runner secrets.
      const child = spawn(launch.command, [launch.entry], {
        env: { ...getDefaultEnvironment(), ...launch.env, CRM_PORT: '0', CRM_HOST: '127.0.0.1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.child = child;
      let output = '';
      let errors = '';
      let settled = false;
      const settle = (err: Error | null, url?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) { if (this.child === child) this.stop(); reject(err); } else resolve(url!);
      };
      const timer = setTimeout(() => settle(new Error('it did not start in time')), this.startTimeoutMs);

      child.stdout!.on('data', (chunk: Buffer) => {
        if (settled) return;
        output += chunk.toString();
        const url = parseCrmUrl(output);
        if (url) settle(null, url);
      });
      child.stderr!.on('data', (chunk: Buffer) => { errors = (errors + chunk.toString()).slice(-2000); });
      child.on('error', (err) => settle(err));
      child.on('exit', (code) => {
        if (this.child === child) { this.child = null; this.starting = null; }
        settle(new Error(`it stopped with code ${code}${errors.trim() ? `: ${errors.trim()}` : ''}`));
      });
    });
  }
}
