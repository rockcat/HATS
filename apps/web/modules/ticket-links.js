// ── Ticket ids that open the ticket ──────────────────────────────────────────

import { splitTicketRefs } from './ticket-refs.js';

/** Elements whose text is left alone: already a link, or code. */
const SKIP = 'a, button, code, pre';

/** A button for `id` that calls `open(id)` when clicked. */
export function ticketButton(id, open, className = 'ticket-ref') {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = id;
  btn.title = `Open ${id}`;
  btn.addEventListener('click', (e) => { e.stopPropagation(); open(id); });
  return btn;
}

/** Turn each known ticket id in `el`'s text into a button that opens it. */
export function linkTicketRefs(el, known, open) {
  if (!known.size) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.parentElement?.closest(SKIP) && node.nodeValue.includes('TKT-')) nodes.push(node);
  }
  for (const node of nodes) {
    const parts = splitTicketRefs(node.nodeValue, known);
    if (!parts.some(p => typeof p !== 'string')) continue;
    node.replaceWith(...parts.map(p => (typeof p === 'string' ? p : ticketButton(p.ticket, open))));
  }
}
