// ── Human Requests panel ──────────────────────────────────────────────────────

import { esc } from './utils.js';
import { openFileViewer } from './file-preview.js';
import { dashboardLinkFor, baseName, copyWithFeedback } from './file-links.js';
import { RequestDrafts } from './request-drafts.js';
import { state } from './state.js';
import { openTicketModal } from './kanban.js';
import { ticketButton, linkTicketRefs } from './ticket-links.js';

/** Replies being typed, kept through the redraws that any request's change causes. */
const drafts = new RequestDrafts();

/** The documents a request is about, each to open or copy a link to. */
function filesBody(req) {
  if (!req.files?.length) return '';
  return `<div class="request-files">${req.files.map(f => `
      <div class="request-file" data-path="${esc(f)}">
        <img src="assets/file.svg" class="svg-icon" alt="">
        <span class="request-file-name" title="${esc(f)}">${esc(baseName(f))}</span>
        <button class="request-file-open" title="Open ${esc(f)}">Open</button>
        <button class="request-file-copy" title="Copy a link that opens the dashboard on this file">Copy link</button>
      </div>`).join('')}
    </div>`;
}

function wireFiles(item) {
  for (const row of item.querySelectorAll('.request-file')) {
    const path = row.dataset.path;
    row.querySelector('.request-file-open').addEventListener('click', (e) => {
      e.stopPropagation();
      openFileViewer(baseName(path), path);
    });
    row.querySelector('.request-file-copy').addEventListener('click', (e) => {
      e.stopPropagation();
      void copyWithFeedback(dashboardLinkFor(path), e.currentTarget);
    });
  }
}

/**
 * The tickets a request names, each opening the ticket: the badge for its own
 * ticket, and any ticket id written in the message.
 */
function wireTickets(item, req, known) {
  const slot = item.querySelector('.request-ticket-slot');
  const id = req.relatedTicketId;
  if (id && known.has(id)) slot.replaceWith(ticketButton(id, openTicketModal, 'request-ticket-ref'));
  else if (id) slot.outerHTML = `<span class="request-ticket-ref" title="This ticket no longer exists">${esc(id)}</span>`;
  else slot.remove();
  linkTicketRefs(item.querySelector('.request-message'), known, openTicketModal);
}

/** Fire an action and surface the failure in the row rather than swallowing it. */
async function act(url, errorEl, body) {
  try {
    const init = { method: body === undefined ? 'DELETE' : 'POST' };
    if (body !== undefined) {
      init.headers = { 'Content-Type': 'application/json' };
      init.body = JSON.stringify(body);
    }
    const r = await fetch(url, init);
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.error) { if (errorEl) errorEl.textContent = data.error ?? `Failed (${r.status})`; return false; }
    return true;
  } catch (err) {
    if (errorEl) errorEl.textContent = err.message || 'Failed';
    return false;
  }
}

/** What happened to a settled request. */
function resolvedBody(req) {
  if (req.status === 'dismissed') {
    return `<div class="request-response-display request-response-display--dismissed">
        <span class="request-response-label">Dismissed without an answer</span>
        ${req.dismissalNote ? `<div class="request-response-text">${esc(req.dismissalNote)}</div>` : ''}
      </div>`;
  }
  return `<div class="request-response-display">
      <span class="request-response-label">Your response</span>
      <div class="request-response-text">${esc(req.response ?? '')}</div>
    </div>`;
}

/**
 * The reply box, plus the way out of it.
 *
 * Dismiss is not the same as delete: an agent that escalated sits in
 * `waiting_for_help` until it hears something, so the request has to be closed
 * by telling the agent, not by removing the row.
 */
function pendingBody(req) {
  // A schedule problem is the runner's notice, not the agent's question: the
  // agent waits on nothing, so dismissing it tells the agent nothing.
  const notice = req.kind === 'schedule_problem';
  return `<div class="request-reply-area" hidden>
      <textarea class="request-reply-input" placeholder="${notice ? 'Optional: tell the agent what to do instead…' : 'Type your response…'}" rows="3"></textarea>
      <div class="request-reply-footer">
        <span class="request-reply-error"></span>
        <button class="request-close-btn" title="Leave this request open">Close</button>
        <button class="request-dismiss-btn" title="${notice ? 'Mark it as seen' : 'Tell the agent to carry on without an answer'}">Dismiss</button>
        <button class="request-reply-submit">Send Reply</button>
      </div>
    </div>`;
}

function statusBadge(req) {
  if (req.status === 'answered') return '<span class="request-done-badge">Answered</span>';
  if (req.status === 'dismissed') return '<span class="request-dismissed-badge">Dismissed</span>';
  return `<span class="request-urgency-badge request-urgency--${req.urgency}">${req.urgency === 'high' ? 'Urgent' : 'Low'}</span>`;
}

