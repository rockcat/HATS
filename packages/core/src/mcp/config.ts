// ── How an MCP server is described ───────────────────────────────────────────
//
// Shared rather than owned by the client, because the catalogue and the agent
// library both describe servers without ever speaking the protocol. Dragging
// the whole MCP client into a shared package for the sake of a type would make
// every consumer of the catalogue depend on a transport it never uses.

export interface MCPServerConfigStdio {
  transport: 'stdio';
  command: string;       // e.g. 'npx'
  args?: string[];       // e.g. ['-y', '@modelcontextprotocol/server-filesystem', '/tmp']
  env?: Record<string, string>;
  /**
   * Where the command starts, as the runner sees it. For a server run from its
   * own checkout (node --import tsx src/server.ts), which only resolves there.
   * In Docker that is a folder mounted into the runner. Placeholders such as
   * {HOME} are expanded.
   */
  cwd?: string;
}

export interface MCPServerConfigSSE {
  transport: 'sse';
  url: string;           // e.g. 'http://localhost:3001/sse'
}

export interface MCPServerConfigHTTP {
  transport: 'http';
  url: string;           // e.g. 'https://service.googleapis.com/mcp/v1'
  /** Request headers. Values may use ${VAR_NAME} to interpolate env / credentials. */
  headers?: Record<string, string>;
}

export type MCPServerConfig = MCPServerConfigStdio | MCPServerConfigSSE | MCPServerConfigHTTP;

/**
 * Fill in ${NAME} from `vars`. ${NAME:-fallback} uses the fallback when NAME
 * is unset or empty, as a shell does.
 */
export const interpolate = (value: string, vars: Record<string, string | undefined>): string =>
  value.replace(/\$\{([^}:]+)(?::-([^}]*))?\}/g, (_, name: string, fallback?: string) =>
    vars[name] || fallback || '');

/** The runner's own Google sign-in token, as HTTP servers' headers name it. */
export const SHARED_GOOGLE_TOKEN = 'GOOGLE_ACCESS_TOKEN';

/**
 * The path of the runner's own Google sign-in written as an Application
 * Default Credentials file, as local servers' env values name it.
 */
export const SHARED_GOOGLE_ADC = 'GOOGLE_SHARED_ADC';

/**
 * The refresh token of the runner's own Google sign-in, for local servers
 * that take a client ID, secret and refresh token rather than an ADC file
 * (the Keyword Planner). Only a server whose entry names it is given it.
 */
export const SHARED_GOOGLE_REFRESH_TOKEN = 'GOOGLE_SHARED_REFRESH_TOKEN';

/**
 * Whether a server signs in with the runner's shared Google account, so it
 * has to reconnect when that token is refreshed.
 */
export function usesSharedGoogleToken(config: MCPServerConfig | undefined): boolean {
  if (config?.transport !== 'http') return false;
  return Object.values(config.headers ?? {}).some((v) => v.includes(`\${${SHARED_GOOGLE_TOKEN}}`));
}

/** Replace ${VAR_NAME} placeholders in header values from the supplied variable map. */
export function interpolateHeaders(
  headers: Record<string, string>,
  vars: Record<string, string | undefined>,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    result[k] = interpolate(v, vars);
  }
  return result;
}

/**
 * Replace ${VAR_NAME} placeholders in a stdio server's arguments, for a server
 * that takes its settings only as flags. Done as it starts, so the config that
 * is kept and saved still names the variable rather than holding its value.
 */
export function interpolateArgs(args: string[], vars: Record<string, string | undefined>): string[] {
  return args.map((a) => interpolate(a, vars));
}
