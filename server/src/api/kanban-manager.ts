import { IncomingMessage, ServerResponse } from 'http';
import { writeFile } from 'fs/promises';
import * as path from 'path';
import { TeamOrchestrator } from '../orchestrator/orchestrator.js';
import { Task } from '../orchestrator/types.js';
import { Board, Ticket } from '../mcp/kanban/types.js';
import type { KanbanChange } from '../mcp/kanban/tools.js';
import { epicsWithProgress, findEpic } from '../mcp/kanban/epics.js';
import { handleEpicRoutes } from './kanban-epics.js';
import type { KanbanStore } from '../mcp/kanban/store.js';
import { log } from '../../../packages/core/src/logger.js';
import { buildBoardSummary } from './api-utils.js';
import { leavesLongRunningInProgress } from '../mcp/kanban/long-running.js';

export interface KanbanManagerDeps {
  getOrchestrator(): TeamOrchestrator;
  agentTicketMap: Map<string, string>;
  agentActivity: Map<string, { activity: string; talkingTo?: string }>;
  resolveAgentName(input: string): string;
  agentIdForName(name: string): string;
  sseBroadcast(data: object): void;
  /**
   * The project's board.
   *
   * One store, owned by the orchestrator. This class used to open the file
   * itself — a second readFile/writeFile/rename alongside the subprocess's —
   * and watch it to notice what the other one wrote.
   */
  getKanbanStore(): KanbanStore | null;
  json(res: ServerResponse, status: number, body: unknown): void;
  readBody(req: IncomingMessage): Promise<string>;
}

export class KanbanManager {
  kanbanPath: string | null;
  private deps: KanbanManagerDeps;

  constructor(kanbanPath: string | null, deps: KanbanManagerDeps) {
    this.kanbanPath = kanbanPath;
    this.deps = deps;
  }

  private get store(): KanbanStore | null { return this.deps.getKanbanStore(); }

  async readKanban(): Promise<Board> {
    const store = this.store;
    if (!store) throw new Error('No project is open, so there is no board.');
    return store.getBoard();
  }

  /**
   * Replace the board, and say so.
   *
   * The broadcast used to come from an fs.watch, because the writer was a
   * different process. With one writer it belongs here, where we know a write
   * happened rather than inferring it from the file changing — so no debounce,
   * and no chance of reading a file that is mid-write.
   */
  async writeKanban(board: Board): Promise<void> {
    const store = this.store;
    if (!store) return;
    await store.replaceBoard(board);
    this.deps.sseBroadcast(boardUpdate(board));
  }

  async readTickets(): Promise<Board['tickets'][string][]> {
    const store = this.store;
    if (!store) return [];
    return store.listTickets();
  }

  async addComment(ticketId: string, author: string, text: string): Promise<void> {
    await this.addTicketComment(ticketId, author, text);
  }

  async updateKanbanColumn(ticketId: string, column: string, closedReason?: 'completed' | 'cancelled'): Promise<void> {
    const store = this.store;
    if (!store) return;

    const ticket = await store.getTicket(ticketId);
    if (!ticket || ticket.column === column) return;
    // These moves are automatic (a task finished, an agent escalated), never
    // an explicit instruction, so a long-running ticket stays where it is.
    if (leavesLongRunningInProgress(ticket, column)) {
      log.info(`[API] Ticket ${ticketId} is long-running — kept in progress rather than → ${column}`);
      return;
    }

    await store.moveTicket(ticketId, column as never, closedReason);
    await this.broadcast();
    log.info(`[API] Ticket ${ticketId} → ${column}${closedReason ? ` (${closedReason})` : ''}`);
    if (column === 'closed') {
      this.unblockDependents(ticketId).catch(() => {});
    }
  }

  async addTicketComment(ticketId: string, author: string, text: string): Promise<void> {
    const store = this.store;
    if (!store) return;
    try {
      await store.addComment(ticketId, author, text);
      await this.broadcast();
    } catch { /* an unknown ticket is not worth failing a turn over */ }
  }

  /** Tell whoever is watching that the board moved. */
  async broadcast(): Promise<void> {
    const store = this.store;
    if (!store) return;
    try {
      this.deps.sseBroadcast(boardUpdate(await store.getBoard()));
    } catch { /* the board still changed; the UI catches up on reload */ }
  }

