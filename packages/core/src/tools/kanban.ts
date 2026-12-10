// ── The kanban board's tools, as the model sees them ─────────────────────────
//
// Definitions only; the runner's mcp/kanban/tools.ts runs them. Here so that
// anything showing an agent's tool list — the agent library's preview — reads
// the same list the runner sends.

import type { ToolDefinition } from './types.js';

const COLUMNS = ['backlog', 'ready', 'in_progress', 'blocked', 'review', 'closed'];
const CLOSED_REASONS = ['completed', 'cancelled'];
const PRIORITIES = ['low', 'medium', 'high', 'critical'];

/** One tool, in the shape both the agent tool list and a test want. */
export interface KanbanTool {
  name: string;
  description: string;
  inputSchema: ToolDefinition['parameters'];
}

/**
 * The ones worth spending prompt on.
 *
 * Reading the board, reading a ticket and moving it across are the hot path,
 * and an agent that has to go looking for them will not bother — get_board
 * and list_tickets give titles, so the work itself is in get_ticket.
 * Reassigning is here too: handing work on is how a team divides it, and an
 * agent that can't see the tool says "someone else should do this" instead.
 * The rest — blockers, deletion, epics — are occasional, and tool search
 * finds them when they are wanted. As an MCP server all eleven were namespaced
 * into the searchable pool, which made that choice by accident rather than
 * on purpose.
 */
export const UPFRONT_KANBAN_TOOLS = [
  'get_board', 'list_tickets', 'get_ticket', 'create_ticket', 'move_ticket', 'assign_ticket',
] as const;

const EPIC_FIELD = 'The epic this ticket belongs to: its ID (e.g. EPIC-001) or exact title. list_epics shows them.';

