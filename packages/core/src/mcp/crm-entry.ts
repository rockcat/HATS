import { MCPCatalogueEntry } from './mcp-catalogue.js';

/** Where the runner image keeps the CRM. Running from source, set CRM_SERVER. */
export const CRM_SERVER_DEFAULT = '/opt/agent-crm/src/stdio.ts';

/**
 * The CRM: contacts, companies, deals and follow-ups. Each project has its
 * own, in crm.db in the project folder, so it moves with the project when it
 * is exported. The runner starts it like any local MCP server; its code comes
 * from its own repository and is built into the runner image.
 */
export const CRM_ENTRY: MCPCatalogueEntry = {
  id: 'crm',
  name: 'CRM',
  description: 'Look up and update contacts and companies, track sales deals through the pipeline, log interactions and list follow-up tasks',
  category: 'data',
  users: ['human'],
  // It keeps email addresses and sends nothing, so saving a contact needs no approval.
  sendsMessages: false,
  config: {
    transport: 'stdio', command: 'node',
    args: [`\${CRM_SERVER:-${CRM_SERVER_DEFAULT}}`],
    env: { CRM_DB_PATH: '{PROJECT_DIR}/crm.db' },
  },
  notes: 'Each project keeps its own contacts and deals, in crm.db in the project folder, and agents can change them. '
    + 'People can see and edit them too: open CRM in the dashboard menu. '
    + 'It comes with the runner\'s Docker image. Running the runner from source, clone the agent-crm repository, '
    + 'run npm ci in it, and set CRM_SERVER to the full path of its src/stdio.ts.',
  url: 'https://github.com/rockcat/agent-crm',
};
