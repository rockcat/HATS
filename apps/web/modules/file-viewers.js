// ── How each kind of file is drawn ───────────────────────────────────────────
//
// One renderer per kind from file-types.js. Each says what it needs: the
// file's address (url), its text, or its bytes. file-preview.js fetches that
// and calls render(el, { url, name, text, bytes }).
//
// Word and Excel files are read in the browser by libraries the runner serves
// from its own node_modules, loaded the first time one is opened.

import { esc } from './utils.js';
import { parseCsv } from './csv.js';
import { htmlForPreview, SANDBOX } from './html-preview.js';

const TABLE_ROWS = 500;

// ── Shared pieces ────────────────────────────────────────────────────────────

const pre = (el, text) => { el.innerHTML = `<pre class="file-viewer-pre">${esc(text)}</pre>`; };

const cell = (v) => esc(v instanceof Date ? v.toISOString().replace(/T00:00:00\.000Z$/, '') : v ?? '');

/** A table of rows, the first being the header, with a note when some are left out. */
function tableHtml(rows, total = rows.length) {
  const shown = rows.slice(0, TABLE_ROWS + 1);
  const [head = [], ...body] = shown;
  const width = Math.max(head.length, ...body.map(r => r.length));
  const pad = (r) => Array.from({ length: width }, (_, i) => r[i]);
  const more = total > shown.length
    ? `<div class="file-preview-note">Showing the first ${body.length} of ${total - 1} rows.</div>` : '';
  return `${more}<div class="file-preview-table-wrap"><table class="file-preview-table">
    <thead><tr>${pad(head).map(h => `<th>${cell(h)}</th>`).join('')}</tr></thead>
    <tbody>${body.map(r => `<tr>${pad(r).map(c => `<td>${cell(c)}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>`;
}

/** Put untrusted HTML in a sandboxed frame with no scripts and no network. */
function sandboxed(el, html, title) {
  el.innerHTML = `<iframe class="file-viewer-iframe file-preview-html" title="${esc(title)}"></iframe>`;
  const frame = el.querySelector('iframe');
  frame.setAttribute('sandbox', SANDBOX.still);
  frame.srcdoc = htmlForPreview(html);
}

const loading = new Map();
/** Load a script the runner serves once, and give back the global it sets. */
function libraryGlobal(src, global) {
  if (window[global]) return Promise.resolve(window[global]);
  if (!loading.has(src)) {
    loading.set(src, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => window[global] ? resolve(window[global]) : reject(new Error(`${global} did not load`));
      s.onerror = () => { loading.delete(src); reject(new Error(`Could not load ${src}`)); };
      document.head.appendChild(s);
    }));
  }
  return loading.get(src);
}

// ── HTML: still by default, scripts on request, source a click away ─────────

function renderHtml(el, { text }) {
  el.innerHTML = `<div class="file-preview-bar">
      <span class="file-preview-bar-note">Scripts are off. The page can't load anything from the internet.</span>
      <button type="button" class="files-btn" data-html="scripts" title="Run this page's scripts. It still can't reach the dashboard or act as you.">Run scripts</button>
      <button type="button" class="files-btn" data-html="source">Source</button>
    </div>
    <iframe class="file-viewer-iframe file-preview-html" title="HTML preview"></iframe>`;
  const frame = el.querySelector('iframe');
  const note = el.querySelector('.file-preview-bar-note');
  const show = (scripts) => {
    frame.setAttribute('sandbox', scripts ? SANDBOX.scripts : SANDBOX.still);
    frame.srcdoc = htmlForPreview(text, { scripts });
  };
  show(false);
  el.querySelector('[data-html="scripts"]').addEventListener('click', (e) => {
    show(true);
    note.textContent = 'Scripts are running, sandboxed: the page can reach the internet, but not the dashboard or your session.';
    e.currentTarget.disabled = true;
  });
  el.querySelector('[data-html="source"]').addEventListener('click', (e) => {
    const showing = frame.hidden;
    frame.hidden = !showing;
    el.querySelector('.file-preview-source')?.remove();
    if (!showing) frame.insertAdjacentHTML('afterend', `<pre class="file-viewer-pre file-preview-source">${esc(text)}</pre>`);
    e.currentTarget.textContent = showing ? 'Source' : 'Page';
  });
}

// ── Word and Excel ──────────────────────────────────────────────────────────

