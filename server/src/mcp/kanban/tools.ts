// ── The kanban board, as tools ───────────────────────────────────────────────
//
// These used to be an MCP server in its own process, spawned over stdio with
// a path to the board. That cost a subprocess per project, and worse: the
// runner kept its own copy of the board-reading code and a file watcher to
// notice writes the other process made. Two writers, one JSON file, no
// locking — the shape that loses updates.
//
// They are ordinary in-process tools now. The watcher is gone because there
// is nothing left to watch, and KanbanStore is the only thing that touches
// the board.

import { KanbanStore } from './store.js';
import { ClosedReason, Column, Priority } from './types.js';
import { leavesLongRunningInProgress } from './long-running.js';
import { kanbanTools, KANBAN_TOOL_NAMES, UPFRONT_KANBAN_TOOLS, type KanbanTool } from '../../../../packages/core/src/tools/kanban.js';

export { kanbanTools, KANBAN_TOOL_NAMES, UPFRONT_KANBAN_TOOLS, type KanbanTool };

/** What changed on the board, for whoever has to act on it. */
export interface KanbanChange {
  tool: string;
  ticketId?: string;
  /** Set by assign_ticket: who has it now, and who had it before. */
  assignee?: string;
  previousAssignee?: string;
  /** The agent that made the change. */
  by?: string;
}

/** What a call knows beyond the board: who is calling, and who is on the team. */
export interface KanbanCallContext {
  /** The agent making the call. */
  agent?: string;
  /** The team member a name means, matched loosely, or null for nobody. */
  resolveMember?(name: string): string | null;
  /** Everyone a ticket can go to, for the error when a name matches nobody. */
  members?(): string[];
  /** Told after every change to the board. */
  changed?(change: KanbanChange): void;
}

/**
 * The team member a name means: exact first, then ignoring case, then a
 * unique first name ("Sam" for "Sam Lee"). "human", "me" and "the human"
 * mean the person running the team. Null when it means nobody, or several.
 */
export function matchMember(asked: string, agents: string[], humanName: string): string | null {
  const want = asked.trim().toLowerCase();
  if (!want) return null;
  if (['human', 'the human', humanName.toLowerCase()].includes(want)) return humanName;
  const exact = agents.find((a) => a === asked.trim()) ?? agents.find((a) => a.toLowerCase() === want);
  if (exact) return exact;
  const byFirst = agents.filter((a) => a.toLowerCase().split(/\s+/)[0] === want);
  return byFirst.length === 1 ? byFirst[0]! : null;
}

const READS = new Set(['get_board', 'get_ticket', 'list_tickets', 'list_epics']);

/** Run one of them. Separated from any transport so it can be tested. */
export async function handleKanbanCall(
  name: string, args: Record<string, unknown>, store: KanbanStore, ctx: KanbanCallContext = {},
): Promise<unknown> {
  const said = await runKanbanCall(name, args, store, ctx);
  if (!READS.has(name) && said.change) ctx.changed?.({ tool: name, ...(ctx.agent ? { by: ctx.agent } : {}), ...said.change });
  return said.result;
}

/** A ticket id, under any of the names models reach for. */
const ticketArg = (args: Record<string, unknown>): string | undefined =>
  (args['id'] ?? args['ticket_id'] ?? args['ticket']) as string | undefined;

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

