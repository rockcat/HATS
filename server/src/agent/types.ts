import { HatType } from '../../../packages/core/src/hats/types.js';
import type { PromptMode } from '../../../packages/core/src/prompt/types.js';
import { AIProvider, ToolCall, type ToolOutcome } from '../providers/types.js';
import { TeamMessage } from '../orchestrator/types.js';

export enum AgentState {
  Idle = 'idle',           // initial state — no work yet, receptive to everything
  Working = 'working',
  Waiting = 'waiting',     // finished work, nothing to do — ignores agent chatter
  WaitingForHelp = 'waiting_for_help',
  InDiscussion = 'in_discussion',
}

export type AgentEvent =
  | 'task_assigned'
  | 'task_complete'
  | 'blocked'
  | 'help_received'
  | 'discussion_invited'
  | 'discussion_ended'
  /** The human (or their agenda) wrote: a resting agent takes part again. */
  | 'human_contact';

export interface AgentIdentity {
  name: string;
  visualDescription: string;
  specialisation?: string;  // shown in team roster, e.g. "financial analysis"
  backstory?: string;
  email?: string;           // agent's own email address, used as the "from" address for email MCPs
  /** Whether the agent says it is an AI when it writes to people. Yes unless set to false. */
  identifyAsAI?: boolean;
  avatar?: string;          // avatar file name, e.g. "morgan.glb"
  background?: string;      // background image filename, e.g. "bg-office.png"
  voice?: string;           // TTS voice name
  speakerName?: string;     // TTS speaker name (for multi-speaker voices)
}

/**
 * HTTP endpoint configuration for an external agent.
 *
 * Modes:
 *  - 'sync'       — POST to `url`, response in JSON body `{ response: "..." }`
 *  - 'callback'   — POST to `url`, external service POSTs back to `callbackUrl`
 *  - 'subprocess' — spawn a local command (e.g. `claude -p`), capture stdout
 */
export interface ExternalAgentEndpoint {
  /** URL to POST incoming messages to (http/callback modes). */
  url?: string;
  /** Full Authorization header value, e.g. "Bearer sk-xxx" (http modes). */
  authHeader?: string;
  /** Callback mode: URL the external agent should POST responses to. */
  callbackUrl?: string;
  /** 'sync' (default) | 'callback' | 'subprocess' */
  mode?: 'sync' | 'callback' | 'subprocess';
  /** Request/process timeout in ms (default 120000). */
  timeoutMs?: number;
  /** subprocess mode: executable to run, e.g. 'claude'. */
  command?: string;
  /** subprocess mode: arguments before the message, e.g. ['-p']. */
  args?: string[];
  /** subprocess mode: how to pass the message — 'arg' appends to args, 'stdin' pipes it (default 'stdin'). */
  inputMode?: 'arg' | 'stdin';
  /**
   * subprocess mode: if true, adds '--output-format json' to args, captures 'session_id' from
   * the JSON response, persists it to '<workdir>/.session_id', and passes '--resume <id>' on
   * subsequent calls so the subprocess maintains a continuous session across messages.
   */
  captureSessionId?: boolean;
  /**
   * subprocess mode: directories to inject as '--add-dir <path>' args at call time.
   * 'outputs' resolves to '<projectDir>/outputs/', 'project' resolves to '<projectDir>/'.
   * Lets the subprocess read/write these directories without --dangerously-skip-permissions.
   */
  addDirs?: Array<'outputs' | 'project'>;
}

export interface AgentConfig {
  id?: string;             // stable UUID — if provided, preserved across save/restore
  /**
   * The Agent Library template this instance was deployed from, when it came
   * from one. A deployed agent is a copy rather than a reference, so this is
   * only provenance — it lets a client line an instance up with its template
   * without guessing from the name.
   */
  templateId?: string;
  identity: AgentIdentity;
  hatType: HatType[];
  provider: AIProvider;
  model: string;
  teamContext?: string;    // injected by orchestrator after team is assembled
  projectDir?: string;     // absolute path to current project folder
  projectGoal?: string;    // optional goal statement injected into every prompt
  enabledMcpServers?: string[]; // MCP server IDs this agent can use; undefined = all enabled servers
  /** Per-agent credentials for personal MCP servers. Maps catalogueId → envVar → value. */
  personalMcpCredentials?: Record<string, Record<string, string>>;
  /** IDs of personal MCP servers that have credentials saved but are currently stopped. */
  disabledPersonalMcpServers?: string[];
  /**
   * MCP tools shown to the model in every call rather than found with
   * search_tools. See `ToolAccess.upfrontTools` in the contracts.
   */
  upfrontTools?: string[];
  /** Max conversation history size in tokens (estimated). Defaults to model context window. */
  maxContextTokens?: number;
  /** If set, agent idles until the next hour when hourly spend exceeds this value (USD). */
  maxCostPerHour?: number;
  /**
   * Put to sleep by a person: still on the team, but takes no part until woken.
   * Anything sent meanwhile waits; teammates are told it is unavailable.
   */
  sleeping?: boolean;
  /** What the agent depends on: a missing required tool is reported to it and the dashboard. */
  needs?: import('../../../packages/contracts/src/types.js').AgentNeeds;
  /** Free text added to this agent's system prompt. */
  instructions?: string;
  /** 'condensed' gives the agent the cut-down prompt meant for small local models. */
  promptMode?: PromptMode;
  /** If set, this agent delegates all processing to an external HTTP service. */
  externalEndpoint?: ExternalAgentEndpoint;
}

// Which tools the model is shown without asking is decided in one place.
export type { AgentToolSet } from '../tools/tool-exposure.js';

export interface AgentMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  timestamp: Date;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  toolName?: string;
}

/**
 * Called by the orchestrator when the agent uses a tool.
 *
 * Returns what to feed back to the LLM: a string for almost everything, or
 * a ToolOutcome when the tool produced something the model should see as
 * well as read — a photo from the device camera being the reason.
 */
export type ToolExecutor =
  (agentName: string, call: ToolCall) => Promise<string | ToolOutcome>;

/**
 * Called when the agent produces a final text response to a message.
 * The orchestrator uses this to route replies.
 */
export type ResponseHandler = (agentName: string, message: TeamMessage, response: string) => Promise<void>;
