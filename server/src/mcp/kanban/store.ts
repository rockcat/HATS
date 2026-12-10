import * as fs from 'fs/promises';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import type { DatabaseSync } from 'node:sqlite';
import { Board, ClosedReason, Column, Comment, Epic, Priority, Ticket } from './types.js';
import { dbPathFor, hasImported, markImported, openProjectDb } from '../../store/project-db.js';
import { ensureBoardSchema, readBoard, writeBoard } from './board-db.js';
import { epicIdFor, epicsWithProgress, nextEpicSeq, requireEpic, type EpicWithProgress } from './epics.js';

const EMPTY_BOARD: Board = { tickets: {}, nextSeq: 1, epics: {}, nextEpicSeq: 1 };

/** What tickets can be listed by. */
export interface TicketFilter { column?: Column; assignee?: string; tag?: string; epicId?: string }

type TicketFields = Partial<Pick<Ticket, 'title' | 'description' | 'priority' | 'tags' | 'longRunning'>>;

export class KanbanStore {
  private board: Board = structuredClone(EMPTY_BOARD);
  private filePath: string;
  private db: DatabaseSync | null = null;
  /** Serialises all mutating operations so concurrent creates never share a seq number. */
  private opQueue: Promise<void> = Promise.resolve();

  private serialise<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.opQueue.then(() => fn());
    // Swallow errors so one failed op doesn't jam the queue
    this.opQueue = p.then(() => undefined, () => undefined);
    return p;
  }

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  async load(): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });

    this.db = openProjectDb(dbPathFor(this.filePath));
    ensureBoardSchema(this.db);

    if (!hasImported(this.db, 'kanban-board.json')) {
      await this.importLegacy();
      markImported(this.db, 'kanban-board.json');
    }
    this.board = readBoard(this.db);
  }

  /**
   * Bring an existing kanban-board.json in, once.
   *
   * Unlike the event log, a corrupt board is fatal rather than skippable:
   * there is one JSON document, so a parse failure means the whole board.
   * Starting empty would look like someone deleted every ticket, so this
   * says what happened and leaves the file for a human to look at.
   */
  private async importLegacy(): Promise<void> {
    const raw = await fs.readFile(this.filePath, 'utf-8').catch(() => '');
    if (!raw.trim()) {
      this.board = structuredClone(EMPTY_BOARD);
      await this.persist();
      return;
    }

    let legacy: Board;
    try {
      legacy = JSON.parse(raw) as Board;
    } catch (err) {
      throw new Error(`${path.basename(this.filePath)} could not be read, so the `
        + `board has not been imported: ${(err as Error).message}. The file has `
        + 'been left alone.');
    }

    this.board = { tickets: legacy.tickets ?? {}, nextSeq: legacy.nextSeq ?? 1, epics: {}, nextEpicSeq: 1 };

    // Say which tickets were incomplete before defaulting them. persist()
    // fills the gaps so the import cannot fail, but a ticket that silently
    // acquires the title "(untitled)" should not be a surprise discovered
    // later on a board.
    const incomplete = Object.values(this.board.tickets)
      .filter((t) => t.title === undefined || t.description === undefined
        || t.priority === undefined || t.column === undefined)
      .map((t) => t.id);

    // Comments go the same way — paige has three with no author, and one of
    // those has no text either.
    const patchedComments = Object.values(this.board.tickets)
      .flatMap((t) => (t.comments ?? []).map((c) => ({ ticket: t.id, c })))
      .filter(({ c }) => c.author === undefined || c.text === undefined)
      .map(({ ticket }) => ticket);

    await this.persist();

    // eslint-disable-next-line no-console
    console.log(`[Kanban] Imported ${Object.keys(this.board.tickets).length} ticket(s) `
      + `from ${path.basename(this.filePath)}`
      + (incomplete.length
        ? `. ${incomplete.join(', ')} had missing fields and were given defaults.`
        : '')
      + (patchedComments.length
        ? ` Comments on ${[...new Set(patchedComments)].join(', ')} were missing`
          + ' an author or text.'
        : ''));
  }

  // ── Queries ────────────────────────────────────────────────────────────────

  async getTicket(id: string): Promise<Ticket | undefined> {
    return this.board.tickets[id];
  }

  async listTickets(opts: TicketFilter = {}): Promise<Ticket[]> {
    return this._filterTickets(opts);
  }

  async getBoardSummary(): Promise<Record<Column, { count: number; tickets: Array<{ id: string; title: string; priority: Priority; assignee?: string; epic?: string }> }>> {
    const columns: Column[] = ['backlog', 'ready', 'in_progress', 'blocked', 'review', 'closed'];
    const result = {} as Awaited<ReturnType<typeof this.getBoardSummary>>;
    for (const col of columns) {
      const tickets = this._filterTickets({ column: col });
      result[col] = {
        count: tickets.length,
        tickets: tickets.map((t) => ({
          id: t.id, title: t.title, priority: t.priority, assignee: t.assignee,
          ...(t.epicId ? { epic: t.epicId } : {}),
        })),
      };
    }
    return result;
  }

  findByTitle(title: string): Ticket | undefined {
    const norm = title.trim().toLowerCase();
    return Object.values(this.board.tickets).find(t => t.title.toLowerCase() === norm);
  }

  /** Every epic, with how complete it is. */
  async listEpics(): Promise<EpicWithProgress[]> {
    return epicsWithProgress(this.board);
  }

  /** The epic an id or title names; throws, listing the open ones, when none does. */
  epicFor(ref: string): Epic {
    return requireEpic(this.board, ref);
  }

  private _filterTickets(opts: TicketFilter = {}): Ticket[] {
    return Object.values(this.board.tickets).filter((t) => {
      if (opts.column && t.column !== opts.column) return false;
      if (opts.assignee && t.assignee !== opts.assignee) return false;
      if (opts.tag && !t.tags.includes(opts.tag)) return false;
      if (opts.epicId && t.epicId !== opts.epicId) return false;
      return true;
    }).sort((a, b) => {
      const pri: Record<Priority, number> = { critical: 0, high: 1, medium: 2, low: 3 };
      return (pri[a.priority] - pri[b.priority]) || a.createdAt.localeCompare(b.createdAt);
    });
  }

  // ── Mutations ──────────────────────────────────────────────────────────────

  createTicket(fields: {
    title: string;
    description: string;
    priority?: Priority;
    creator: string;
    assignee?: string;
    tags?: string[];
    threadId?: string;
    longRunning?: boolean;
    /** An epic id or title. */
    epic?: string;
  }): Promise<Ticket> {
    return this.serialise(async () => {
      const existing = this.findByTitle(fields.title);
      if (existing) return existing;
      const epic = fields.epic?.trim() ? requireEpic(this.board, fields.epic) : undefined;
      // Derive next seq from actual tickets in case nextSeq drifted
      const maxExisting = Object.keys(this.board.tickets)
        .map(k => parseInt(k.replace('TKT-', ''), 10))
        .filter(n => !isNaN(n))
        .reduce((m, n) => Math.max(m, n), 0);
      const seq = Math.max(this.board.nextSeq, maxExisting + 1);
      this.board.nextSeq = seq + 1;

      const id = `TKT-${String(seq).padStart(3, '0')}`;
      const ticket: Ticket = {
        id,
        title: fields.title,
        description: fields.description,
        priority: fields.priority ?? 'medium',
        column: 'backlog',
        creator: fields.creator,
        assignee: fields.assignee,
        tags: fields.tags ?? [],
        comments: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        ...(fields.threadId ? { threadId: fields.threadId } : {}),
        ...(fields.longRunning ? { longRunning: true } : {}),
        ...(epic ? { epicId: epic.id } : {}),
      };
      this.board.tickets[id] = ticket;
      await this.save();
      return ticket;
    });
  }

  moveTicket(id: string, column: Column, closedReason?: ClosedReason): Promise<Ticket> {
    return this.serialise(async () => {
      const ticket = this.requireTicket(id);
      ticket.column = column;
      if (column === 'closed') {
        ticket.closedReason = closedReason ?? 'completed';
      } else {
        delete ticket.closedReason;
      }
      ticket.updatedAt = new Date().toISOString();
      await this.save();
      return ticket;
    });
  }

  /** Give a ticket to someone. Resolves to the ticket and who had it before. */
  assignTicket(id: string, assignee: string): Promise<{ ticket: Ticket; previousAssignee?: string }> {
    return this.serialise(async () => {
      const ticket = this.requireTicket(id);
      const previousAssignee = ticket.assignee;
      ticket.assignee = assignee;
      ticket.updatedAt = new Date().toISOString();
      await this.save();
      return { ticket, ...(previousAssignee ? { previousAssignee } : {}) };
    });
  }

  /**
   * Change the fields given; an undefined one is left alone. `epic` is an id
   * or title, and "" or null takes the ticket out of its epic.
   */
  updateTicket(id: string, fields: TicketFields & { epic?: string | null }): Promise<Ticket> {
    return this.serialise(async () => {
      const ticket = this.requireTicket(id);
      const { epic, ...rest } = fields;
      if (epic !== undefined) {
        if (epic === null || epic.trim() === '') delete ticket.epicId;
        else ticket.epicId = requireEpic(this.board, epic).id;
      }
      for (const [key, value] of Object.entries(rest)) {
        if (value !== undefined) Object.assign(ticket, { [key]: value });
      }
      ticket.updatedAt = new Date().toISOString();
      await this.save();
      return ticket;
    });
  }

  addComment(id: string, author: string, text: string): Promise<Ticket> {
    return this.serialise(async () => {
      const ticket = this.requireTicket(id);
      const comment: Comment = {
        id: uuidv4(),
        author,
        text,
        ts: new Date().toISOString(),
      };
      ticket.comments.push(comment);
      ticket.updatedAt = new Date().toISOString();
      await this.save();
      return ticket;
    });
  }

  addBlocker(id: string, blockerId: string): Promise<Ticket> {
    return this.serialise(async () => {
      const ticket = this.requireTicket(id);
      this.requireTicket(blockerId); // ensure blocker exists
      ticket.blockedBy = [...new Set([...(ticket.blockedBy ?? []), blockerId])];
      if (ticket.column !== 'blocked') {
        ticket.column = 'blocked';
      }
      ticket.updatedAt = new Date().toISOString();
      await this.save();
      return ticket;
    });
  }

  removeBlocker(id: string, blockerId: string): Promise<Ticket> {
    return this.serialise(async () => {
      const ticket = this.requireTicket(id);
      ticket.blockedBy = (ticket.blockedBy ?? []).filter(b => b !== blockerId);
      ticket.updatedAt = new Date().toISOString();
      await this.save();
      return ticket;
    });
  }

  /**
   * When a ticket completes, remove it from the blockedBy list of any dependents.
   * Returns tickets that were unblocked (blockedBy became empty and were moved to ready).
   */
  unblockDependents(completedId: string): Promise<Ticket[]> {
    return this.serialise(async () => {
      const unblocked: Ticket[] = [];
      for (const ticket of Object.values(this.board.tickets)) {
        if (!(ticket.blockedBy ?? []).includes(completedId)) continue;
        ticket.blockedBy = ticket.blockedBy!.filter(b => b !== completedId);
        ticket.updatedAt = new Date().toISOString();
        if (ticket.blockedBy.length === 0 && ticket.column === 'blocked') {
          ticket.column = 'ready';
          unblocked.push(ticket);
        }
      }
      if (unblocked.length > 0) await this.save();
      return unblocked;
    });
  }

  deleteTicket(id: string): Promise<void> {
    return this.serialise(async () => {
      this.requireTicket(id);
      delete this.board.tickets[id];
      await this.save();
    });
  }

  // ── Epics ──────────────────────────────────────────────────────────────────

  createEpic(fields: { title: string; description?: string }): Promise<Epic> {
    return this.serialise(async () => {
      const title = fields.title.trim();
      if (!title) throw new Error('An epic needs a title.');
      const epics = this.board.epics ??= {};
      const same = Object.values(epics).find((e) => e.title.trim().toLowerCase() === title.toLowerCase());
      if (same) return same;
      const seq = nextEpicSeq(this.board);
      this.board.nextEpicSeq = seq + 1;
      const now = new Date().toISOString();
      const epic: Epic = { id: epicIdFor(seq), title, description: fields.description?.trim() ?? '', createdAt: now, updatedAt: now };
      epics[epic.id] = epic;
      await this.save();
      return epic;
    });
  }

  /** Change an epic's title, description, or whether it is closed. */
  updateEpic(ref: string, fields: { title?: string; description?: string; closed?: boolean }): Promise<Epic> {
    return this.serialise(async () => {
      const epic = requireEpic(this.board, ref);
      if (fields.title !== undefined) {
        if (!fields.title.trim()) throw new Error('An epic needs a title.');
        epic.title = fields.title.trim();
      }
      if (fields.description !== undefined) epic.description = fields.description.trim();
      if (fields.closed !== undefined) {
        if (fields.closed) epic.closed = true; else delete epic.closed;
      }
      epic.updatedAt = new Date().toISOString();
      await this.save();
      return epic;
    });
  }

  /** Delete an epic. Its tickets stay on the board, in no epic. */
  deleteEpic(ref: string): Promise<{ epic: Epic; released: number }> {
    return this.serialise(async () => {
      const epic = requireEpic(this.board, ref);
      let released = 0;
      for (const t of Object.values(this.board.tickets)) {
        if (t.epicId === epic.id) { delete t.epicId; released++; }
      }
      delete this.board.epics![epic.id];
      await this.save();
      return { epic, released };
    });
  }

  // ── Persistence ────────────────────────────────────────────────────────────
  //
  // See board-db.ts. reload() is gone: it re-read the file before every
  // query because another process could have written it; nothing else
  // writes this board.

  private requireTicket(id: string): Ticket {
    const ticket = this.board.tickets[id];
    if (!ticket) throw new Error(`Ticket "${id}" not found`);
    return ticket;
  }

  private database(): DatabaseSync {
    if (!this.db) throw new Error('KanbanStore.load() has not been called.');
    return this.db;
  }

  /** Kept as the name the mutations call. One write path, and it is atomic. */
  private save(): Promise<void> {
    return this.persist();
  }

  private async persist(): Promise<void> {
    writeBoard(this.database(), this.board);
  }

  /**
   * The whole board.
   *
   * For the HTTP routes, which edit in bulk rather than a ticket at a time.
   * Everything still goes through this object, which is the point — there
   * used to be three places that opened the file.
   */
  async getBoard(): Promise<Board> {
    return this.board;
  }

  /** Replace the board wholesale, for the same callers. Epics are kept if the new board has none. */
  async replaceBoard(board: Board): Promise<void> {
    this.board = { ...board, epics: board.epics ?? this.board.epics ?? {}, nextEpicSeq: board.nextEpicSeq ?? this.board.nextEpicSeq };
    await this.persist();
  }
}