async function runKanbanCall(
  name: string, args: Record<string, unknown>, store: KanbanStore, ctx: KanbanCallContext,
): Promise<{ result: unknown; change?: Omit<KanbanChange, 'tool' | 'by'> }> {
  switch (name) {
    case 'get_board': {
      const board = await store.getBoardSummary();
      const { closed: _closed, ...visible } = board;
      return { result: visible };
    }

    case 'create_ticket': {
      const title = str(args['title'])?.trim();
      if (!title) throw new Error('title is required and cannot be empty');
      const existing = store.findByTitle(title);
      if (existing) {
        return { result: `Ticket already exists — ${existing.id}: "${existing.title}" (${existing.column}). No duplicate created.` };
      }
      const ticket = await store.createTicket({
        title,
        description: args['description'] as string,
        priority:    args['priority'] as Priority | undefined,
        creator:     args['creator'] as string,
        assignee:    args['assignee'] as string | undefined,
        tags:        args['tags'] as string[] | undefined,
        threadId:    args['thread_id'] as string | undefined,
        longRunning: args['long_running'] as boolean | undefined,
        epic:        str(args['epic']),
      });
      const inEpic = ticket.epicId ? ` in ${ticket.epicId}` : '';
      return { result: `Created ${ticket.id}: "${ticket.title}" in backlog${inEpic}.`, change: { ticketId: ticket.id } };
    }

    case 'get_ticket': {
      // Models reach for ticket_id as often as id; answering "undefined not
      // found" sends them round again with the same mistake.
      const id = ticketArg(args);
      if (!id) throw new Error('id is required, e.g. { "id": "TKT-001" }');
      const ticket = await store.getTicket(id);
      if (!ticket) throw new Error(`Ticket "${id}" not found`);
      // Closed tickets stay off the board, but "not found" for one that
      // existed reads as a fault, and agents retried it.
      if (ticket.column === 'closed') {
        return { result: `${ticket.id} "${ticket.title}" is closed (${ticket.closedReason ?? 'completed'}). `
          + 'There is nothing left to do on it.' };
      }
      return { result: ticket };
    }

    case 'list_tickets': {
      const col = args['column'] as Column | undefined;
      if (col === 'closed') return { result: [] };
      const epicRef = str(args['epic'])?.trim();
      const tickets = await store.listTickets({
        column:   col,
        assignee: args['assignee'] as string | undefined,
        tag:      args['tag'] as string | undefined,
        ...(epicRef ? { epicId: store.epicFor(epicRef).id } : {}),
      });
      return { result: tickets.filter(t => t.column !== 'closed') };
    }

    case 'move_ticket': {
      const id     = ticketArg(args) as string;
      const col    = args['column'] as Column;
      const reason = args['closed_reason'] as ClosedReason | undefined;
      const current = await store.getTicket(id);
      if (current && leavesLongRunningInProgress(current, col) && args['instructed'] !== true) {
        return { result: `${current.id} is a long-running ticket, so it stays in "in_progress". `
          + 'Only move it if you have been explicitly told to — then call move_ticket again with instructed: true. '
          + 'To record progress, use add_comment instead.' };
      }
      const ticket = await store.moveTicket(id, col, reason);
      const suffix = ticket.closedReason ? ` (${ticket.closedReason})` : '';
      return { result: `Moved ${ticket.id} to "${ticket.column}"${suffix}.`, change: { ticketId: ticket.id } };
    }

    case 'assign_ticket':
      return assign(args, store, ctx);

    case 'update_ticket': {
      const epic = args['epic'];
      const ticket = await store.updateTicket(ticketArg(args) as string, {
        title:       args['title'] as string | undefined,
        description: args['description'] as string | undefined,
        priority:    args['priority'] as Priority | undefined,
        tags:        args['tags'] as string[] | undefined,
        longRunning: args['long_running'] as boolean | undefined,
        ...(typeof epic === 'string' || epic === null ? { epic } : {}),
      });
      return { result: `Updated ${ticket.id}${ticket.epicId ? ` (in ${ticket.epicId})` : ''}.`, change: { ticketId: ticket.id } };
    }

    case 'add_comment': {
      const ticket = await store.addComment(
        ticketArg(args) as string,
        args['author'] as string,
        args['text'] as string,
      );
      return { result: `Comment added to ${ticket.id}.`, change: { ticketId: ticket.id } };
    }

    case 'delete_ticket': {
      const id = ticketArg(args) as string;
      await store.deleteTicket(id);
      return { result: `Deleted ${id}.`, change: { ticketId: id } };
    }

    case 'add_blocker': {
      const ticket = await store.addBlocker(ticketArg(args) as string, args['blocker_id'] as string);
      return {
        result: `${ticket.id} is now blocked by ${args['blocker_id']}. blockedBy: [${(ticket.blockedBy ?? []).join(', ')}]`,
        change: { ticketId: ticket.id },
      };
    }

    case 'remove_blocker': {
      const ticket = await store.removeBlocker(ticketArg(args) as string, args['blocker_id'] as string);
      const remaining = ticket.blockedBy ?? [];
      return {
        result: remaining.length === 0
          ? `Removed blocker from ${ticket.id}. All blockers cleared — ticket is now ready.`
          : `Removed blocker from ${ticket.id}. Remaining blockers: [${remaining.join(', ')}]`,
        change: { ticketId: ticket.id },
      };
    }

    case 'list_epics': {
      const all = await store.listEpics();
      const epics = args['include_closed'] === true ? all : all.filter((e) => !e.closed);
      if (!epics.length) return { result: all.length ? 'Every epic is closed.' : 'There are no epics yet.' };
      return { result: epics };
    }

    case 'create_epic': {
      const title = str(args['title'])?.trim();
      if (!title) throw new Error('title is required and cannot be empty');
      const before = (await store.listEpics()).length;
      const epic = await store.createEpic({ title, description: str(args['description']) });
      if ((await store.listEpics()).length === before) {
        return { result: `Epic already exists — ${epic.id}: "${epic.title}". No duplicate created.` };
      }
      return { result: `Created ${epic.id}: "${epic.title}". Put tickets in it with the epic field of create_ticket or update_ticket.`, change: {} };
    }

    case 'update_epic': {
      const ref = str(args['epic'] ?? args['id']);
      if (!ref) throw new Error('epic is required: its ID (e.g. EPIC-001) or title');
      const epic = await store.updateEpic(ref, {
        title:       str(args['title']),
        description: str(args['description']),
        closed:      typeof args['closed'] === 'boolean' ? args['closed'] : undefined,
      });
      return { result: `Updated ${epic.id}${epic.closed ? ' (closed)' : ''}.`, change: {} };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

/**
 * Give a ticket to someone else. The name has to be someone on the team, or
 * the work goes to nobody without anyone noticing; and the reason goes on
 * the ticket, so whoever picks it up can see why it came to them.
 */
async function assign(
  args: Record<string, unknown>, store: KanbanStore, ctx: KanbanCallContext,
): Promise<{ result: unknown; change?: Omit<KanbanChange, 'tool' | 'by'> }> {
  const id = ticketArg(args);
  if (!id) throw new Error('id is required, e.g. { "id": "TKT-001", "assignee": "Sam" }');
  const asked = str(args['assignee'] ?? args['agent'] ?? args['to'])?.trim();
  if (!asked) throw new Error('assignee is required: the name of the team member to give the ticket to');

  const assignee = ctx.resolveMember ? ctx.resolveMember(asked) : asked;
  if (!assignee) {
    const team = ctx.members?.() ?? [];
    throw new Error(`Nobody called "${asked}" is on the team.${team.length ? ` Choose one of: ${team.join(', ')}.` : ''}`);
  }

  const current = await store.getTicket(id);
  if (!current) throw new Error(`Ticket "${id}" not found`);
  if (current.assignee?.toLowerCase() === assignee.toLowerCase()) {
    return { result: `${current.id} is already assigned to ${current.assignee}.` };
  }

  const { ticket, previousAssignee } = await store.assignTicket(id, assignee);
  const reason = str(args['reason'])?.trim();
  const by = ctx.agent ?? 'unknown';
  await store.addComment(ticket.id, by,
    `Reassigned from ${previousAssignee ?? 'nobody'} to ${assignee}${reason ? `: ${reason}` : '.'}`);

  const starts = ticket.column === 'in_progress' ? ' It is in progress, so they start on it now.' : '';
  return {
    result: `Assigned ${ticket.id} to ${assignee}${previousAssignee ? ` (was ${previousAssignee})` : ''}. They have been told.${starts}`,
    change: { ticketId: ticket.id, assignee, ...(previousAssignee ? { previousAssignee } : {}) },
  };
}
