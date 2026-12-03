// ── Ticket ids in text ───────────────────────────────────────────────────────
//
// Agents write "TKT-012" in what they say; each one can open that ticket.
// No imports and no DOM, so it is directly testable; linkTicketRefs in
// ticket-links.js applies it to a rendered message.

/** A ticket id standing on its own: not the folder in outputs/TKT-012/x.md. */
const TICKET_REF = /(?<![\w/.-])TKT-\d+(?![\w/-])/g;

/**
 * `text` cut into plain strings and `{ ticket }` pieces, one for each id in
 * `known`. Unknown ids stay as text: there is nothing for them to open.
 */
export function splitTicketRefs(text, known) {
  const parts = [];
  let last = 0;
  for (const m of text.matchAll(TICKET_REF)) {
    if (!known.has(m[0])) continue;
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push({ ticket: m[0] });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}
