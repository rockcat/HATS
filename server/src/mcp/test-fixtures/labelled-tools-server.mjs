// A stdio MCP server for tests: one tool labelled read-only, one labelled as
// not, and one with no label.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const schema = { type: 'object', properties: {} };
const server = new Server({ name: 'labelled-tools', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    { name: 'list_emails', description: 'List mail', inputSchema: schema, annotations: { readOnlyHint: true } },
    { name: 'send_email', description: 'Send mail', inputSchema: schema, annotations: { readOnlyHint: false } },
    { name: 'unlabelled', description: 'Says nothing', inputSchema: schema },
  ],
}));
server.setRequestHandler(CallToolRequestSchema, async () => ({ content: [{ type: 'text', text: 'ok' }] }));
await server.connect(new StdioServerTransport());
