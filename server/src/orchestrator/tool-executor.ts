import * as path from 'path';
import { readFile, writeFile, mkdir, readdir } from 'fs/promises';
import { MCPRegistry } from '../mcp/mcp-registry.js';
import { projectOutputSaver } from '../mcp/tool-images.js';
import type { DeviceToolBridge } from '../device/device-tool-bridge.js';
import { EventStore } from '../store/event-store.js';
import { ToolCall, type ToolOutcome } from '../providers/types.js';
import { AgendaStore } from '../api/agenda-store.js';
import { IAgent } from '../agent/iagent.js';
import { Task, Meeting, TeamMessage, ScheduledMeeting, MeetingType } from './types.js';
import { MeetingRoom } from './meeting-room.js';
import { MeetingStore } from './meeting-store.js';
import { buildMessage } from './orchestrator-utils.js';
import { requestFiles } from './request-files.js';
import { EmailAllowlistStore } from '../api/email-allowlist-store.js';
import { describeApprovedEmails } from './email-lookup.js';
import { repeatFromRequest, type Repeat } from '../api/agenda-store.js';
import { missingToolMessage } from '../teams/tool-needs.js';
import { DISCOVER_TEAMS } from '../../../packages/core/src/tools/teams.js';

// Brave search: max 1 request/second — serialise behind a queued delay chain
let _braveQueue = Promise.resolve();
function braveThrottle(): Promise<void> {
  const slot = _braveQueue.then(() => new Promise<void>(res => setTimeout(res, 1000)));
  _braveQueue = slot;
  return slot;
}

/** See ToolExecutorContext.escalationCheckRef. */
export type EscalationCheck = (agentName: string, message: string) => Promise<string | null>;

export interface ToolCallContext {
  store: EventStore;
  /** Always call this — do NOT capture the value at context-creation time. */
  getProjectDir(): string | null;
  projectsRoot: string;
  tasks: Map<string, Task>;
  meetings: Map<string, Meeting>;
  activeMeetingRooms: Map<string, MeetingRoom>;
  lastSenderByAgent: Map<string, string>;
  scheduledMeetingStore: MeetingStore | null;
  onHumanEscalation: ((from: string, message: string, urgency: string) => void) | null;
  /** Mutable wrapper so the store reference stays live after context creation. */
  emailAllowlistRef: { store: EmailAllowlistStore | null };
  /**
   * Looks for a pending request asking much the same thing. Returns the reply
   * for the agent when there is one, so no second request is raised.
   */
  escalationCheckRef: { check: EscalationCheck | null };
  /** Returns the personal MCPRegistry for the given agent, or null if they have none. */
  getPersonalMcp(agentName: string): MCPRegistry | null;
  /** Tools that run on the user's device. Null when nothing is connected. */
  getDeviceTools?(): DeviceToolBridge | null;
  /** Recognising people. Absent, or false, when no face model is configured. */
  isPeopleTool?(name: string): boolean;
  /** The project's kanban board, which the runner serves in-process. */
  isKanbanTool?(name: string): boolean;
  callKanbanTool?(name: string, args: Record<string, unknown>, agentName?: string): Promise<string>;
  callPeopleTool?(agentName: string, name: string, args: Record<string, unknown>): Promise<string>;
  /** Finding other teams. Absent, or false, without a runner manager or a policy allowing visits. */
  isTeamsTool?(name: string): boolean;
  callTeamsTool?(agentName: string, name: string, args: Record<string, unknown>): Promise<string>;
  /** Mutable ref so the store stays live after context creation. */
  agendaStore: { store: AgendaStore | null };
  findByName(name: string): IAgent | undefined;
  findBlueHat(): IAgent | undefined;
  hasAgentWithName(name: string): boolean;
  deliverToAgent(name: string, msg: TeamMessage): void;
  /** Returns the kanban ticket ID the agent is currently working on, if any. */
  getAgentTicketId?(agentName: string): string | undefined;
  /** Post a short action comment to the agent's current ticket. No-op if no ticket. */
  addTicketComment?(agentName: string, text: string): Promise<void>;
  createTask(assignedTo: string, assignedBy: string, description: string, context?: string, projectName?: string): Promise<string>;
  startMeeting(facilitatorName: string, participants: string[], topic: string, agenda?: string): Promise<string>;
  createScheduledMeeting(data: {
    type: MeetingType; topic: string; agenda?: string;
    facilitator: string; participants: string[];
    scheduledFor: string; createdBy: string;
  }): Promise<ScheduledMeeting>;
  resolveAgentPath(agentName: string, filePath: string): string;
  getAgentThreadKey?(agentName: string): string | undefined;
  /** Clear the ticket association for an agent (called when task completes). */
  clearAgentTicket?(agentName: string): void;
}

