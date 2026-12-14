import { MCPCatalogueEntry } from './mcp-catalogue.js';

/**
 * The team CRM: contacts, companies, deals and follow-ups, shared by every
 * runner. It lives in its own repository and runs as the crm service in
 * docker-compose.services.yml.
 */
export const CRM_ENTRY: MCPCatalogueEntry = {
  id: 'crm',
  name: 'CRM',
  description: 'Look up and update contacts and companies, track sales deals through the pipeline, log interactions and list follow-up tasks',
  category: 'data',
  users: ['human'],
  config: { transport: 'http', url: '${CRM_MCP_URL:-http://localhost:3873/mcp}' },
  notes: 'Every project shares one set of contacts and deals, and agents can change them. '
    + 'It runs as the crm service (npm run docker:up starts it on port 3873) and keeps its data in the crm folder of the data directory. '
    + 'It has no sign-in, so its port is open to this machine only. '
    + 'CRM_MCP_URL points elsewhere if it runs on another machine.',
  url: 'https://github.com/rockcat/agent-crm',
};
