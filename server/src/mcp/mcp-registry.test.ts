import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import path from 'path';
import { fileURLToPath } from 'url';
import { MCPRegistry } from './mcp-registry.js';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'test-fixtures', 'labelled-tools-server.mjs');

describe('what an MCP server says about its tools', () => {
  const registry = new MCPRegistry();
  beforeAll(async () => {
    await registry.add({ name: 'mail', config: { transport: 'stdio', command: process.execPath, args: [FIXTURE] } });
  }, 30_000);
  afterAll(() => registry.disconnectAll());

  it('knows which server a tool is on', () => {
    expect(registry.serverOf('mcp__mail__send_email')).toBe('mail');
    expect(registry.serverOf('mcp__other__send_email')).toBeUndefined();
  });

  it('takes a tool as read-only only when the server labels it so', () => {
    expect(registry.isReadOnlyTool('mcp__mail__list_emails')).toBe(true);
    expect(registry.isReadOnlyTool('mcp__mail__send_email')).toBe(false);
    expect(registry.isReadOnlyTool('mcp__mail__unlabelled')).toBe(false);
    expect(registry.isReadOnlyTool('mcp__other__list_emails')).toBe(false);
  });
});