  /**
   * An agent's board tool changed something. Show it on the dashboard, and
   * when a ticket changed hands, hand the work over.
   */
  async agentChanged(change: KanbanChange): Promise<void> {
    await this.broadcast();
    if (change.tool !== 'assign_ticket' || !change.ticketId) return;
    const ticket = await this.store?.getTicket(change.ticketId);
    if (ticket) this.handOver(ticket, change.previousAssignee, change.by ?? 'someone');
  }

  /**
   * A ticket has a new assignee. The old one is no longer working on it, so
   * finishing their task must not close it, and they are told; the new one
   * starts if it is in progress, and is told either way.
   */
  handOver(ticket: Ticket, previousAssignee: string | undefined, by: string): void {
    const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
    if (previousAssignee) {
      const prevId = this.deps.agentIdForName(this.deps.resolveAgentName(previousAssignee));
      if (this.deps.agentTicketMap.get(prevId) === ticket.id) this.deps.agentTicketMap.delete(prevId);
      if (!same(previousAssignee, by) && !same(previousAssignee, ticket.assignee)) {
        this.notifyAgent(previousAssignee,
          `${by} has reassigned ${ticket.id}: "${ticket.title}" to ${ticket.assignee ?? 'nobody'}. You no longer need to work on it.`);
      }
    }
    if (!ticket.assignee) return;
    if (ticket.column === 'in_progress') {
      this.dispatchTicket(ticket).catch(() => {});
    } else if (!same(ticket.assignee, by)) {
      this.notifyAgent(ticket.assignee,
        `${by} has assigned ${ticket.id}: "${ticket.title}" to you. It is in "${ticket.column}".`);
    }
  }

  async unblockDependents(completedId: string): Promise<void> {
    const store = this.store;
    if (!store) return;

    // The store already works out which tickets this frees and hands them
    // back. This method used to repeat that whole loop against its own copy
    // of the file.
    const unblocked = await store.unblockDependents(completedId);
    if (unblocked.length) await this.broadcast();

    for (const ticket of unblocked) {
      log.info(`[API] ${ticket.id} unblocked by completion of ${completedId} → ready`);
      if (!ticket.assignee) continue;
      this.notifyAgent(ticket.assignee,
        `Good news! ${completedId} has been completed, which unblocks your ticket ${ticket.id}: "${ticket.title}". It's now ready to start.`,
      );
    }
  }

  private notifyAgent(assignee: string, message: string): void {
    const orch      = this.deps.getOrchestrator();
    const agentName = this.deps.resolveAgentName(assignee);
    const isKnown   = orch.listAgents().some(a => a.name.toLowerCase() === agentName.toLowerCase());
    if (isKnown) orch.humanMessage(agentName, message).catch(() => {});
  }

  async nudgeStaleTickets(): Promise<void> {
    if (!this.kanbanPath) return;
    const board   = await this.readKanban();
    const STALE   = 30 * 60 * 1000;
    const now     = Date.now();
    const orch    = this.deps.getOrchestrator();
    for (const ticket of Object.values(board.tickets)) {
      if (ticket.column !== 'in_progress' && ticket.column !== 'blocked') continue;
      if (!ticket.assignee || ticket.longRunning) continue;
      const age = now - new Date(ticket.updatedAt).getTime();
      if (age < STALE) continue;
      const agentName = this.deps.resolveAgentName(ticket.assignee);
      const isKnown   = orch.listAgents().some(a => a.name.toLowerCase() === agentName.toLowerCase());
      if (!isKnown) continue;
      if (orch.isSleeping(agentName)) continue; // or the nudges pile up for waking
      const activity = this.deps.agentActivity.get(agentName)?.activity ?? '';
      if (activity.toLowerCase().includes('working')) continue;
      const blockers = (ticket.blockedBy ?? []).join(', ');
      const msg = ticket.column === 'blocked' && blockers
        ? `Checking in on ${ticket.id}: "${ticket.title}". It's blocked on [${blockers}]. Are those blockers resolved? If so, update the ticket status.`
        : `Checking in on ${ticket.id}: "${ticket.title}". It's been in progress for a while. Any updates? Please close it if done, or add a comment on current status.`;
      orch.humanMessage(agentName, msg).catch(() => {});
      log.info(`[API] Nudged ${agentName} about stale ticket ${ticket.id}`);
    }
  }

