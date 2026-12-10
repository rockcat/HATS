// ── The ticket a "Ticket" scheduled action works on ──────────────────────────
//
// Only long-running tickets can be chosen: a schedule comes back to the same
// work again and again. A ticket already chosen that has since stopped being
// long-running is still shown, marked, so the human sees why the schedule
// fails rather than finding the choice silently blanked.

/** The tickets a schedule may work on, in board order. */
export function pickableTickets(tickets) {
  return (tickets ?? [])
    .filter(t => t.longRunning)
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

/** The options for the picker: every pickable ticket, plus the chosen one if it no longer is. */
export function ticketOptions(tickets, chosenId) {
  const pickable = pickableTickets(tickets);
  const options = pickable.map(t => ({ value: t.id, text: `${t.id} — ${t.title}`, disabled: false }));
  if (chosenId && !pickable.some(t => t.id === chosenId)) {
    const ticket = (tickets ?? []).find(t => t.id === chosenId);
    const why = ticket ? 'not long-running any more' : 'not on this board';
    options.unshift({ value: chosenId, text: `${chosenId} — ${why}`, disabled: true });
  }
  return options;
}

/** Fill the picker from the board, choosing `chosenId` if given. */
export async function fillTicketSelect(select, chosenId = '') {
  select.innerHTML = '<option value="">Loading tickets…</option>';
  let tickets = [];
  try { ({ tickets } = await fetch('/api/kanban/tickets').then(r => r.json())); } catch { /* shown as none */ }
  const options = ticketOptions(tickets, chosenId);
  select.innerHTML = '';
  const first = document.createElement('option');
  first.value = '';
  first.textContent = options.some(o => !o.disabled)
    ? 'Choose a long-running ticket…'
    : 'No long-running tickets — mark one as long-running on the board first';
  select.appendChild(first);
  for (const o of options) {
    const opt = document.createElement('option');
    opt.value = o.value; opt.textContent = o.text; opt.disabled = o.disabled;
    select.appendChild(opt);
  }
  select.value = chosenId;
}
