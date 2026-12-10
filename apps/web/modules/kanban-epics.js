// ── Epics on the board ───────────────────────────────────────────────────────
//
// The epic filter in the board's header, the progress strip shown when one
// epic is picked, the epic on each card and in the ticket editor, and the
// Epics window for adding, renaming, closing and deleting them. Progress
// comes from the runner with each epic, worked out from its tickets.

import { esc } from './utils.js';
import { state } from './state.js';
import { NO_EPIC, matchesEpic, progressText, epicOptionLabel, epicOf } from './epic-view.js';

let epicFilter = '';
let rerender = () => {};
const el = (id) => document.getElementById(id);

/** Whether a ticket passes the board's epic filter. */
export const inEpicFilter = (ticket) => matchesEpic(ticket, epicFilter);

/** Take the epics a board update or a fetch brought. */
export function setEpics(epics) {
  if (Array.isArray(epics)) state.epics = epics;
}

export async function loadEpics() {
  try {
    const r = await fetch('/api/kanban/epics');
    if (r.ok) setEpics((await r.json()).epics);
  } catch { /* no board yet */ }
}

// ── The header filter and the progress strip ────────────────────────────────

export function populateEpicFilter() {
  const sel = el('kanban-filter-epic');
  if (!sel) return;
  const epics = state.epics ?? [];
  sel.hidden = epics.length === 0 && !epicFilter;
  if (epicFilter && epicFilter !== NO_EPIC && !epics.some(e => e.id === epicFilter)) epicFilter = '';
  sel.innerHTML = '<option value="">All epics</option>'
    + `<option value="${NO_EPIC}">No epic</option>`
    + epics.map(e => `<option value="${esc(e.id)}">${esc(epicOptionLabel(e))}</option>`).join('');
  sel.value = epicFilter;
}

const bar = (percent) =>
  `<span class="epic-bar" role="progressbar" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100"><span style="width:${percent}%"></span></span>`;

export function renderEpicSummary() {
  const box = el('kanban-epic-summary');
  if (!box) return;
  const epic = (state.epics ?? []).find(e => e.id === epicFilter);
  box.hidden = !epic;
  if (!epic) return;
  box.innerHTML = `
    <span class="epic-summary-id">${esc(epic.id)}</span>
    <span class="epic-summary-title" title="${esc(epic.description || epic.title)}">${esc(epic.title)}</span>
    ${bar(epic.progress?.percent ?? 0)}
    <span class="epic-summary-pct">${epic.progress?.percent ?? 0}%</span>
    <span class="epic-summary-text">${esc(progressText(epic.progress))}</span>`;
}

// ── On a card, and in the ticket editor ─────────────────────────────────────

/** The epic line on a ticket card, or nothing. Inline, it sits within a backlog row's title. */
export function epicChipHTML(ticket, { inline = false } = {}) {
  if (!ticket.epicId) return '';
  const name = epicOf(ticket, state.epics)?.title ?? ticket.epicId;
  const tag = inline ? 'span' : 'div';
  return `<${tag} class="ticket-epic${inline ? ' ticket-epic--inline' : ''}" title="Epic ${esc(ticket.epicId)}: ${esc(name)}">◆ ${esc(name)}</${tag}>`;
}

/** Fill the Epic menu in the ticket editor. A new ticket starts in the epic the board is filtered to. */
export function populateEpicSelect(selected) {
  const sel = el('edit-epic');
  if (!sel) return;
  const chosen = selected ?? (epicFilter && epicFilter !== NO_EPIC ? epicFilter : '');
  const epics = (state.epics ?? []).filter(e => !e.closed || e.id === chosen);
  sel.innerHTML = '<option value="">— none —</option>'
    + epics.map(e => `<option value="${esc(e.id)}">${esc(e.title)}${e.closed ? ' (closed)' : ''}</option>`).join('');
  if (chosen && !epics.some(e => e.id === chosen)) sel.append(new Option(chosen, chosen));
  sel.value = chosen;
}

/** The editor's choice, for the ticket's body: an id, or null for none. */
export const chosenEpic = () => el('edit-epic')?.value || null;

// ── The Epics window ─────────────────────────────────────────────────────────

async function send(url, method, body) {
  const r = await fetch(url, {
    method, headers: { 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(result.error ?? `HTTP ${r.status}`);
  return result;
}

const epicUrl = (id) => `/api/kanban/epics/${encodeURIComponent(id)}`;

function renderEpicList() {
  const list = el('epics-list');
  if (!list) return;
  const epics = state.epics ?? [];
  list.innerHTML = epics.length ? epics.map(e => `
    <div class="epic-row${e.closed ? ' epic-row--closed' : ''}" data-epic="${esc(e.id)}">
      <span class="epic-row-id">${esc(e.id)}</span>
      <input type="text" class="modal-input epic-row-title" value="${esc(e.title)}" aria-label="Title of ${esc(e.id)}">
      <span class="epic-row-progress" title="${esc(progressText(e.progress))}">${bar(e.progress?.percent ?? 0)} ${e.progress?.percent ?? 0}%</span>
      <span class="epic-row-count">${esc(progressText(e.progress))}</span>
      <button type="button" class="modal-btn secondary" data-act="close">${e.closed ? 'Reopen' : 'Close'}</button>
      <button type="button" class="modal-btn secondary" data-act="delete" title="Delete the epic. Its tickets stay on the board.">Delete</button>
    </div>`).join('')
    : '<p class="comments-empty">No epics yet. Add one above, then pick it in a ticket\'s Epic field.</p>';
}

async function act(fn) {
  el('epics-error').textContent = '';
  try { await fn(); } catch (err) { el('epics-error').textContent = err.message; }
  await loadEpics();
  renderEpicList();
  rerender();
}

function openEpicsModal() {
  renderEpicList();
  el('epics-error').textContent = '';
  el('epics-modal').hidden = false;
  el('epic-new-title').focus();
}

export function initEpics({ onChange }) {
  rerender = onChange;
  el('kanban-filter-epic')?.addEventListener('change', (e) => { epicFilter = e.target.value; rerender(); });
  el('epics-btn')?.addEventListener('click', openEpicsModal);
  el('epics-modal-close')?.addEventListener('click', () => { el('epics-modal').hidden = true; });
  el('epics-modal')?.addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.hidden = true; });

  el('epic-new-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = el('epic-new-title').value.trim();
    if (!title) return;
    void act(async () => {
      await send('/api/kanban/epics', 'POST', { title, description: el('epic-new-description').value.trim() });
      el('epic-new-title').value = '';
      el('epic-new-description').value = '';
    });
  });

  const list = el('epics-list');
  list?.addEventListener('change', (e) => {
    const input = e.target.closest('.epic-row-title');
    const id = e.target.closest('[data-epic]')?.dataset.epic;
    if (input && id) void act(() => send(epicUrl(id), 'PATCH', { title: input.value }));
  });
  list?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    const id = e.target.closest('[data-epic]')?.dataset.epic;
    if (!btn || !id) return;
    const epic = (state.epics ?? []).find(x => x.id === id);
    if (btn.dataset.act === 'close') void act(() => send(epicUrl(id), 'PATCH', { closed: !epic?.closed }));
    if (btn.dataset.act === 'delete'
      && confirm(`Delete ${id} "${epic?.title ?? ''}"? Its tickets stay on the board, in no epic.`)) {
      void act(() => send(epicUrl(id), 'DELETE'));
    }
  });
}
