import os from 'os';
import path from 'path';
import { MCPServerConfig, interpolate, interpolateHeaders } from './config.js';
import { expandBuiltin } from './builtin-server.js';
import { platformCommand } from './saved-config.js';

const expandTilde = (s: string) =>
  s.startsWith('~/') ? path.join(os.homedir(), s.slice(2)) : s;

export type MCPCategory = 'productivity' | 'files' | 'web' | 'data' | 'dev';

export interface FeatureGroupDef {
  key: string;       // e.g. 'gmail.write'
  label: string;     // display label
  defaultOn: boolean;
}

export interface EnvVarDef {
  name: string;
  placeholder?: string;  // hint shown in the input field; defaults to the var name
  type?: 'text' | 'password' | 'features';
  features?: FeatureGroupDef[];
}

export type EnvVarEntry = string | EnvVarDef;

/** Extract the variable name from a string or object entry. */
export function envVarName(e: EnvVarEntry): string {
  return typeof e === 'string' ? e : e.name;
}

/** Extract the placeholder hint from a string or object entry. */
export function envVarPlaceholder(e: EnvVarEntry): string {
  return typeof e === 'string' ? e : (e.placeholder ?? e.name);
}

export type MCPUser = 'human' | 'agent';

export interface MCPCatalogueEntry {
  id: string;
  name: string;
  description: string;
  category: MCPCategory;
  config: MCPServerConfig;
  envVars?: EnvVarEntry[];  // env var names (or defs with placeholders) required by this server
  /** Who can use this MCP. 'human' = global shared; 'agent' = per-agent personal. Absent = ['human']. */
  users?: MCPUser[];
  notes?: string;
  url?: string;             // link to docs / source for the setup page
  /** Argument key renames applied before calling the server, per tool.
   *  Use when the server's advertised schema doesn't match its internal validator. */
  toolArgMappings?: Record<string, Record<string, string>>;
  /**
   * False for a server that cannot contact anyone, such as the CRM, which
   * only keeps addresses. Its calls are not held to the email allowlist.
   * Absent means it might send, so they are.
   */
  sendsMessages?: boolean;
  /**
   * Tools of this server that only read, for a server that does not label
   * them itself (the MCP readOnlyHint). Bare names. Their calls are not held
   * to the email allowlist, so they can look mail up by any address.
   */
  readOnlyTools?: string[];
  /**
   * What this server offered the last time the runner connected to it.
   *
   * Only the runner can know — it is the only process that starts MCP
   * servers. Recording it here is how the Agent Template Library, which starts
   * nothing, can offer a real list of tools to choose from instead of a text
   * box. Absent until the server has run at least once.
   */
  knownTools?: DiscoveredTool[];
  /** When `knownTools` was last refreshed. */
  toolsDiscoveredAt?: string;
}

/** One tool a server advertised, as the pickers need it. */
export interface DiscoveredTool {
  /** Bare name, without the `mcp__server__` prefix. */
  name: string;
  description: string;
}

/** Returns true if this entry appears in the per-agent personal MCP section. */
export function isAgentMcp(e: MCPCatalogueEntry): boolean {
  return !!e.users?.includes('agent');
}

/** Returns true if this entry appears in the global shared MCP catalogue. */
export function isHumanMcp(e: MCPCatalogueEntry): boolean {
  return !!e.users?.includes('human');
}

/** Returns true if a config references {PROJECT_DIR} and needs reconnecting on project switch. */
export function isProjectScoped(config: MCPServerConfig): boolean {
  const check = (v: string) => v.includes('{PROJECT_DIR}') || v.includes('{AGENT_DIR}');
  if (config.transport === 'stdio') {
    if (config.args?.some(check)) return true;
    if (config.env && Object.values(config.env).some((v) => check(String(v)))) return true;
  }
  return false;
}

/** Resolves env vars and platform-specific command names at connect time.
 *  Expands {CWD}, {HOME}, and {PROJECT_DIR} placeholders in args and env values. */
