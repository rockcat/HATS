// ── Epics: what they are worked out from ────────────────────────────────────
//
// An epic is a heading tickets can sit under. How complete it is comes from
// its tickets, never stored, so it can't drift from the board. Pure, so the
// store, the tools and the HTTP routes all share it and it can be tested.

import type { Board, Epic, EpicProgress, Ticket } from './types.js';

export const epicIdFor = (seq: number): string => `EPIC-${String(seq).padStart(3, '0')}`;

/** The next epic number, past any already used even if the counter drifted. */
export function nextEpicSeq(board: Board): number {
  const used = Object.keys(board.epics ?? {})
    .map((k) => parseInt(k.replace('EPIC-', ''), 10))
    .filter((n) => !isNaN(n));
  return Math.max(board.nextEpicSeq ?? 1, ...used.map((n) => n + 1));
}

/** How far through an epic is, from the tickets in it. */
export function epicProgress(epicId: string, tickets: Iterable<Ticket>): EpicProgress {
  let total = 0, done = 0, cancelled = 0, inProgress = 0;
  for (const t of tickets) {
    if (t.epicId !== epicId) continue;
    total++;
    if (t.column === 'closed') {
      if (t.closedReason === 'cancelled') cancelled++; else done++;
    } else if (t.column === 'in_progress' || t.column === 'review') {
      inProgress++;
    }
  }
  const counted = total - cancelled;
  return { total, done, cancelled, inProgress, percent: counted ? Math.round((done / counted) * 100) : 0 };
}

export type EpicWithProgress = Epic & { progress: EpicProgress };

/** Every epic with its progress, open ones first, then by number. */
export function epicsWithProgress(board: Board): EpicWithProgress[] {
  const tickets = Object.values(board.tickets);
  return Object.values(board.epics ?? {})
    .map((e) => ({ ...e, progress: epicProgress(e.id, tickets) }))
    .sort((a, b) => Number(!!a.closed) - Number(!!b.closed) || a.id.localeCompare(b.id));
}

/**
 * The epic meant by an id or a title, as an agent might give either. Case
 * doesn't matter. Undefined when nothing matches.
 */
export function findEpic(board: Board, ref: string): Epic | undefined {
  const want = ref.trim().toLowerCase();
  if (!want) return undefined;
  const epics = Object.values(board.epics ?? {});
  return epics.find((e) => e.id.toLowerCase() === want)
    ?? epics.find((e) => e.title.trim().toLowerCase() === want);
}

/** As findEpic, but an unknown epic is an error that lists the ones there are. */
export function requireEpic(board: Board, ref: string): Epic {
  const epic = findEpic(board, ref);
  if (epic) return epic;
  const known = Object.values(board.epics ?? {}).filter((e) => !e.closed);
  throw new Error(`Epic "${ref}" not found. `
    + (known.length ? `Open epics: ${known.map((e) => `${e.id} "${e.title}"`).join(', ')}.` : 'There are no epics yet; create one with create_epic.'));
}