function wirePending(item, req) {
  const area = item.querySelector('.request-reply-area');
  const errorEl = item.querySelector('.request-reply-error');
  const input = item.querySelector('.request-reply-input');

  // Put back whatever was being typed before this redraw.
  const draft = drafts.get(req.id);
  input.value = draft.text;
  area.hidden = !draft.open;
  input.addEventListener('input', () => drafts.setText(req.id, input.value));

  item.addEventListener('click', (e) => {
    if (area.contains(e.target)) return;
    const opening = area.hidden;
    area.hidden = !opening;
    drafts.setOpen(req.id, opening);
    if (opening) input.focus();
  });

  item.querySelector('.request-reply-submit').addEventListener('click', async () => {
    const btn = item.querySelector('.request-reply-submit');
    const response = input.value.trim();
    if (!response) { errorEl.textContent = 'Please enter a response.'; return; }
    btn.disabled = true; btn.textContent = '…'; errorEl.textContent = '';
    // Kept until the reply is accepted, so a failed send can be tried again.
    if (await act(`/api/human-requests/${encodeURIComponent(req.id)}/respond`, errorEl, { response })) drafts.clear(req.id);
    btn.disabled = false; btn.textContent = 'Send Reply';
  });

  // Anything typed becomes the note the agent is given instead of an answer.
  item.querySelector('.request-dismiss-btn').addEventListener('click', async (e) => {
    e.stopPropagation();
    const btn = e.currentTarget;
    btn.disabled = true; errorEl.textContent = '';
    const note = input.value.trim();
    if (await act(`/api/human-requests/${encodeURIComponent(req.id)}/dismiss`, errorEl,
      note ? { note } : {})) drafts.clear(req.id);
    btn.disabled = false;
  });

  // Just folds the box away — this used to delete the request. The text stays
  // in the draft for when it is opened again.
  item.querySelector('.request-close-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    area.hidden = true;
    drafts.setOpen(req.id, false);
  });
}

/** Which reply box has the keyboard, and where in it, so a redraw can give it back. */
function captureFocus(el) {
  const active = document.activeElement;
  if (!active?.classList.contains('request-reply-input') || !el.contains(active)) return null;
  return {
    id: active.closest('.request-item')?.dataset.id,
    start: active.selectionStart,
    end: active.selectionEnd,
    scrollTop: active.scrollTop,
  };
}

function restoreFocus(el, focus) {
  if (!focus?.id) return;
  const item = [...el.querySelectorAll('.request-item')].find(i => i.dataset.id === focus.id);
  const input = item?.querySelector('.request-reply-input');
  if (!input || input.closest('.request-reply-area')?.hidden) return;
  input.focus({ preventScroll: true });
  input.setSelectionRange(focus.start, focus.end);
  input.scrollTop = focus.scrollTop;
}

export function renderRequests(requests) {
  const el = document.getElementById('requests-content');
  if (!el) return;

  const pending = requests.filter(r => r.status === 'pending');
  // A request answered or dismissed elsewhere needs no reply from here.
  drafts.keepOnly(pending.map(r => r.id));
  const focus = captureFocus(el);
  const scrollTop = el.scrollTop;

  const badge = document.getElementById('requests-badge');
  if (badge) {
    badge.textContent = String(pending.length);
    badge.hidden = pending.length === 0;
  }

  if (requests.length === 0) {
    el.innerHTML = '<p class="requests-empty">No requests from agents yet.</p>';
    return;
  }

  const knownTickets = new Set((state.tickets ?? []).map(t => t.id));
  const resolved = requests.filter(r => r.status !== 'pending');
  el.innerHTML = resolved.length > 0
    ? `<div class="requests-toolbar"><button class="requests-clear-btn" id="requests-clear-answered">Clear resolved (${resolved.length})</button></div>`
    : '';
  document.getElementById('requests-clear-answered')?.addEventListener('click', async () => {
    await act('/api/human-requests/answered', null);
  });

  for (const req of requests) {
    const item = document.createElement('div');
    item.className = `request-item request-item--${req.status}${req.urgency === 'high' && req.status === 'pending' ? ' request-item--high' : ''}`;
    item.dataset.id = req.id;

    const timeStr = new Date(req.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const msgHtml = window.marked ? window.marked.parse(req.message) : esc(req.message);
    item.innerHTML = `
      <div class="request-header">
        <span class="request-agent">${esc([req.agentName, ...(req.alsoWaiting ?? [])].join(', '))}</span>
        ${statusBadge(req)}
        <span class="request-ticket-slot"></span>
        <span class="request-time">${timeStr}</span>
      </div>
      <div class="request-message">${msgHtml}</div>
      ${filesBody(req)}
      ${req.status === 'pending' ? pendingBody(req) : resolvedBody(req)}`;

    wireFiles(item);
    wireTickets(item, req, knownTickets);
    if (req.status === 'pending') wirePending(item, req);
    el.appendChild(item);
  }

  el.scrollTop = scrollTop;
  restoreFocus(el, focus);
}