export function resolveConfig(config: MCPServerConfig, projectDir?: string | null): MCPServerConfig {
  // Headers keep their ${NAME} placeholders: the client fills them in when it
  // connects, so a token is never written into a saved project, and a
  // refreshed one is picked up on the next connect.
  if (config.transport === 'http') return config;
  if (config.transport !== 'stdio') return config;

  const expandPlaceholders = (v: string) =>
    v
      .replace(/\{CWD\}/g, process.cwd())
      .replace(/\{HOME\}/g, os.homedir())
      // A team instance belongs to no one agent, so {AGENT_DIR} resolves to the
      // project: still one shared graph, but a findable one rather than a path
      // buried in the npx cache.
      .replace(/\{AGENT_DIR\}/g, projectDir ?? process.cwd())
      .replace(/\{PROJECT_DIR\}/g, projectDir ?? process.cwd());

  // A value may name another setting, e.g. ${GOOGLE_SHARED_ADC}, the runner's
  // own Google sign-in as a credentials file.
  const resolved: Record<string, string> = {};
  for (const [k, configVal] of Object.entries(config.env ?? {})) {
    const raw = process.env[k] ?? (configVal as string) ?? '';
    resolved[k] = interpolate(expandPlaceholders(raw), process.env as Record<string, string>);
  }

  const resolvedConfig = {
    ...config,
    command: platformCommand(config.command),
    args: config.args?.map(a => expandPlaceholders(expandTilde(a))),
    ...(config.cwd && { cwd: expandPlaceholders(expandTilde(config.cwd)) }),
    ...(Object.keys(resolved).length > 0 ? { env: resolved } : {}),
  };

  // One of our own servers: how to run it depends on whether this checkout
  // has been built, so it is decided now rather than written in the entry.
  return { ...resolvedConfig, ...(expandBuiltin(resolvedConfig) ?? {}) };
}

/**
 * Build a config for a personal MCP instance.
 *
 * `agentDir` is where anything this agent alone owns is kept — its memory,
 * for one. Expanded from `{AGENT_DIR}`, so a server that needs per-agent
 * storage asks for it in the catalogue rather than needing code here.
 */
export function resolvePersonalConfig(
  entry: MCPCatalogueEntry,
  credentials: Record<string, string>,
  agentDir?: string,
): MCPServerConfig {
  // A blank credential means "not set", so it must not override a default.
  // The agent form saves every field it shows, filled or not, and a catalogue
  // default of MCP_EMAIL_SEND_SAVE_TO_SENT=true would otherwise be beaten by
  // an empty box — which email-mcp reads as `'' === 'true'`, i.e. false.
  credentials = Object.fromEntries(
    Object.entries(credentials).filter(([, v]) => v !== '' && v != null),
  );

  if (entry.config.transport === 'http') {
    const vars = { ...(process.env as Record<string, string>), ...credentials };
    return entry.config.headers
      ? { ...entry.config, headers: interpolateHeaders(entry.config.headers, vars) }
      : entry.config;
  }
  if (entry.config.transport !== 'stdio') return entry.config;
  const expandAgentDir = (value: string) =>
    agentDir ? value.replace(/\{AGENT_DIR\}/g, agentDir) : value.replace(/\{AGENT_DIR\}[/\\]?/g, '');

  // A blank catalogue value is a placeholder for a key, not a default: brave's
  // BRAVE_API_KEY: '' would otherwise hide the real key in the runner's .env.
  const declared = Object.entries(entry.config.env ?? {})
    .filter(([, v]) => v !== '' && v != null)
    .map(([k, v]) => [k, expandAgentDir(String(v))]);
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    ...Object.fromEntries(declared),
    ...credentials,
  };
  const config = {
    ...entry.config,
    command: platformCommand(entry.config.command),
    args: entry.config.args?.map((a) => expandAgentDir(expandTilde(a))),
    env,
  };
  // One of our own, as for a shared server: the marker is not a path node can run.
  return { ...config, ...(expandBuiltin(config) ?? {}) };
}
