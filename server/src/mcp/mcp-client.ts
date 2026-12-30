import { existsSync } from 'fs';
import * as path from 'path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ToolDefinition } from '../providers/types.js';
import { log } from '../../../packages/core/src/logger.js';

export type {
  MCPServerConfig, MCPServerConfigStdio, MCPServerConfigSSE, MCPServerConfigHTTP,
} from '../../../packages/core/src/mcp/config.js';
export { interpolateHeaders } from '../../../packages/core/src/mcp/config.js';

import { interpolate, interpolateArgs, interpolateHeaders } from '../../../packages/core/src/mcp/config.js';
import type { MCPServerConfig } from '../../../packages/core/src/mcp/config.js';
import { contentToText, type OutputSaver, type McpContentBlock } from './tool-images.js';

export interface MCPServerDef {
  name: string;          // short identifier, used for tool namespacing
  config: MCPServerConfig;
  /** Per-tool argument key renames applied before calling the server.
   *  Maps toolName → { fromArgName: toArgName }.
   *  Use this to work around MCP servers whose advertised schema doesn't match their validator. */
  toolArgMappings?: Record<string, Record<string, string>>;
}

const SCRIPT_EXT = /\.(c|m)?(js|ts)$|\.py$/;

/**
 * The script a stdio server would run, if it names one by absolute path and
 * that file is not here.
 *
 * Catalogue entries can point at things installed on one machine only — the
 * Gemini workspace extension under ~/.gemini, say — and spawning one anyway in
 * a container ends in a stack trace from the child process. Only absolute
 * script paths are checked: a relative one depends on the child's cwd, and
 * anything else (an npx package name, a flag) is not a file at all.
 */
export function missingScript(args: string[], exists: (p: string) => boolean = existsSync): string | null {
  return args.find((a) => path.isAbsolute(a) && SCRIPT_EXT.test(a) && !exists(a)) ?? null;
}

/**
 * Manages one MCP server connection.
 * Tools are exposed as ToolDefinitions with name prefix `mcp__<serverName>__<toolName>`.
 */
export class MCPClient {
  readonly serverName: string;
  private client: Client;
  private tools: ToolDefinition[] = [];
  /** Namespaced names of the tools that say they only read (the MCP readOnlyHint). */
  private readOnly = new Set<string>();
  private connected = false;
  private _def: MCPServerDef | null = null;

  constructor(serverName: string) {
    this.serverName = serverName;
    this.client = new Client({ name: 'hat-agent', version: '1.0.0' });
  }

  getDef(): MCPServerDef | null { return this._def; }

  async connect(config: MCPServerConfig, toolArgMappings?: Record<string, Record<string, string>>): Promise<void> {
    this._def = { name: this.serverName, config, toolArgMappings };
    let transport;
    if (config.transport === 'stdio') {
      // Checked once filled in: a path may come from a setting, such as CRM_SERVER.
      const args = interpolateArgs(config.args ?? [], { ...process.env, ...config.env });
      const missing = missingScript(args);
      if (missing) throw new Error(`${missing} is not installed in this environment — skipped`);
      transport = new StdioClientTransport({
        command: config.command, args, env: config.env,
        ...(config.cwd && { cwd: config.cwd }),
      });
    } else if (config.transport === 'http') {
      const headers = config.headers
        ? interpolateHeaders(config.headers, process.env as Record<string, string>)
        : undefined;
      // The address may name a setting too, e.g. ${ANALYTICS_MCP_URL:-http://localhost:4008/mcp}.
      const url = interpolate(config.url, process.env as Record<string, string>);
      transport = new StreamableHTTPClientTransport(new URL(url), headers ? { requestInit: { headers } } : undefined);
    } else {
      transport = new SSEClientTransport(new URL(config.url));
    }

    await this.client.connect(transport);
    this.connected = true;
    await this.refreshTools();
    log.info(`[MCP] Connected to "${this.serverName}" (${this.tools.length} tools)`);
  }

  async disconnect(): Promise<void> {
    if (!this.connected) return;
    await this.client.close();
    this.connected = false;
  }

  /** Returns tool definitions with namespaced names for use in CompletionRequest. */
  getToolDefinitions(): ToolDefinition[] {
    return this.tools;
  }

  /** Call a tool by its namespaced name. Returns result as string; images and charts go through `saveOutput`. */
  async callTool(namespacedName: string, args: Record<string, unknown>, saveOutput?: OutputSaver): Promise<string> {
    const raw = await this.callToolRaw(namespacedName, args);
    const content = (raw.content as McpContentBlock[]) ?? [];
    return (await contentToText(content, saveOutput)) || JSON.stringify(content);
  }

  /** Call a tool and return the full MCP result object (content + isError). */
  async callToolRaw(namespacedName: string, args: Record<string, unknown>): Promise<Awaited<ReturnType<typeof this.client.callTool>>> {
    const toolName = this.stripNamespace(namespacedName);
    const mappings = this._def?.toolArgMappings?.[toolName];
    const resolvedArgs = mappings
      ? Object.fromEntries(Object.entries(args).map(([k, v]) => [mappings[k] ?? k, v]))
      : args;
    log.info(`[MCP] callTool "${toolName}" on server "${this.serverName}" args=${JSON.stringify(resolvedArgs)}`);
    let result: Awaited<ReturnType<typeof this.client.callTool>>;
    try {
      result = await this.client.callTool({ name: toolName, arguments: resolvedArgs });
    } catch (err) {
      log.error(`[MCP] callTool "${toolName}" threw:`, (err as Error).message, (err as Error).stack ?? '');
      throw err;
    }
    if (result.isError) {
      const errText = (result.content as Array<{ type: string; text?: string }>)
        .filter(b => b.type === 'text').map(b => b.text ?? '').join('\n') || JSON.stringify(result.content);
      log.error(`[MCP] callTool "${toolName}" returned error:`, errText);
    }
    return result;
  }

  isMCPTool(namespacedName: string): boolean {
    return namespacedName.startsWith(`mcp__${this.serverName}__`);
  }

  /** Whether the server labels this tool as only reading. Unlabelled tools are not. */
  isReadOnlyTool(namespacedName: string): boolean {
    return this.readOnly.has(namespacedName);
  }

  private async refreshTools(): Promise<void> {
    const response = await this.client.listTools();
    this.readOnly = new Set(response.tools
      .filter((t) => t.annotations?.readOnlyHint === true)
      .map((t) => `mcp__${this.serverName}__${t.name}`));
    this.tools = response.tools.map((t) => {
      const toolMappings = this._def?.toolArgMappings?.[t.name];
      let params: ToolDefinition['parameters'] = (t.inputSchema as ToolDefinition['parameters']) ?? {
        type: 'object',
        properties: {},
      };
      if (toolMappings) {
        // Reverse the mapping (toKey → fromKey) so the LLM always sees and uses the "from" key.
        // The forward mapping at call time then reliably converts it to what the server validates.
        const reverse: Record<string, string> = {};
        for (const [from, to] of Object.entries(toolMappings)) reverse[to] = from;
        const props: typeof params.properties = {};
        for (const [k, v] of Object.entries(params.properties)) props[reverse[k] ?? k] = v;
        params = {
          ...params,
          properties: props,
          ...(params.required ? { required: params.required.map(r => reverse[r] ?? r) } : {}),
        };
      }
      return {
        name: `mcp__${this.serverName}__${t.name}`,
        description: t.description ?? t.name,
        parameters: params,
      };
    });
  }

  private stripNamespace(namespacedName: string): string {
    return namespacedName.replace(`mcp__${this.serverName}__`, '');
  }
}
