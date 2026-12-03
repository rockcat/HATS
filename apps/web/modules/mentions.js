// ── @ mentions in a message ──────────────────────────────────────────────────
//
// Finding the "@Na" being typed, the agents it could be, and putting the
// chosen name in. No imports and no DOM, so it is directly testable; the menu
// itself is mention-menu.js.

/** At most this many names are offered at once. */
const MAX_OFFERED = 8;

/**
 * The mention being typed just before `cursor`, or null. An `@` counts only at
 * the start or after a space, so an email address is left alone. Names can
 * hold spaces, so the fragment can too; the matching decides when it ends.
 */
export function mentionAt(text, cursor) {
  const before = text.slice(0, cursor);
  const start = before.lastIndexOf('@');
  if (start < 0 || (start > 0 && !/\s/.test(before[start - 1]))) return null;
  const fragment = before.slice(start + 1);
  if (/[@\n]/.test(fragment)) return null;
  return { start, fragment };
}

/** The names that `fragment` could be the start of, ignoring case. */
export function matchNames(names, fragment) {
  const f = fragment.toLowerCase();
  return names.filter(n => n.toLowerCase().startsWith(f)).slice(0, MAX_OFFERED);
}

/** `text` with the mention from `start` to `cursor` replaced by `@name `. */
export function insertMention(text, start, cursor, name) {
  const head = `${text.slice(0, start)}@${name} `;
  const tail = text.slice(cursor).replace(/^ /, '');
  return { text: head + tail, cursor: head.length };
}

/**
 * The agent a message is addressed to by starting with `@Name`, and the rest
 * of it; null when it does not start with a known name. The longest name wins,
 * so "@Ann Lee" is not taken for "@Ann".
 */
export function leadingMention(text, names) {
  const line = (text ?? '').trim();
  if (!line.startsWith('@')) return null;
  const rest = line.slice(1);
  const name = [...names]
    .sort((a, b) => b.length - a.length)
    .find(n => rest.startsWith(n) && (rest.length === n.length || /\s/.test(rest[n.length])));
  return name ? { name, rest: rest.slice(name.length).trim() } : null;
}