/** Return the shared project root for file operations, or null if no project is loaded.
 *  Always uses getProjectDir() — activeTask.projectFolder is an internal slug-based subfolder
 *  and must not be used for file routing, since it would double-embed the ticket ID. */
function agentProjectDir(ctx: ToolCallContext): string | null {
  return ctx.getProjectDir() ?? null;
}

/** Returns true if s is a safe single path segment (no separators, no traversal). */
function isSafeSegment(s: string): boolean {
  return !!s && s === path.basename(s) && !s.includes('/') && !s.includes('\\') && s !== '.' && s !== '..';
}

function injectKanbanThreadId(
  toolName: string,
  args: Record<string, unknown> | undefined,
  threadKey: string | undefined,
): Record<string, unknown> | undefined {
  if (toolName !== 'mcp__kanban__create_ticket' || !threadKey || args?.['thread_id']) return args;
  return { ...args, thread_id: threadKey };
}

const EMAIL_STANDALONE_RE = /^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/;

function extractEmailsFromArgs(args: Record<string, unknown>): string[] {
  const emails = new Set<string>();
  const scan = (v: unknown): void => {
    if (typeof v === 'string') {
      const trimmed = v.trim();
      if (EMAIL_STANDALONE_RE.test(trimmed)) {
        emails.add(trimmed.toLowerCase());
      } else if (trimmed.includes(',') || trimmed.includes(';')) {
        for (const part of trimmed.split(/[,;]/).map(s => s.trim())) {
          if (EMAIL_STANDALONE_RE.test(part)) emails.add(part.toLowerCase());
        }
      }
    } else if (Array.isArray(v)) {
      v.forEach(scan);
    } else if (v && typeof v === 'object') {
      Object.values(v as Record<string, unknown>).forEach(scan);
    }
  };
  scan(args);
  return [...emails];
}

const EMAIL_SEND_TOOLS = new Set([
  'send_email', 'send_mail', 'send', 'reply_to_email', 'reply_to_thread',
  'forward_email', 'create_draft', 'send_draft',
]);

/** Returns true if this MCP tool is an email-sending action that should be suppressed in --no-email mode. */
function isEmailSendTool(toolName: string): boolean {
  const bare = toolName.replace(/^mcp__[^_]+__/, '');
  return EMAIL_SEND_TOOLS.has(bare);
}

/** Format a suppressed email call for console output. */
function formatSuppressedEmail(agentName: string, toolName: string, args: Record<string, unknown>): string {
  const bare = toolName.replace(/^mcp__[^_]+__/, '');
  const to      = args['to'] ?? args['recipient'] ?? args['address'] ?? '(unknown)';
  const subject = args['subject'] ?? '(no subject)';
  const body    = args['body'] ?? args['content'] ?? args['text'] ?? args['message'] ?? '';
  const preview = typeof body === 'string' ? body.slice(0, 300) + (body.length > 300 ? '…' : '') : '';
  return [
    `\n${'─'.repeat(60)}`,
    `[NO-EMAIL] ${agentName} → ${bare}`,
    `  To:      ${to}`,
    `  Subject: ${subject}`,
    preview ? `  Body:\n${String(preview).split('\n').map(l => `    ${l}`).join('\n')}` : '',
    `${'─'.repeat(60)}\n`,
  ].filter(Boolean).join('\n');
}

/** Build a short human-readable comment for notable tool calls. Returns undefined for tools we don't want to log. */
function buildAutoComment(toolName: string, args: Record<string, unknown>): string | undefined {
  const bare = toolName.replace(/^mcp__[^_]+__/, '');
  if (bare === 'write_file') {
    const ticket = args['ticket'] as string | undefined;
    const file   = args['filename'] as string | undefined;
    return file ? `Created file ${ticket ? `${ticket}/` : ''}${file}` : undefined;
  }
  if (bare === 'fetch_url') {
    const url  = args['url'] as string | undefined;
    const file = args['filename'] as string | undefined;
    return url ? `Fetched ${url}${file ? ` → ${file}` : ''}` : undefined;
  }
  // Email / messaging MCP tools
  const ACTION_TOOLS = ['send_email', 'send_message', 'send_mail', 'create_draft', 'reply_to_email', 'send'];
  if (ACTION_TOOLS.some(t => bare === t || bare.endsWith(`_${t}`))) {
    const to      = args['to'] ?? args['recipient'] ?? args['address'];
    const subject = args['subject'];
    if (to) return subject ? `Emailed "${subject}" to ${to}` : `Sent message to ${to}`;
  }
  return undefined;
}