export const kanbanTools = (): KanbanTool[] => [
  {
    name: 'get_board',
    description: 'Get a summary of the kanban board showing all columns and their tickets.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'create_ticket',
    description: 'Create a new ticket in the backlog.',
    inputSchema: {
      type: 'object',
      properties: {
        title:       { type: 'string', description: 'Short title for the ticket.' },
        description: { type: 'string', description: 'Full description of the work.' },
        priority:    { type: 'string', enum: PRIORITIES, description: 'Priority level.' },
        creator:     { type: 'string', description: 'Name of the person or agent creating this ticket.' },
        assignee:    { type: 'string', description: 'Name of the person or agent to assign to (optional).' },
        tags:        { type: 'array', items: { type: 'string' }, description: 'Optional tags/labels.' },
        long_running: { type: 'boolean', description: 'True for work expected to take many hours or days. Long-running tickets are not chased for status updates.' },
        epic:        { type: 'string', description: `${EPIC_FIELD} Optional.` },
        thread_id:   { type: 'string', description: 'Conversation thread key this ticket originates from. Injected automatically — do not set manually.' },
      },
      required: ['title', 'description', 'creator'],
    },
  },
  {
    name: 'get_ticket',
    description: 'Get full details of a ticket — its description, comments and blockers. Use this to read the work itself; the board and list only give titles.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Ticket ID, e.g. TKT-001.' },
      },
      required: ['id'],
    },
  },
  {
    name: 'list_tickets',
    description: 'List tickets, optionally filtered by column, assignee, tag or epic.',
    inputSchema: {
      type: 'object',
      properties: {
        column:   { type: 'string', enum: COLUMNS, description: 'Filter by column.' },
        assignee: { type: 'string', description: 'Filter by assignee name.' },
        tag:      { type: 'string', description: 'Filter by tag.' },
        epic:     { type: 'string', description: 'Filter by epic ID or title.' },
      },
    },
  },
  {
    name: 'move_ticket',
    description: 'Move a ticket to a different column. Use "review" before closing; move back to "in_progress" if review fails. When moving to "closed", set closed_reason to "completed" or "cancelled". A long-running ticket stays in "in_progress" unless you have been explicitly told to move it.',
    inputSchema: {
      type: 'object',
      properties: {
        id:            { type: 'string', description: 'Ticket ID.' },
        column:        { type: 'string', enum: COLUMNS, description: 'Destination column.' },
        closed_reason: { type: 'string', enum: CLOSED_REASONS, description: 'Required when moving to "closed". Use "completed" for finished work or "cancelled" to abandon.' },
        instructed:    { type: 'boolean', description: 'Set true only when you have been explicitly told to move this long-running ticket out of "in_progress". Not needed for other tickets.' },
      },
      required: ['id', 'column'],
    },
  },
  {
    name: 'assign_ticket',
    description: 'Assign or reassign a ticket to a team member, yourself included. The new assignee is told, and '
      + 'if the ticket is in progress they start on it straight away; the previous assignee stops being responsible '
      + 'for it. Give a reason so the ticket\'s history says why it changed hands.',
    inputSchema: {
      type: 'object',
      properties: {
        id:       { type: 'string', description: 'Ticket ID.' },
        assignee: { type: 'string', description: 'Name of the team member to give it to, or "human" for the person running the team.' },
        reason:   { type: 'string', description: 'Why it is being reassigned, in a sentence. Recorded as a comment on the ticket.' },
      },
      required: ['id', 'assignee'],
    },
  },
  {
    name: 'update_ticket',
    description: 'Update a ticket\'s title, description, priority, tags, epic, or long-running flag.',
    inputSchema: {
      type: 'object',
      properties: {
        id:          { type: 'string', description: 'Ticket ID.' },
        // Each field is optional and only the ones given are changed, so each
        // has to say so — a model reading a bare `{type: string}` has no way
        // to know whether leaving it out clears the value.
        title:       { type: 'string', description: 'New title. Omit to leave it alone.' },
        description: { type: 'string', description: 'New description. Omit to leave it alone.' },
        priority:    { type: 'string', enum: PRIORITIES, description: 'New priority. Omit to leave it alone.' },
        tags:        { type: 'array', items: { type: 'string' }, description: 'Replaces the existing tags. Omit to leave them alone.' },
        long_running: { type: 'boolean', description: 'True for work expected to take many hours or days, so it is not chased for status updates. Omit to leave it alone.' },
        epic:        { type: 'string', description: `${EPIC_FIELD} An empty string takes it out of its epic. Omit to leave it alone.` },
      },
      required: ['id'],
    },
  },
  {
    name: 'add_comment',
    description: 'Add a comment or note to a ticket.',
    inputSchema: {
      type: 'object',
      properties: {
        id:     { type: 'string', description: 'Ticket ID.' },
        author: { type: 'string', description: 'Name of the commenter.' },
        text:   { type: 'string', description: 'Comment text.' },
      },
      required: ['id', 'author', 'text'],
    },
  },
  {
    name: 'delete_ticket',
    description: 'Permanently delete a ticket.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Ticket ID.' },
      },
      required: ['id'],
    },
  },
  {
    name: 'add_blocker',
    description: 'Mark ticket B as blocked by ticket A (A must complete before B can start). The ticket is automatically moved to "blocked" column.',
    inputSchema: {
      type: 'object',
      properties: {
        id:        { type: 'string', description: 'Ticket ID to block (the dependent).' },
        blocker_id: { type: 'string', description: 'Ticket ID that must complete first (the dependency).' },
      },
      required: ['id', 'blocker_id'],
    },
  },
  {
    name: 'remove_blocker',
    description: 'Remove a blocker from a ticket. If all blockers are removed, move it back to "ready".',
    inputSchema: {
      type: 'object',
      properties: {
        id:        { type: 'string', description: 'Ticket ID.' },
        blocker_id: { type: 'string', description: 'Blocker ticket ID to remove.' },
      },
      required: ['id', 'blocker_id'],
    },
  },
  {
    name: 'list_epics',
    description: 'List the epics — larger pieces of work that tickets belong to — with how complete each is: '
      + 'tickets done out of those not cancelled, and how many are in progress.',
    inputSchema: {
      type: 'object',
      properties: {
        include_closed: { type: 'boolean', description: 'Include epics that have been closed. Default false.' },
      },
    },
  },
  {
    name: 'create_epic',
    description: 'Create an epic: a larger piece of work that several tickets make up. Put tickets in it with '
      + 'the epic field of create_ticket or update_ticket. How complete it is comes from its tickets.',
    inputSchema: {
      type: 'object',
      properties: {
        title:       { type: 'string', description: 'Short title for the epic.' },
        description: { type: 'string', description: 'What the epic is for, and what done looks like.' },
      },
      required: ['title'],
    },
  },
  {
    name: 'update_epic',
    description: 'Change an epic\'s title or description, or close it when it is finished with. Closing keeps its tickets and history.',
    inputSchema: {
      type: 'object',
      properties: {
        epic:        { type: 'string', description: 'Epic ID or exact title.' },
        title:       { type: 'string', description: 'New title. Omit to leave it alone.' },
        description: { type: 'string', description: 'New description. Omit to leave it alone.' },
        closed:      { type: 'boolean', description: 'True to close it, false to reopen it. Omit to leave it alone.' },
      },
      required: ['epic'],
    },
  },
];

/** Every tool this module offers. The one list, so nothing drifts. */
export const KANBAN_TOOL_NAMES: readonly string[] = kanbanTools().map((t) => t.name);
