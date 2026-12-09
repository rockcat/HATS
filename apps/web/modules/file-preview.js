// ── Previewing a project file ────────────────────────────────────────────────
//
// Used by the preview pane in Project Files and by the file viewer that opens
// from Requests and from links to a file. file-types.js decides which viewer a
// file gets; file-viewers.js draws it. To show a new kind of file, add it to
// both.

import { esc } from './utils.js';
import { viewerKind, looksLikeText } from './file-types.js';
import { VIEWERS } from './file-viewers.js';
import { fileUrl, dashboardLinkFor, fileFromSearch, baseName, copyWithFeedback } from './file-links.js';

/** Files larger than this are not loaded to preview; download them instead. */
const MAX_TEXT_BYTES  = 2 * 1024 * 1024;
const MAX_BYTES       = 25 * 1024 * 1024;

/** Whether a file of this name may be shown, rather than only downloaded. */
export function canPreview(name) {
  return viewerKind(name) !== null;
}

const message = (el, text) => { el.innerHTML = `<div class="file-viewer-loading">${esc(text)}</div>`; };

/** Why a file could not be loaded, in words. */
export function loadFailure(status) {
  if (status === 404) return 'This file is not there. It may not have been written yet, or it was moved or deleted.';
  if (status === 401 || status === 403) return 'You are not allowed to open this file.';
  return 'Could not load this file.';
}

/** Said above a file shown as text because it is not really what its name says. */
export function misnamedNote(name) {
  const ext = String(name).split('.').pop();
  return `This file is named .${ext} but holds plain text, so it is shown as text.`;
}

class LoadError extends Error { constructor(status) { super(String(status)); this.status = status; } }

/**
 * Draw a preview of a project file into `el`. A newer call for the same
 * element wins, so clicking quickly through files never shows a stale one.
 */
export async function renderPreview(el, { name, path, size = 0 }) {
  const token = Symbol('preview');
  el._previewToken = token;
  const current = () => el._previewToken === token;
  let kind = viewerKind(name);
  if (!kind) return message(el, 'This kind of file cannot be shown here. Download it to open it.');
  const url = fileUrl(path);
  const viewer = VIEWERS[kind];
  if (viewer?.need === 'url') return viewer.render(el, { url, name });

  const limit = viewer?.need === 'bytes' ? MAX_BYTES : MAX_TEXT_BYTES;
  if (size > limit) return message(el, 'This file is too large to preview. Download it to open it.');

  message(el, 'Loading…');
  try {
    const res = await fetch(url);
    if (!res.ok) throw new LoadError(res.status);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!current()) return;
    if (kind === 'maybe-text') {
      if (bytes.length > MAX_TEXT_BYTES || !looksLikeText(bytes)) {
        return message(el, 'This kind of file cannot be shown here. Download it to open it.');
      }
      kind = 'text';
    }
    const { need, render } = VIEWERS[kind];
    const text = need === 'text' ? new TextDecoder().decode(bytes) : undefined;
    try {
      await render(el, { url, name, text, bytes });
    } catch (err) {
      // Agents sometimes save plain text under a name like report.docx.
      if (need !== 'bytes' || !looksLikeText(bytes) || !current()) throw err;
      VIEWERS.text.render(el, { text: new TextDecoder().decode(bytes) });
      el.insertAdjacentHTML('afterbegin', `<div class="file-preview-note">${esc(misnamedNote(name))}</div>`);
    }
  } catch (err) {
    if (current()) message(el, loadFailure(err instanceof LoadError ? err.status : 0));
  }
}

// ── The file viewer: a preview that fills the screen ────────────────────────

export function openFileViewer(name, relativePath, size = 0) {
  const modal = document.getElementById('file-viewer-modal');
  const dl    = document.getElementById('file-viewer-download');
  document.getElementById('file-viewer-name').textContent = name;
  modal.dataset.path = relativePath;
  dl.href     = fileUrl(relativePath);
  dl.download = name;
  modal.hidden = false;
  void renderPreview(document.getElementById('file-viewer-body'), { name, path: relativePath, size });
}

export function initFileViewer() {
  const modal = document.getElementById('file-viewer-modal');
  document.getElementById('file-viewer-copy-link').addEventListener('click', (e) => {
    if (modal.dataset.path) void copyWithFeedback(dashboardLinkFor(modal.dataset.path), e.currentTarget);
  });
  document.getElementById('file-viewer-close').addEventListener('click', () => { modal.hidden = true; });
  modal.addEventListener('click', (e) => { if (e.target === e.currentTarget) modal.hidden = true; });

  // A dashboard link to a file opens on it.
  const linked = fileFromSearch(window.location.search);
  if (linked) openFileViewer(baseName(linked), linked);
}