export function buildToolExecutor(ctx: ToolCallContext, mcp: MCPRegistry) {
  return async (agentName: string, call: ToolCall): Promise<string | ToolOutcome> => {
    await ctx.store.append('tool_call', { agent: agentName, tool: call.name, args: call.arguments });
    try {
      let result: string;
      const personalMcp = ctx.getPersonalMcp(agentName);
      const devices     = ctx.getDeviceTools?.() ?? null;
      const isMcpTool   = (personalMcp && personalMcp.isMCPTool(call.name)) || mcp.isMCPTool(call.name);

      // Checked first: a device tool never reaches an MCP server or a
      // built-in, and the bridge answers for itself when no device has it.
      // Ahead of MCP too: a project could name an MCP tool "list_people"
      // and we would still mean this one.
      if (ctx.isKanbanTool?.(call.name) && ctx.callKanbanTool) {
        result = await ctx.callKanbanTool(call.name, call.arguments ?? {}, agentName);
        await ctx.store.append('tool_result', { agent: agentName, tool: call.name, result });
        return result;
      }

      if (ctx.isPeopleTool?.(call.name) && ctx.callPeopleTool) {
        result = await ctx.callPeopleTool(agentName, call.name, call.arguments ?? {});
        // The face vector is not logged — the result is a sentence about a
        // person, which is the part worth keeping in the history.
        await ctx.store.append('tool_result', { agent: agentName, tool: call.name, result });
        return result;
      }

      if (ctx.isTeamsTool?.(call.name) && ctx.callTeamsTool) {
        result = await ctx.callTeamsTool(agentName, call.name, call.arguments ?? {});
        await ctx.store.append('tool_result', { agent: agentName, tool: call.name, result });
        return result;
      }

      if (devices?.isDeviceTool(call.name)) {
        const outcome = await devices.call(call.name, call.arguments ?? {});
        // The image is deliberately not logged: a photo of the room does
        // not belong in an append-only event store.
        await ctx.store.append('tool_result', {
          agent: agentName, tool: call.name, result: outcome.text,
          ...(outcome.images?.length ? { images: outcome.images.length } : {}),
        });
        return outcome;
      }

      if (isMcpTool) {
        const allowlist = ctx.emailAllowlistRef.store;
        if (allowlist) {
          const emails  = extractEmailsFromArgs(call.arguments ?? {});
          const blocked = emails.filter(e => !allowlist.isApproved(e));
          if (blocked.length > 0) {
            result = `Blocked: email address(es) not in the approved allowlist: ${blocked.join(', ')}. list_approved_emails shows who you may send to; for anyone else, use request_email_approval, then retry once the human has approved it.`;
            await ctx.store.append('tool_result', { agent: agentName, tool: call.name, result });
            return result;
          }
        }
        // --no-email: intercept send tools and print to console instead of dispatching
        if (process.env['HATS_NO_EMAIL'] === '1' && isEmailSendTool(call.name)) {
          const suppressed = formatSuppressedEmail(agentName, call.name, call.arguments ?? {});
          process.stdout.write(suppressed);
          result = `[no-email mode] Email suppressed — would have called ${call.name.replace(/^mcp__[^_]+__/, '')} with the provided arguments.`;
        // Personal MCP takes precedence over shared for the same tool name
        } else {
          const saveOutput = projectOutputSaver(() => ctx.getProjectDir(), call.name);
          if (personalMcp && personalMcp.isMCPTool(call.name)) {
            result = await personalMcp.callTool(call.name, call.arguments, saveOutput);
          } else {
            const callArgs = injectKanbanThreadId(call.name, call.arguments, ctx.getAgentThreadKey?.(agentName)) ?? {};
            result = await mcp.callTool(call.name, callArgs, saveOutput);
          }
        }
      } else {
        result = await executeToolCall(ctx, agentName, call);
      }
      // Auto-post a short comment to the agent's current ticket for notable actions
      const comment = buildAutoComment(call.name, call.arguments ?? {});
      if (comment && ctx.addTicketComment && !result.startsWith('Error:') && !result.startsWith('Blocked:')) {
        ctx.addTicketComment(agentName, comment).catch(() => {});
      }
      await ctx.store.append('tool_result', { agent: agentName, tool: call.name, result });
      return result;
    } catch (err) {
      const error = (err as Error).message;
      await ctx.store.append('tool_error', { agent: agentName, tool: call.name, error });
      return `Error: ${error}`;
    }
  };
}