async function renderDocx(el, { bytes, name }) {
  const mammoth = await libraryGlobal('/nm/mammoth/mammoth.browser.min.js', 'mammoth');
  const { value } = await mammoth.convertToHtml({ arrayBuffer: bytes.buffer });
  const style = '<style>body{font:14px/1.5 system-ui,sans-serif;max-width:52rem;margin:1.5rem auto;padding:0 1rem;color:#222;background:#fff}'
    + 'table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 6px}img{max-width:100%}</style>';
  sandboxed(el, style + value, name);
}

async function renderXlsx(el, { bytes }) {
  const read = await libraryGlobal('/nm/read-excel-file/bundle/read-excel-file.min.js', 'readXlsxFile');
  const result = await read(new Blob([bytes]), { worker: false });
  // Version 9 gives every sheet; older versions gave the first sheet's rows.
  const sheets = Array.isArray(result?.[0]?.data) ? result : [{ sheet: 'Sheet 1', data: result ?? [] }];
  const tabs = sheets.length > 1
    ? `<div class="file-preview-bar">${sheets.map((s, i) =>
        `<button type="button" class="files-btn" data-sheet="${i}"${i === 0 ? ' disabled' : ''}>${esc(s.sheet)}</button>`).join('')}</div>`
    : '';
  el.innerHTML = `${tabs}<div class="file-preview-sheet"></div>`;
  const body = el.querySelector('.file-preview-sheet');
  const show = (i) => {
    body.innerHTML = sheets[i].data.length ? tableHtml(sheets[i].data) : '<div class="file-viewer-loading">This sheet is empty.</div>';
    el.querySelectorAll('[data-sheet]').forEach(b => { b.disabled = Number(b.dataset.sheet) === i; });
  };
  el.querySelectorAll('[data-sheet]').forEach(b => b.addEventListener('click', () => show(Number(b.dataset.sheet))));
  show(0);
}

// ── Every kind ──────────────────────────────────────────────────────────────

/** need: 'url' (the browser fetches it), 'text', or 'bytes'. */
export const VIEWERS = {
  image: {
    need: 'url',
    render: (el, { url, name }) => {
      el.innerHTML = `<div class="file-viewer-img-wrap"><img src="${esc(url)}" class="file-viewer-img" alt="${esc(name)}"></div>`;
    },
  },
  pdf: {
    need: 'url',
    render: (el, { url }) => { el.innerHTML = `<iframe src="${esc(url)}" class="file-viewer-iframe" title="PDF preview"></iframe>`; },
  },
  audio: {
    need: 'url',
    render: (el, { url }) => { el.innerHTML = `<div class="file-viewer-media"><audio src="${esc(url)}" controls preload="metadata"></audio></div>`; },
  },
  video: {
    need: 'url',
    render: (el, { url }) => { el.innerHTML = `<div class="file-viewer-media"><video src="${esc(url)}" controls preload="metadata" class="file-viewer-video"></video></div>`; },
  },
  markdown: {
    need: 'text',
    render: (el, { text }) => {
      if (!window.marked) return pre(el, text);
      // Markdown may hold raw HTML, so it is drawn sandboxed like an HTML file.
      const css = '<style>body{font:14px/1.6 system-ui,sans-serif;max-width:52rem;margin:1rem auto;padding:0 1rem;color:#222;background:#fff}'
        + 'pre,code{background:#f4f4f4;border-radius:3px}pre{padding:8px;overflow:auto}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 6px}img{max-width:100%}</style>';
      sandboxed(el, css + window.marked.parse(text), 'Markdown preview');
    },
  },
  csv: {
    need: 'text',
    render: (el, { text }) => { const { rows, total } = parseCsv(text, TABLE_ROWS + 1); el.innerHTML = tableHtml(rows, total); },
  },
  tsv: {
    need: 'text',
    render: (el, { text }) => { const { rows, total } = parseCsv(text, TABLE_ROWS + 1, '\t'); el.innerHTML = tableHtml(rows, total); },
  },
  json: {
    need: 'text',
    render: (el, { text }) => {
      try { pre(el, JSON.stringify(JSON.parse(text), null, 2)); } catch { pre(el, text); }
    },
  },
  jsonl: {
    need: 'text',
    render: (el, { text }) => {
      pre(el, text.split('\n').filter(l => l.trim()).map(l => {
        try { return JSON.stringify(JSON.parse(l), null, 2); } catch { return l; }
      }).join('\n\n'));
    },
  },
  html: { need: 'text', render: renderHtml },
  docx: { need: 'bytes', render: renderDocx },
  xlsx: { need: 'bytes', render: renderXlsx },
  text: { need: 'text', render: (el, { text }) => pre(el, text) },
};
