// ── The board in the project's database ─────────────────────────────────────
//
// The board lives in the project's database rather than its own JSON file.
// Every ticket mutation used to go through save(), which was a plain
// writeFile — it truncates first, so a crash mid-move left a partial board
// and load() throws on one rather than silently starting empty. A
// transaction gives every mutation atomicity.
//
// KanbanStore keeps the board in memory and calls these to read it once and
// to write it after each change.

import { v4 as uuidv4 } from 'uuid';
import type { DatabaseSync } from 'node:sqlite';
import type { Board, ClosedReason, Column, Comment, Epic, Priority, Ticket } from './types.js';
import { ensureColumn, ensureSchema, inTransaction } from '../../store/project-db.js';

export function ensureBoardSchema(db: DatabaseSync): void {
  ensureSchema(db, [
    // "column" is reserved in SQL, so the ticket's column is stored as
    // col and mapped on the way in and out. Quoting it everywhere instead
    // would work right up until somebody forgot a quote.
    `CREATE TABLE IF NOT EXISTS tickets (
       id            TEXT PRIMARY KEY,
       title         TEXT NOT NULL,
       description   TEXT NOT NULL,
       priority      TEXT NOT NULL,
       col           TEXT NOT NULL,
       creator       TEXT NOT NULL,
       assignee      TEXT,
       tags          TEXT NOT NULL DEFAULT '[]',
       createdAt     TEXT NOT NULL,
       updatedAt     TEXT NOT NULL,
       closedReason  TEXT,
       projectName   TEXT,
       projectFolder TEXT,
       lastTaskId    TEXT,
       threadId      TEXT,
       longRunning   INTEGER NOT NULL DEFAULT 0
     )`,
    `CREATE TABLE IF NOT EXISTS ticket_comments (
       id       TEXT PRIMARY KEY,
       ticketId TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
       author   TEXT NOT NULL,
       text     TEXT NOT NULL,
       ts       TEXT NOT NULL
     )`,
    `CREATE TABLE IF NOT EXISTS ticket_blockers (
       ticketId  TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
       blockerId TEXT NOT NULL,
       PRIMARY KEY (ticketId, blockerId)
     )`,
    `CREATE TABLE IF NOT EXISTS epics (
       id          TEXT PRIMARY KEY,
       title       TEXT NOT NULL,
       description TEXT NOT NULL DEFAULT '',
       createdAt   TEXT NOT NULL,
       updatedAt   TEXT NOT NULL,
       closed      INTEGER NOT NULL DEFAULT 0
     )`,
    'CREATE TABLE IF NOT EXISTS board_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
    'CREATE INDEX IF NOT EXISTS tickets_col ON tickets (col)',
    'CREATE INDEX IF NOT EXISTS tickets_assignee ON tickets (assignee)',
    'CREATE INDEX IF NOT EXISTS ticket_comments_ticket ON ticket_comments (ticketId)',
  ]);
  ensureColumn(db, 'tickets', 'longRunning', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'tickets', 'epicId', 'TEXT');
}

/**
 * Write the board.
 *
 * The whole board each time, in one transaction. A board is tens of
 * tickets, not thousands, so the cost is one fsync either way and the
 * alternative — tracking which rows each mutation touched — is bookkeeping
 * for no measurable gain. If boards ever grow, this is the place to make
 * it targeted.
 */
