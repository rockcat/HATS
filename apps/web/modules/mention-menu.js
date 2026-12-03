// ── @ mention menu for the Chat message boxes ────────────────────────────────
//
// Typing @ in a message box offers the team's agents: ↑↓ to move, Enter or
// Tab to choose, Esc to close. The boxes live in <conversation-threads>'s
// shadow root and are redrawn every few seconds, so the menu sits beside them
// in the root and finds the box from the event each time.

import { mentionAt, matchNames, insertMention } from './mentions.js';

const STYLE = `
  .mention-menu {
    position: fixed; z-index: 200; min-width: 180px;
    background: #222529; border: 1px solid #3e4146; border-radius: 6px;
    box-shadow: 0 4px 16px rgba(0,0,0,0.4); overflow: hidden;
    font-size: 12px; color: #d1d2d3;
  }
  .mention-menu[hidden] { display: none; }
  .mention-hint { padding: 5px 10px; font-size: 10px; color: #72767d; border-bottom: 1px solid #3e4146; }
  .mention-item { padding: 6px 10px; cursor: pointer; }
  .mention-item:hover, .mention-item--selected { background: #1164a3; color: #fff; }
`;

const escHtml = (s) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * Give every `.compose-input` in `root` an @ menu of the names `names()` returns.
 * @param {ShadowRoot} root
 * @param {() => string[]} names
 */
export function attachMentionMenu(root, names) {
  const style = document.createElement('style');
  style.textContent = STYLE;
  const menu = document.createElement('div');
  menu.className = 'mention-menu';
  menu.hidden = true;
  root.append(style, menu);

  let input = null; // the box being typed in
  let start = -1;   // where its @ is
  let items = [];
  let index = 0;

  const close = () => { menu.hidden = true; input = null; items = []; };

  const draw = () => {
    menu.innerHTML = '<div class="mention-hint">↑↓ choose · Enter or Tab to add · Esc to close</div>'
      + items.map((n, i) => `<div class="mention-item${i === index ? ' mention-item--selected' : ''}" data-i="${i}">@${escHtml(n)}</div>`).join('');
    const box = input.getBoundingClientRect();
    menu.style.left = `${box.left}px`;
    menu.style.bottom = `${window.innerHeight - box.top + 4}px`;
    menu.style.width = `${Math.min(box.width, 320)}px`;
    menu.hidden = false;
  };

  /** The box to write into: a redraw may have swapped the one we saw for a copy. */
  const currentBox = () => {
    const active = root.activeElement;
    return active?.classList.contains('compose-input') ? active : input;
  };

  const choose = (name) => {
    const box = currentBox();
    if (!box) return close();
    const next = insertMention(box.value, start, box.selectionStart ?? box.value.length, name);
    box.value = next.text;
    box.focus();
    box.setSelectionRange(next.cursor, next.cursor);
    box.dispatchEvent(new Event('input', { bubbles: true })); // resize, and close the menu
  };

  root.addEventListener('input', (e) => {
    const box = e.target.closest?.('.compose-input');
    if (!box) return;
    const found = mentionAt(box.value, box.selectionStart ?? box.value.length);
    const offered = found ? matchNames(names(), found.fragment) : [];
    if (!offered.length) return close();
    if (input !== box || start !== found.start) index = 0;
    input = box; start = found.start; items = offered;
    index = Math.min(index, items.length - 1);
    draw();
  });

  // Capture, so the menu's keys never reach the box's own Enter-to-send.
  root.addEventListener('keydown', (e) => {
    if (menu.hidden || !e.target.closest?.('.compose-input')) return;
    const keys = {
      ArrowDown: () => { index = (index + 1) % items.length; draw(); },
      ArrowUp: () => { index = (index - 1 + items.length) % items.length; draw(); },
      Enter: () => choose(items[index]),
      Tab: () => choose(items[index]),
      Escape: close,
    };
    const act = e.shiftKey && e.key === 'Enter' ? null : keys[e.key];
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  }, true);

  menu.addEventListener('mousedown', (e) => {
    e.preventDefault(); // keep the box focused
    const item = e.target.closest('.mention-item');
    if (item) choose(items[Number(item.dataset.i)]);
  });

  window.addEventListener('pointerdown', (e) => {
    if (menu.hidden) return;
    const path = e.composedPath();
    if (!path.includes(menu) && !path.some(el => el.classList?.contains('compose-input'))) close();
  });
}
