import { MCPCatalogueEntry } from './mcp-catalogue.js';

// Google's own MCP servers for Analytics and Ads. Both are Python, run with
// uvx like the other Python servers in the catalogue, and sign in with
// Application Default Credentials made by gcloud.

const ADC_HELP = 'Sign in once with gcloud: gcloud auth application-default login '
  + '--scopes {SCOPES},https://www.googleapis.com/auth/cloud-platform --client-id-file=YOUR_CLIENT_JSON. '
  + 'Put the path it prints ("Credentials saved to file") in GOOGLE_APPLICATION_CREDENTIALS. '
  + 'In Docker that file has to be inside the container, for example in the mounted runtime_data folder.';

const adcEnvVars = [
  { name: 'GOOGLE_APPLICATION_CREDENTIALS', placeholder: 'Path to application_default_credentials.json' },
  { name: 'GOOGLE_CLOUD_PROJECT', placeholder: 'Your Google Cloud project ID' },
];

export const GOOGLE_MARKETING_ENTRIES: MCPCatalogueEntry[] = [
  {
    id: 'google-analytics',
    name: 'Google Analytics',
    description: 'Read Google Analytics 4 accounts and properties, and run reports, funnel reports and realtime reports',
    category: 'data',
    users: ['human'],
    config: {
      transport: 'stdio', command: 'uvx', args: ['analytics-mcp'],
      env: { GOOGLE_APPLICATION_CREDENTIALS: '', GOOGLE_CLOUD_PROJECT: '' },
    },
    envVars: adcEnvVars,
    notes: 'Requires Python 3.10+ and uv; in Docker the runner has uv, and it downloads Python itself. Enable the Google Analytics Admin API and Data API in your Google Cloud project. '
      + ADC_HELP.replace('{SCOPES}', 'https://www.googleapis.com/auth/analytics.readonly')
      + ' Read-only as set up here. To let agents create annotations, custom dimensions and key events, '
      + 'add --allow-write to the args and the analytics.edit scope to the sign-in.',
    url: 'https://github.com/googleanalytics/google-analytics-mcp',
  },
  {
    id: 'google-ads',
    name: 'Google Ads',
    description: 'Query Google Ads accounts with GAQL — campaigns, metrics and segments — and manage labels and assets',
    category: 'data',
    users: ['human'],
    config: {
      transport: 'stdio', command: 'uvx', args: ['google-ads-mcp'],
      env: { GOOGLE_APPLICATION_CREDENTIALS: '', GOOGLE_CLOUD_PROJECT: '' },
    },
    envVars: adcEnvVars,
    notes: 'Requires Python 3.11+ and uv; in Docker the runner has uv, and it downloads Python itself. Enable the Google Ads API in your Google Cloud project. '
      + ADC_HELP.replace('{SCOPES}', 'https://www.googleapis.com/auth/adwords')
      + ' To reach client accounts through a manager account, set GOOGLE_ADS_LOGIN_CUSTOMER_ID. '
      + 'It can change accounts: label and asset tools are on by default, though each change is only '
      + 'checked until it is confirmed. To turn them off, point GOOGLE_ADS_MCP_TOOLS_CONFIG at a '
      + 'tools_config.yaml with labels: false and assets: false.',
    url: 'https://github.com/googleads/google-ads-mcp',
  },
];