  async dispatchUnstartedTickets(): Promise<void> {
    if (!this.kanbanPath) return;
    const board = await this.readKanban();
    for (const ticket of Object.values(board.tickets)) {
      if (ticket.column === 'in_progress' && ticket.assignee) {
        this.deps.agentTicketMap.set(this.deps.agentIdForName(ticket.assignee), ticket.id);
        await this.dispatchTicket(ticket);
      }
    }
  }

  async dispatchTicket(ticket: { id: string; title: string; description: string; assignee?: string; priority?: string; tags?: string[]; comments?: import('../mcp/kanban/types.js').Comment[]; lastTaskId?: string; threadId?: string; longRunning?: boolean }): Promise<void> {
    if (!ticket.assignee) return;
    const orch      = this.deps.getOrchestrator();
    const agentName = this.deps.resolveAgentName(ticket.assignee);
    const isKnown   = orch.listAgents().some(a => a.name.toLowerCase() === agentName.toLowerCase());
    if (!isKnown) return;

    const alreadyActive = (orch.listTasks() as Task[]).some(
      t => t.status === 'active' && t.assignedTo.toLowerCase() === agentName.toLowerCase()
        && t.description.includes(ticket.id),
    );
    if (alreadyActive) return;

    // Build the task briefing, including prior comments if any
    const priorComments = ticket.comments ?? [];
    const commentsSection = priorComments.length > 0
      ? `\n\n## Activity log\n${priorComments.map(c => `- [${c.ts.slice(0, 16).replace('T', ' ')}] ${c.author}: ${c.text}`).join('\n')}`
      : '';

    const longRunningNote = ticket.longRunning
      ? '\n\nThis is a long-running ticket: leave it in "in_progress" when you finish a piece of it. '
        + 'Record progress with add_comment, and only move it if you are explicitly told to.'
      : '';

    const projectName = ticket.id;
    const description = `Work on ticket ${ticket.id}: ${ticket.title}${ticket.description ? `\n\n${ticket.description}` : ''}${longRunningNote}${commentsSection}`;
    // Re-dispatch: seed from the previous task's thread (full history, no limit).
    // First dispatch: seed from the ticket's origin thread (where it was created/discussed), or general.
    const sourceThreadId   = ticket.lastTaskId ?? ticket.threadId ?? 'general';
    const sourceThreadLimit = ticket.lastTaskId ? undefined : 6;
    await orch.humanAssignTask(agentName, description, undefined, projectName, ticket.id, sourceThreadId, sourceThreadLimit);
    this.deps.agentTicketMap.set(this.deps.agentIdForName(agentName), ticket.id);

    const stored = (orch.listTasks() as Task[]).find(
      t => t.assignedTo.toLowerCase() === agentName.toLowerCase() && t.description.includes(ticket.id),
    );
    if (stored && this.kanbanPath) {
      try {
        const board = await this.readKanban();
        const kt = board.tickets[ticket.id];
        if (kt) {
          kt.projectName   = stored.projectName ?? projectName;
          if (stored.projectFolder) kt.projectFolder = stored.projectFolder;
          kt.lastTaskId    = stored.id;   // enables thread seeding on next dispatch
          kt.updatedAt     = new Date().toISOString();
          await this.writeKanban(board);
        }
      } catch { /* non-fatal */ }

      try {
        const readme = [
          `# ${ticket.id}: ${ticket.title}`,
          '',
          `**Priority:** ${ticket.priority ?? 'medium'}`,
          ticket.assignee ? `**Assignee:** ${ticket.assignee}` : '',
          (ticket.tags?.length ?? 0) > 0 ? `**Tags:** ${ticket.tags!.join(', ')}` : '',
          '',
          '## Description',
          '',
          ticket.description || '(none)',
          '',
          '## Instructions',
          '',
          'Save all outputs, artefacts, and notes in this folder.',
          'Use `write_file`, `read_file`, and `list_files` to manage files here.',
        ].filter(l => l !== undefined).join('\n');
        await writeFile(path.join(stored.projectFolder!, 'README.md'), readme, 'utf-8');
      } catch { /* non-fatal */ }
    }
    log.info(`[API] Dispatched ${ticket.id} → ${agentName} (project: ${stored?.projectFolder ?? '?'})`);
  }