/** What an agent is told when it reaches for a teammate who is asleep. */
export function asleepReply(name: string): string {
  return `${name} is asleep and unavailable until the human wakes them. Carry on without them, or ask someone else.`;
}

export async function executeToolCall(ctx: ToolCallContext, agentName: string, call: ToolCall): Promise<string> {
  switch (call.name) {
    case 'send_message': {
      const { to, message } = call.arguments as { to: string; message: string };
      const target = ctx.findByName(to);
      if (!target) return `No agent named "${to}" on this team.`;
      if (target.isSleeping()) return asleepReply(to);
      if (!message || !message.trim()) return `Message content is empty — call was rejected. Please include the full message content in the "message" argument and retry.`;
      const msg = buildMessage(agentName, to, 'direct', message);
      await ctx.store.append('direct_message', { from: agentName, to, content: message });
      ctx.deliverToAgent(to, msg);
      return `Message sent to ${to}.`;
    }

    case 'escalate_to_human': {
      const { message, urgency, files } = call.arguments as { message: string; urgency: 'low' | 'high'; files?: unknown };
      ctx.findByName(agentName)?.markBlocked();
      const already = await ctx.escalationCheckRef?.check?.(agentName, message ?? '');
      if (already) return already;
      await ctx.store.append('escalation', { from: agentName, urgency, message, files: requestFiles(files, message ?? '') });
      ctx.onHumanEscalation?.(agentName, message, urgency);
      return `Escalation raised. Waiting for human response.`;
    }

    case 'report_task_complete': {
      const { summary } = call.arguments as { summary: string };
      ctx.findByName(agentName)?.markTaskComplete();
      for (const task of ctx.tasks.values()) {
        if (task.assignedTo === agentName && task.status === 'active') {
          task.status = 'complete';
          task.completedAt = new Date().toISOString();
          task.summary = summary;
          break;
        }
      }
      ctx.clearAgentTicket?.(agentName);
      await ctx.store.append('task_complete', { agent: agentName, summary });
      for (const [meetingId, room] of ctx.activeMeetingRooms) {
        const meeting = ctx.meetings.get(meetingId);
        if (meeting?.facilitator === agentName) { room.close(); break; }
      }
      const blueHat = ctx.findBlueHat();
      if (blueHat && blueHat.name !== agentName) {
        const msg = buildMessage(agentName, blueHat.name, 'task_complete', summary);
        ctx.deliverToAgent(blueHat.name, msg);
      }
      return `Task marked complete.`;
    }

    case 'raise_hand': {
      for (const [meetingId, room] of ctx.activeMeetingRooms) {
        const meeting = ctx.meetings.get(meetingId);
        if (!meeting) continue;
        if (meeting.facilitator === agentName || meeting.participants.includes(agentName)) {
          room.raiseHand(agentName, true);
          break;
        }
      }
      return `Hand raised. You will be called on when it is your turn.`;
    }

    case 'disengage_conversation': {
      ctx.findByName(agentName)?.markTaskComplete();
      await ctx.store.append('agent_disengaged', { agent: agentName });
      // Told as news for the partner's next turn, not a message: a message
      // would wake the partner just to reply "standing by".
      const partner = ctx.lastSenderByAgent.get(agentName);
      if (partner && partner !== 'human') {
        ctx.findByName(partner)?.notice(
          `${agentName} has wrapped up their side of your conversation and stepped back; messages to them will not be read until the human or a new task wakes them.`,
        );
      }
      return `You have disengaged from the conversation. You are now in a resting state and will not be drawn into further back-and-forth unless assigned a new task or contacted by the human.`;
    }

    case 'assign_task': {
      const { agent, task, context, projectName } = call.arguments as { agent: string; task: string; context?: string; projectName?: string };
      const assignee = ctx.findByName(agent);
      if (!assignee) return `No agent named "${agent}" on this team.`;
      if (assignee.isSleeping()) return asleepReply(agent);
      const taskId = await ctx.createTask(agent, agentName, task, context, projectName);
      const storedTask = ctx.tasks.get(taskId)!;
      const folderNote = storedTask.projectFolder
        ? `\n\nA project workspace has been created for this task. Use read_file, write_file, list_files, and fetch_url to save and retrieve your work.`
        : '';
      const content = (context ? `${task}\n\nContext: ${context}` : task) + folderNote;
      const sourceThreadId = ctx.getAgentThreadKey?.(agentName);
      const msg = buildMessage(agentName, agent, 'task', content, {
        taskId,
        ...(sourceThreadId ? { sourceThreadId } : {}),
      });
      await ctx.store.append('task_assigned', { taskId, from: agentName, to: agent, task, context, projectName: storedTask.projectName });
      ctx.deliverToAgent(agent, msg);
      return `Task assigned to ${agent}. Project: ${storedTask.projectName ?? 'none'}`;
    }

    case 'request_meeting': {
      const { participants, topic, agenda } = call.arguments as { participants: string[]; topic: string; agenda?: string };
      const invalid = participants.filter((p) => p !== 'human' && !ctx.hasAgentWithName(p));
      if (invalid.length > 0) return `Unknown participants: ${invalid.join(', ')}`;
      const sleeping = participants.filter((p) => ctx.findByName(p)?.isSleeping());
      if (sleeping.length > 0) return `${sleeping.join(', ')} ${sleeping.length === 1 ? 'is' : 'are'} asleep and cannot join. Invite the others, or wait until they are awake.`;
      await ctx.startMeeting(agentName, participants, topic, agenda);
      return `Meeting "${topic}" started.`;
    }

    case 'schedule_meeting': {
      const { type, participants, topic, agenda, scheduledFor } = call.arguments as {
        type: MeetingType; participants: string[]; topic: string; agenda?: string; scheduledFor: string;
      };
      if (!ctx.scheduledMeetingStore) return 'Meeting scheduling is not available in this project.';
      const invalid = participants.filter((p) => p !== 'human' && !ctx.hasAgentWithName(p));
      if (invalid.length > 0) return `Unknown participants: ${invalid.join(', ')}`;
      const when = new Date(scheduledFor);
      if (isNaN(when.getTime())) return `Invalid scheduledFor date: "${scheduledFor}". Use ISO-8601 format, e.g. "2026-04-01T09:00:00".`;
      if (when <= new Date()) return `scheduledFor must be in the future.`;
      const scheduled = await ctx.createScheduledMeeting({
        type, topic, agenda,
        facilitator: agentName,
        participants,
        scheduledFor: when.toISOString(),
        createdBy: agentName,
      });
      return `Meeting "${topic}" scheduled for ${when.toLocaleString()} (id: ${scheduled.id}).`;
    }

    case 'read_file': {
      const { filename, ticket } = call.arguments as { filename: string; ticket?: string };
      const base = agentProjectDir(ctx);
      if (!base) return 'Error: no project is open. Open or create a project first.';
      if (!isSafeSegment(filename)) return `Error: filename must be a plain file name with no path separators (got "${filename}").`;
      if (ticket !== undefined && !isSafeSegment(ticket)) return `Error: ticket must be a single folder name with no path separators (got "${ticket}").`;
      // 'sources' reads from the sources/ folder; everything else reads from outputs/ or outputs/<ticket>/
      const dir = ticket === 'sources'
        ? path.join(base, 'sources')
        : ticket ? path.join(base, 'outputs', ticket) : path.join(base, 'outputs');
      try {
        return await readFile(path.join(dir, filename), 'utf-8');
      } catch (err) {
        return `Error reading file: ${(err as Error).message}`;
      }
    }

    case 'write_file': {
      const { filename, content, ticket } = call.arguments as { filename: string; content: string; ticket?: string };
      const base = agentProjectDir(ctx);
      if (!base) return 'Error: no project is open. Open or create a project first.';
      if (ticket !== undefined && !isSafeSegment(ticket)) return `Error: ticket must be a single folder name with no path separators (got "${ticket}").`;
      if (!isSafeSegment(filename)) return `Error: filename must be a plain file name with no path separators (got "${filename}").`;
      try {
        const dir = ticket ? path.join(base, 'outputs', ticket) : path.join(base, 'outputs');
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, filename), content, 'utf-8');
        return `File written: ${path.join(dir, filename)}`;
      } catch (err) {
        return `Error writing file: ${(err as Error).message}`;
      }
    }

    case 'list_files': {
      const { ticket } = call.arguments as { ticket?: string };
      const base = agentProjectDir(ctx);
      if (!base) return 'Error: no project is open. Open or create a project first.';
      if (ticket !== undefined && !isSafeSegment(ticket)) return `Error: ticket must be a single folder name with no path separators (got "${ticket}").`;
      // 'sources' lists the sources/ folder; everything else lists outputs/ or outputs/<ticket>/
      const dir = ticket === 'sources'
        ? path.join(base, 'sources')
        : ticket ? path.join(base, 'outputs', ticket) : path.join(base, 'outputs');
      try {
        const entries = await readdir(dir, { withFileTypes: true });
        const lines = entries.map((e) => `${e.isDirectory() ? '[dir] ' : '      '}${e.name}`);
        return lines.length ? lines.join('\n') : '(empty directory)';
      } catch (err) {
        return `Error listing directory: ${(err as Error).message}`;
      }
    }

    case 'web_search': {
      const { query, count = 5 } = call.arguments as { query: string; count?: number };
      const apiKey = process.env.BRAVE_API_KEY;
      if (!apiKey) {
        return 'web_search requires the BRAVE_API_KEY environment variable to be set. Get a free key at https://brave.com/search/api/';
      }
      try {
        await braveThrottle();
        const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${Math.min(count, 10)}`;
        const resp = await fetch(url, {
          headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey },
        });
        if (!resp.ok) return `Search API error: ${resp.status} ${resp.statusText}`;
        const data = await resp.json() as { web?: { results?: Array<{ title: string; url: string; description?: string }> } };
        const results = data.web?.results ?? [];
        if (results.length === 0) return 'No results found.';
        return results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.description ?? ''}`).join('\n\n');
      } catch (err) {
        return `Search error: ${(err as Error).message}`;
      }
    }

    case 'get_current_datetime': {
      const now = new Date();
      return `Current date and time: ${now.toISOString()} (local: ${now.toLocaleString()})`;
    }

    case 'fetch_url': {
      const { url, filename: rawFilename, ticket } = call.arguments as { url: string; filename?: string; ticket?: string };
      if (!url?.trim()) return 'url argument is required.';

      const filename = (() => {
        if (rawFilename?.trim()) return path.basename(rawFilename.trim());
        try {
          const u = new URL(url);
          const base = path.basename(u.pathname) || u.hostname;
          return base.includes('.') ? base : `${base}.html`;
        } catch { return 'fetched-content.html'; }
      })();
      const projectBase = agentProjectDir(ctx);
      if (!projectBase) return 'Error: no project is open. Open or create a project first.';
      if (ticket !== undefined && !isSafeSegment(ticket)) return `Error: ticket must be a single folder name with no path separators (got "${ticket}").`;
      if (!isSafeSegment(filename)) return `Error: filename must be a plain file name with no path separators (got "${filename}").`;
      const outputDir = ticket ? path.join(projectBase, 'outputs', ticket) : path.join(projectBase, 'outputs');
      const dest = path.join(outputDir, filename);

      try {
        const resp = await fetch(url);
        if (!resp.ok) return `Fetch failed: ${resp.status} ${resp.statusText}`;
        const contentType = resp.headers.get('content-type') ?? '';
        const isText = contentType.startsWith('text/') || contentType.includes('json') || contentType.includes('xml') || contentType.includes('javascript');
        await mkdir(path.dirname(dest), { recursive: true });
        if (isText) {
          const body = await resp.text();
          await writeFile(dest, body, 'utf-8');
          return `Saved ${body.length} characters to ${dest}`;
        } else {
          const buf = Buffer.from(await resp.arrayBuffer());
          await writeFile(dest, buf);
          return `Saved ${buf.length} bytes to ${dest}`;
        }
      } catch (err) {
        return `Fetch error: ${(err as Error).message}`;
      }
    }

    case 'request_email_approval': {
      const { email, reason } = call.arguments as { email: string; reason?: string };
      if (!email?.trim()) return 'email argument is required.';
      const store = ctx.emailAllowlistRef.store;
      if (!store) return 'Email allowlist is not configured in this project.';
      const existing = store.get(email.trim());
      if (existing?.status === 'approved') return `${email} is already approved — you can proceed.`;
      if (existing?.status === 'pending')  return `Approval for ${email} is already pending. Please wait for the human to review it in the Allowlist panel.`;
      await store.add({
        email:       email.trim().toLowerCase(),
        status:      'pending',
        requestedBy: agentName,
        reason,
        requestedAt: new Date().toISOString(),
      });
      await ctx.store.append('email_approval_requested', { from: agentName, email: email.trim().toLowerCase(), reason });
      return `Approval request submitted for ${email}. Please wait — the human will review it in the Allowlist panel before you can use it.`;
    }

    case 'list_approved_emails': {
      const store = ctx.emailAllowlistRef.store;
      if (!store) return 'Email allowlist is not configured in this project.';
      return describeApprovedEmails(store.list(), (call.arguments as { search?: string }).search);
    }

    case 'check_email_permissions': {
      const store = ctx.emailAllowlistRef.store;
      if (!store) return 'Email allowlist is not configured in this project.';
      const mine = store.list().filter(e => e.requestedBy === agentName);
      if (mine.length === 0) return 'You have no email permission requests on record.';

      // Only surface entries the agent hasn't been told about yet: pending ones,
      // and approved/rejected ones with no notifiedAt stamp.
      const pending   = mine.filter(e => e.status === 'pending');
      const newlyDone = mine.filter(e => e.status !== 'pending' && !e.notifiedAt);

      if (pending.length === 0 && newlyDone.length === 0) {
        return 'No new updates to your email permission requests since your last check.';
      }

      const lines: string[] = [];
      for (const e of newlyDone) {
        if (e.status === 'approved') lines.push(`APPROVED: ${e.email} — you may now send emails to this address`);
        if (e.status === 'rejected') lines.push(`REJECTED: ${e.email} — do not contact this address`);
      }
      for (const e of pending) {
        lines.push(`PENDING: ${e.email} — still awaiting human review`);
      }

      // Mark newly resolved entries so they won't be reported again
      if (newlyDone.length > 0) {
        await store.markNotified(newlyDone.map(e => e.email));
      }

      return `Email permission updates:\n${lines.join('\n')}`;
    }

    case 'schedule_action': {
      const { label, description, intervalMinutes, cron, delayMinutes } = call.arguments as {
        label: string; description: string; intervalMinutes?: number; cron?: string; delayMinutes?: number;
      };
      const agenda = ctx.agendaStore.store;
      if (!agenda) return 'Agenda scheduling is not available in this project.';
      let repeat: Repeat;
      try { repeat = repeatFromRequest({ intervalMinutes, cron }); } catch (err) { return (err as Error).message; }
      const delaySeconds    = delayMinutes != null ? Math.round(delayMinutes * 60) : undefined;
      const entry = await agenda.add({ agentName, label, description, ...repeat, delaySeconds });
      const nextStr   = new Date(entry.nextRunAt).toLocaleString();
      const repeatStr = repeat.cron ? ` Repeats on cron "${repeat.cron}".`
        : repeat.intervalSeconds ? ` Repeats every ${intervalMinutes} minute(s).` : ' One-off.';
      return `Action "${label}" scheduled (id: ${entry.id}). First run: ${nextStr}.${repeatStr}`;
    }

    case 'list_my_actions': {
      const agenda = ctx.agendaStore.store;
      if (!agenda) return 'Agenda scheduling is not available in this project.';
      const actions = agenda.list(agentName).filter(e => e.enabled);
      if (actions.length === 0) return 'You have no scheduled actions.';
      return actions.map(e => {
        const next   = new Date(e.nextRunAt).toLocaleString();
        const repeat = e.cron ? `cron "${e.cron}"` : e.intervalSeconds ? `every ${Math.round(e.intervalSeconds / 60)} min` : 'once';
        return `- [${e.id}] "${e.label}" (${repeat}) — next: ${next}`;
      }).join('\n');
    }

    case 'cancel_action': {
      const { id } = call.arguments as { id: string };
      const agenda = ctx.agendaStore.store;
      if (!agenda) return 'Agenda scheduling is not available in this project.';
      const entry = agenda.get(id);
      if (!entry) return `No action found with id "${id}".`;
      if (entry.agentName !== agentName) return `Action "${id}" does not belong to you.`;
      await agenda.remove(id);
      return `Action "${entry.label}" cancelled.`;
    }

    default:
      return missingToolMessage(call.name, Boolean(ctx.isTeamsTool?.(DISCOVER_TEAMS.name)));
  }
}
