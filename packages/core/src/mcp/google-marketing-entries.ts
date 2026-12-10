import { MCPCatalogueEntry } from './mcp-catalogue.js';

// Google's own MCP servers for Analytics and Ads. Both are Python, run with
// uvx. Analytics signs in with the runner's own Google account (over HTTP);
// Ads still uses Application Default Credentials made by gcloud.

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
    // Run as an HTTP server holding no credentials of its own: each call
    // carries the runner's Google sign-in, the one Gmail and Drive use, so
    // one server serves every runner. See the analytics-mcp service in
    // docker-compose.services.yml.
    id: 'google-analytics',
    name: 'Google Analytics',
    description: 'Read Google Analytics 4 accounts and properties, and run reports, funnel reports and realtime reports — uses the shared team Google account',
    category: 'data',
    users: ['human'],
    config: {
      transport: 'http',
      url: '${ANALYTICS_MCP_URL:-http://localhost:3075/mcp}',
      headers: { Authorization: 'Bearer ${GOOGLE_ACCESS_TOKEN}' },
    },
    notes: 'Signs in with the Google account connected in MCP Servers (the Connect button), the same one Gmail and Drive use. '
      + 'If that account was connected before Analytics was added, disconnect and connect again to grant Analytics access. '
      + 'In the Google Cloud project that owns GOOGLE_CLIENT_ID, enable the Google Analytics Admin API and Data API. '
      + 'The server itself runs as the analytics-mcp service (npm run docker:up starts it on port 3075). '
      + 'Running the runner without Docker, start it with: uvx analytics-mcp --transport http --stateless-http --port 3075. '
      + 'ANALYTICS_MCP_URL points elsewhere if it runs on another machine. Read-only.',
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