  async handleRoutes(pathname: string, method: string, url: URL, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const { json, readBody } = this.deps;

    const epics = { store: this.kanbanPath ? this.store : null, json, readBody, changed: () => this.broadcast() };
    if (await handleEpicRoutes(pathname, method, req, res, epics)) return true;

    if (pathname === '/api/kanban') {
      if (!this.kanbanPath) { json(res, 404, { error: 'Kanban not configured' }); return true; }
      const includeBacklog = url.searchParams.get('includeBacklog') === 'true';
      const board = await this.readKanban();
      json(res, 200, buildBoardSummary(board, includeBacklog));
      return true;
    }

    if (pathname === '/api/kanban/tickets' && method === 'GET') {
      if (!this.kanbanPath) { json(res, 404, { error: 'Kanban not configured' }); return true; }
      const tickets = await this.readTickets();
      json(res, 200, { tickets });
      return true;
    }

    if (pathname === '/api/kanban/tickets' && method === 'POST') {
      if (!this.kanbanPath) { json(res, 404, { error: 'Kanban not configured' }); return true; }
      const body   = await readBody(req);
      const fields = JSON.parse(body) as {
        title: string; description?: string; priority?: string;
        column?: string; assignee?: string; tags?: string[]; blockedBy?: string[];
        longRunning?: boolean; epicId?: string;
      };
      if (!fields.title?.trim()) { json(res, 400, { error: 'Title is required' }); return true; }
      const board = await this.readKanban();
      const epic  = fields.epicId ? findEpic(board, fields.epicId) : undefined;
      if (fields.epicId && !epic) { json(res, 400, { error: `Epic "${fields.epicId}" not found` }); return true; }
      const norm  = fields.title.trim().toLowerCase();
      const dup   = Object.values(board.tickets).find(t => t.title.toLowerCase() === norm);
      if (dup) { json(res, 409, { error: `Ticket already exists: ${dup.id} — "${dup.title}"`, existing: dup }); return true; }
      const id    = `TKT-${String(board.nextSeq).padStart(3, '0')}`;
      board.nextSeq++;
      const now   = new Date().toISOString();
      board.tickets[id] = {
        id,
        title:       fields.title.trim(),
        description: fields.description ?? '',
        priority:    (fields.priority ?? 'medium') as never,
        column:      (fields.column ?? 'backlog') as never,
        creator:     'human',
        assignee:    fields.assignee || undefined,
        tags:        fields.tags ?? [],
        blockedBy:   fields.blockedBy?.length ? fields.blockedBy : undefined,
        ...(fields.longRunning ? { longRunning: true } : {}),
        ...(epic ? { epicId: epic.id } : {}),
        comments:    [],
        createdAt:   now,
        updatedAt:   now,
      };
      await this.writeKanban(board);
      json(res, 201, board.tickets[id]);
      if (board.tickets[id].column === 'in_progress' && board.tickets[id].assignee) {
        this.dispatchTicket(board.tickets[id]).catch(() => {});
      }
      return true;
    }

    if (pathname === '/api/kanban/tickets') {
      if (!this.kanbanPath) { json(res, 404, { error: 'Kanban not configured' }); return true; }
      const board    = await this.readKanban();
      const column   = url.searchParams.get('column') ?? undefined;
      const assignee = url.searchParams.get('assignee') ?? undefined;
      let tickets    = Object.values(board.tickets);
      if (column)   tickets = tickets.filter((t) => t.column === column);
      if (assignee) tickets = tickets.filter((t) => t.assignee === assignee);
      json(res, 200, tickets);
      return true;
    }

    if (pathname.match(/^\/api\/kanban\/tickets\/[^/]+\/comments$/) && method === 'POST') {
      if (!this.kanbanPath) { json(res, 404, { error: 'Kanban not configured' }); return true; }
      const id     = pathname.replace('/api/kanban/tickets/', '').replace('/comments', '');
      const body   = await readBody(req);
      const { author, text } = JSON.parse(body) as { author: string; text: string };
      if (!text?.trim()) { json(res, 400, { error: 'Text is required' }); return true; }
      const board  = await this.readKanban();
      const ticket = board.tickets[id];
      if (!ticket) { json(res, 404, { error: `Ticket "${id}" not found` }); return true; }
      const comment = { id: `c${Date.now()}`, author: author?.trim() || 'human', text: text.trim(), ts: new Date().toISOString() };
      ticket.comments.push(comment);
      ticket.updatedAt = comment.ts;
      await this.writeKanban(board);
      json(res, 201, comment);
      if (ticket.assignee) {
        this.notifyAgent(ticket.assignee,
          `New comment on your ticket ${ticket.id}: "${ticket.title}" from ${comment.author}: "${comment.text}"`,
        );
      }
      return true;
    }

    if (pathname.startsWith('/api/kanban/tickets/') && method === 'PATCH') {
      if (!this.kanbanPath) { json(res, 404, { error: 'Kanban not configured' }); return true; }
      const id     = pathname.replace('/api/kanban/tickets/', '');
      const body   = await readBody(req);
      const fields = JSON.parse(body) as Partial<{
        title: string; description: string; priority: string;
        column: string; closedReason: 'completed' | 'cancelled';
        assignee: string | null; tags: string[]; blockedBy: string[];
        longRunning: boolean; epicId: string | null;
      }>;
      const board  = await this.readKanban();
      const ticket = board.tickets[id];
      if (!ticket) { json(res, 404, { error: `Ticket "${id}" not found` }); return true; }
      if (fields.epicId !== undefined) {
        const epic = fields.epicId ? findEpic(board, fields.epicId) : undefined;
        if (fields.epicId && !epic) { json(res, 400, { error: `Epic "${fields.epicId}" not found` }); return true; }
        if (epic) ticket.epicId = epic.id; else delete ticket.epicId;
      }
      const prevColumn   = ticket.column;
      const prevAssignee = ticket.assignee;
      if (fields.title       !== undefined) ticket.title       = fields.title;
      if (fields.description !== undefined) ticket.description = fields.description;
      if (fields.priority    !== undefined) ticket.priority    = fields.priority as never;
      if (fields.column      !== undefined) {
        ticket.column = fields.column as never;
        if (fields.column === 'closed') {
          ticket.closedReason = fields.closedReason ?? 'completed';
        } else {
          delete ticket.closedReason;
        }
      }
      if (fields.assignee    !== undefined) ticket.assignee    = fields.assignee ?? undefined;
      if (fields.tags        !== undefined) ticket.tags        = fields.tags;
      if (fields.blockedBy   !== undefined) ticket.blockedBy   = fields.blockedBy;
      if (fields.longRunning !== undefined) ticket.longRunning = fields.longRunning;
      ticket.updatedAt = new Date().toISOString();
      await this.writeKanban(board);
      json(res, 200, ticket);
      const columnChanged   = fields.column   !== undefined && prevColumn   !== ticket.column;
      const assigneeChanged = fields.assignee !== undefined && prevAssignee !== ticket.assignee;
      if (columnChanged && ticket.column === 'closed') {
        this.unblockDependents(id).catch(() => {});
      }
      if (assigneeChanged) {
        this.handOver(ticket, prevAssignee, 'The human');
      } else if (ticket.column === 'in_progress' && ticket.assignee && columnChanged) {
        this.dispatchTicket(ticket).catch(() => {});
      } else if (columnChanged && ticket.assignee) {
        this.notifyAgent(ticket.assignee,
          `Your ticket ${ticket.id}: "${ticket.title}" has been moved to ${ticket.column}.`,
        );
      }
      return true;
    }

    if (pathname.startsWith('/api/kanban/tickets/')) {
      if (!this.kanbanPath) { json(res, 404, { error: 'Kanban not configured' }); return true; }
      const id     = pathname.replace('/api/kanban/tickets/', '');
      const board  = await this.readKanban();
      const ticket = board.tickets[id];
      if (!ticket) { json(res, 404, { error: `Ticket "${id}" not found` }); return true; }
      json(res, 200, ticket);
      return true;
    }

    return false;
  }
}

/** The message that tells the dashboard what the board looks like now. */
export function boardUpdate(board: Board): { type: 'kanban_update'; tickets: Ticket[]; epics: ReturnType<typeof epicsWithProgress> } {
  return { type: 'kanban_update', tickets: Object.values(board.tickets), epics: epicsWithProgress(board) };
}