export function writeBoard(db: DatabaseSync, board: Board): void {
  const tickets = Object.values(board.tickets);
  const epics = Object.values(board.epics ?? {});

  inTransaction(db, () => {
    const meta = db.prepare('INSERT OR REPLACE INTO board_meta (key, value) VALUES (?, ?)');
    meta.run('nextSeq', String(board.nextSeq));
    if (board.nextEpicSeq !== undefined) meta.run('nextEpicSeq', String(board.nextEpicSeq));

    const keep = new Set(tickets.map((t) => t.id));
    for (const row of db.prepare('SELECT id FROM tickets').all() as unknown as Array<{ id: string }>) {
      if (!keep.has(row.id)) db.prepare('DELETE FROM tickets WHERE id = ?').run(row.id);
    }

    const upsert = db.prepare(
      `INSERT OR REPLACE INTO tickets
         (id, title, description, priority, col, creator, assignee, tags,
          createdAt, updatedAt, closedReason, projectName, projectFolder,
          lastTaskId, threadId, longRunning, epicId)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const addComment = db.prepare(
      'INSERT INTO ticket_comments (id, ticketId, author, text, ts) VALUES (?, ?, ?, ?, ?)',
    );
    const addBlocker = db.prepare(
      'INSERT INTO ticket_blockers (ticketId, blockerId) VALUES (?, ?)',
    );

    for (const t of tickets) {
      // Defaulted rather than trusted. The Ticket type says these are
      // always present; real boards disagree. paige's TKT-003 has no
      // title, description or priority — which JSON stored happily and a
      // NOT NULL column will not. Refusing the write would lose the whole
      // board over one malformed ticket from months ago.
      const now = new Date().toISOString();
      upsert.run(
        t.id,
        t.title ?? '(untitled)',
        t.description ?? '',
        t.priority ?? 'medium',
        t.column ?? 'backlog',
        t.creator ?? 'unknown',
        t.assignee ?? null, JSON.stringify(t.tags ?? []),
        t.createdAt ?? now, t.updatedAt ?? now, t.closedReason ?? null,
        t.projectName ?? null, t.projectFolder ?? null,
        t.lastTaskId ?? null, t.threadId ?? null, t.longRunning ? 1 : 0,
        t.epicId ?? null);

      // Replaced wholesale rather than diffed: a ticket has a handful of
      // comments and working out which are new costs more than rewriting.
      //
      // Defaulted for the same reason the ticket fields are — real boards
      // contain comments with no author, which JSON stored without
      // complaint.
      db.prepare('DELETE FROM ticket_comments WHERE ticketId = ?').run(t.id);
      for (const c of t.comments ?? []) {
        addComment.run(c.id ?? uuidv4(), t.id, c.author ?? 'unknown',
          c.text ?? '', c.ts ?? now);
      }

      db.prepare('DELETE FROM ticket_blockers WHERE ticketId = ?').run(t.id);
      for (const b of t.blockedBy ?? []) {
        if (typeof b === 'string' && b) addBlocker.run(t.id, b);
      }
    }

    // A board written without epics (an older caller replacing it wholesale)
    // leaves the epics alone rather than deleting them all.
    if (board.epics) {
      const keepEpics = new Set(epics.map((e) => e.id));
      for (const row of db.prepare('SELECT id FROM epics').all() as unknown as Array<{ id: string }>) {
        if (!keepEpics.has(row.id)) db.prepare('DELETE FROM epics WHERE id = ?').run(row.id);
      }
      const upsertEpic = db.prepare(
        'INSERT OR REPLACE INTO epics (id, title, description, createdAt, updatedAt, closed) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const e of epics) {
        upsertEpic.run(e.id, e.title, e.description ?? '', e.createdAt, e.updatedAt, e.closed ? 1 : 0);
      }
    }
  });
}

/** Read every row back into an in-memory board. */
export function readBoard(db: DatabaseSync): Board {
  const metaValue = (key: string) => (db.prepare('SELECT value FROM board_meta WHERE key = ?')
    .get(key) as { value: string } | undefined)?.value;

  const comments = new Map<string, Comment[]>();
  for (const c of db.prepare(
    'SELECT id, ticketId, author, text, ts FROM ticket_comments ORDER BY ts, rowid',
  ).all() as unknown as Array<Comment & { ticketId: string }>) {
    const list = comments.get(c.ticketId) ?? [];
    list.push({ id: c.id, author: c.author, text: c.text, ts: c.ts });
    comments.set(c.ticketId, list);
  }

  const blockers = new Map<string, string[]>();
  for (const b of db.prepare('SELECT ticketId, blockerId FROM ticket_blockers').all() as unknown as Array<{ ticketId: string; blockerId: string }>) {
    blockers.set(b.ticketId, [...(blockers.get(b.ticketId) ?? []), b.blockerId]);
  }

  const tickets: Record<string, Ticket> = {};
  for (const row of db.prepare(
    `SELECT id, title, description, priority, col, creator, assignee, tags,
            createdAt, updatedAt, closedReason, projectName, projectFolder,
            lastTaskId, threadId, longRunning, epicId
     FROM tickets`,
  ).all() as unknown as TicketRow[]) {
    tickets[row.id] = {
      id: row.id,
      title: row.title,
      description: row.description,
      priority: row.priority as Priority,
      column: row.col as Column,
      creator: row.creator,
      ...(row.assignee ? { assignee: row.assignee } : {}),
      tags: JSON.parse(row.tags || '[]') as string[],
      comments: comments.get(row.id) ?? [],
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      // Always an array, never absent. Rows cannot tell "no blockers" from
      // "the key was never there", and several call sites do
      // `ticket.blockedBy!.filter(...)` — which throws on undefined but is
      // fine on an empty array. The invariant is worth more than matching
      // whichever of the two a given ticket happened to have.
      blockedBy: blockers.get(row.id) ?? [],
      ...(row.closedReason ? { closedReason: row.closedReason as ClosedReason } : {}),
      ...(row.projectName ? { projectName: row.projectName } : {}),
      ...(row.projectFolder ? { projectFolder: row.projectFolder } : {}),
      ...(row.lastTaskId ? { lastTaskId: row.lastTaskId } : {}),
      ...(row.threadId ? { threadId: row.threadId } : {}),
      ...(row.longRunning ? { longRunning: true } : {}),
      ...(row.epicId ? { epicId: row.epicId } : {}),
    };
  }

  const epics: Record<string, Epic> = {};
  for (const row of db.prepare(
    'SELECT id, title, description, createdAt, updatedAt, closed FROM epics',
  ).all() as unknown as EpicRow[]) {
    epics[row.id] = {
      id: row.id, title: row.title, description: row.description,
      createdAt: row.createdAt, updatedAt: row.updatedAt,
      ...(row.closed ? { closed: true } : {}),
    };
  }

  return {
    tickets,
    nextSeq: Number(metaValue('nextSeq') ?? 1),
    epics,
    nextEpicSeq: Number(metaValue('nextEpicSeq') ?? 1),
  };
}

interface TicketRow {
  id: string; title: string; description: string; priority: string; col: string;
  creator: string; assignee: string | null; tags: string;
  createdAt: string; updatedAt: string; closedReason: string | null;
  projectName: string | null; projectFolder: string | null;
  lastTaskId: string | null; threadId: string | null; longRunning: number;
  epicId: string | null;
}

interface EpicRow {
  id: string; title: string; description: string; createdAt: string; updatedAt: string; closed: number;
}
