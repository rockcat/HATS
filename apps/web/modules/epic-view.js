// ── How epics read on the board ──────────────────────────────────────────────
//
// No imports and no DOM, so it is directly testable. kanban-epics.js draws
// with these.

/** The filter value for tickets in no epic. "" means every ticket. */
export const NO_EPIC = '__none__';

/** Whether a ticket passes the epic filter. */
export function matchesEpic(ticket, filter) {
  if (!filter) return true;
  if (filter === NO_EPIC) return !ticket.epicId;
  return ticket.epicId === filter;
}

/** "2 of 5 done · 1 in progress", with cancelled ones mentioned only when there are some. */
export function progressText(progress) {
  const p = progress ?? { total: 0, done: 0, cancelled: 0, inProgress: 0 };
  if (!p.total) return 'No tickets yet';
  const counted = p.total - p.cancelled;
  const parts = [`${p.done} of ${counted} done`];
  if (p.inProgress) parts.push(`${p.inProgress} in progress`);
  if (p.cancelled) parts.push(`${p.cancelled} cancelled`);
  return parts.join(' · ');
}

/** The epic's name in a menu: its title and how far through it is. */
export function epicOptionLabel(epic) {
  const pct = epic.progress?.total ? ` — ${epic.progress.percent}%` : '';
  return `${epic.title}${pct}${epic.closed ? ' (closed)' : ''}`;
}

/** The epic a ticket is in, from the list, or null. */
export function epicOf(ticket, epics) {
  return ticket.epicId ? (epics ?? []).find(e => e.id === ticket.epicId) ?? null : null;
}
