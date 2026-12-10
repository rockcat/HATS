import { MCPCatalogueEntry } from './mcp-catalogue.js';
import { SHARED_GOOGLE_ADC, SHARED_GOOGLE_REFRESH_TOKEN } from './config.js';

// Google's own MCP servers for Analytics and Ads. Both are Python, run with
// uvx, and both sign in with the runner's own Google account, the one Gmail
// and Drive use: Analytics over HTTP with the token in each request, Ads with
// that sign-in written as an Application Default Credentials file.

export const GOOGLE_MARKETING_ENTRIES: MCPCatalogueEntry[] = [
  {
    // Run as an HTTP server holding no credentials of its own: each call
    // carries the runner's Google sign-in, so one server serves every runner.
    // See the analytics-mcp service in docker-compose.services.yml.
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
    // google-ads-mcp takes a bearer token only from its own OAuth proxy, so
    // it cannot be handed ours the way Analytics is. It does build fresh
    // credentials from Application Default Credentials on every call, so the
    // runner writes its sign-in as an ADC file (client and refresh token) and
    // the server refreshes from that itself.
    id: 'google-ads',
    name: 'Google Ads',
    description: 'Query Google Ads accounts with GAQL — campaigns, metrics and segments — and manage labels and assets — uses the shared team Google account',
    category: 'data',
    users: ['human'],
    config: {
      transport: 'stdio', command: 'uvx', args: ['google-ads-mcp'],
      env: {
        GOOGLE_APPLICATION_CREDENTIALS: `\${${SHARED_GOOGLE_ADC}}`,
        GOOGLE_ADS_DEVELOPER_TOKEN: '',
        GOOGLE_ADS_LOGIN_CUSTOMER_ID: '',
      },
    },
    envVars: [
      { name: 'GOOGLE_ADS_DEVELOPER_TOKEN', placeholder: 'Developer token (optional — Google no longer requires one)', type: 'password' },
      { name: 'GOOGLE_ADS_LOGIN_CUSTOMER_ID', placeholder: 'Manager account ID (optional, to reach its client accounts)' },
    ],
    notes: 'Signs in with the Google account connected in MCP Servers (the Connect button), the same one Gmail and Drive use. '
      + 'If that account was connected before Ads was added, disconnect and connect again to grant Google Ads access. '
      + 'In the Google Cloud project that owns GOOGLE_CLIENT_ID, enable the Google Ads API. '
      + 'Google no longer requires a developer token; API access levels are managed in Google Cloud Console. '
      + 'Requires Python 3.11+ and uv; in Docker the runner has uv, and it downloads Python itself. '
      + 'It can change accounts: label and asset tools are on by default, though each change is only '
      + 'checked until it is confirmed. To turn them off, point GOOGLE_ADS_MCP_TOOLS_CONFIG at a '
      + 'tools_config.yaml with labels: false and assets: false.',
    url: 'https://github.com/googleads/google-ads-mcp',
  },
  {
    // A single Go binary, built from source into the runner image (see the
    // Dockerfile). It wants a client ID, secret and refresh token rather than
    // an ADC file, so it is given the runner's own: nobody has to make a
    // refresh token of their own.
    id: 'google-keyword-planner',
    name: 'Google Keyword Planner',
    description: 'Keyword ideas from seed words or a web page, search volumes, competition, bid ranges and forecasts, from Google Ads Keyword Planner — uses the shared team Google account',
    category: 'data',
    users: ['human'],
    config: {
      transport: 'stdio', command: 'kwp-mcp', args: [],
      env: {
        GOOGLE_ADS_CLIENT_ID: '${GOOGLE_CLIENT_ID}',
        GOOGLE_ADS_CLIENT_SECRET: '${GOOGLE_CLIENT_SECRET}',
        GOOGLE_ADS_REFRESH_TOKEN: `\${${SHARED_GOOGLE_REFRESH_TOKEN}}`,
        GOOGLE_ADS_CUSTOMER_ID: '',
        GOOGLE_ADS_LOGIN_CUSTOMER_ID: '',
        GOOGLE_ADS_DEFAULT_LANGUAGE: '',
        GOOGLE_ADS_DEFAULT_GEO_TARGETS: '',
      },
    },
    envVars: [
      { name: 'GOOGLE_ADS_CUSTOMER_ID', placeholder: 'required — the Ads account to plan with (123-456-7890), one with billing set up' },
      { name: 'GOOGLE_ADS_LOGIN_CUSTOMER_ID', placeholder: 'Manager account ID (only if that account is managed by one)' },
      { name: 'GOOGLE_ADS_DEFAULT_LANGUAGE', placeholder: 'Default language, e.g. en (optional)' },
      { name: 'GOOGLE_ADS_DEFAULT_GEO_TARGETS', placeholder: 'Default countries, e.g. GB,US (optional)' },
    ],
    notes: 'Signs in with the Google account connected in MCP Servers (the Connect button), the same one Google Ads uses, '
      + 'so there is no refresh token to make. If that account was connected before Ads was added, disconnect and connect '
      + 'again to grant Google Ads access. In the Google Cloud project that owns GOOGLE_CLIENT_ID, enable the Google Ads API. '
      + 'Set GOOGLE_ADS_CUSTOMER_ID to an Ads account (not a manager account) with billing set up; the signed-in Google '
      + 'account must have access to it. The Cloud project needs production (Basic or Standard) Ads API access: '
      + 'test access cannot read real accounts. Runs in Docker, where the runner image includes it; elsewhere, put a '
      + 'kwp-mcp binary from the project\'s releases on PATH. Read-only.',
    url: 'https://github.com/ncosentino/google-keyword-planner-mcp',
  },
];
