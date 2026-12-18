// ── The launcher ─────────────────────────────────────────────────────────────
//
// Every project, with its runner: open a running one, start or stop one,
// make a new project or bring one in. It needs no runner to be up.

import { rowActions, statusText } from './launcher-model.js';
import { browserUrl } from '/web/services.js';
import { downloadName, importSummary, needsNewId } from '/web/project-transfer-text.js';

const POLL_MS = 5_000;
const $ = (id) => document.getElementById(id);

let me = null;
let pollTimer = null;
/** Projects being started or stopped from this page, so the list does not undo the label. */
const busy = new Map();

const runnerHref = (runner) =>
  (runner.url && browserUrl(runner.url)) || `${location.protocol}//${location.hostname}:${runner.port}/`;

function notify(text, isError = false) {
  const el = $('notice');
  el.textContent = text;
  el.classList.toggle('error', isError);
  el.hidden = !text;
}

async function errorOf(res, fallback) {
  const body = res ? await res.json().catch(() => ({})) : {};
  return body.error ?? body.message ?? fallback;
}

// ── Signing in ───────────────────────────────────────────────────────────────

async function whoAmI() {
  const res = await fetch('/api/auth/me').catch(() => null);
  return res?.ok ? res.json() : null;
}

function showSignedIn(user) {
  me = user;
  $('sign-in').hidden = true;
  $('projects').hidden = false;
  $('who').textContent = `${user.username}${user.role === 'admin' ? ' (admin)' : ''}`;
  $('who').hidden = false;
  $('sign-out').hidden = false;
  $('admin-tools').hidden = user.role !== 'admin';
  void refresh();
  clearInterval(pollTimer);
  pollTimer = setInterval(() => void refresh(), POLL_MS);
}

function showSignIn() {
  me = null;
  clearInterval(pollTimer);
  $('projects').hidden = true;
  $('who').hidden = true;
  $('sign-out').hidden = true;
  $('sign-in').hidden = false;
  $('sign-in-form').querySelector('input')?.focus();
}

$('sign-in-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  $('sign-in-error').textContent = '';
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: form.get('username'), password: form.get('password') }),
  }).catch(() => null);
  if (!res?.ok) { $('sign-in-error').textContent = await errorOf(res, 'The sign-in service is not answering'); return; }
  const user = await whoAmI();
  if (user) showSignedIn(user);
});

$('sign-out').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => null);
  showSignIn();
});

// ── The project list ─────────────────────────────────────────────────────────

async function refresh() {
  const res = await fetch('/api/v1/runners').catch(() => null);
  if (res?.status === 401) { showSignIn(); return; }
  if (!res?.ok) { notify(await errorOf(res, 'The runner manager is not answering'), true); return; }
  const { projects, canLaunch } = await res.json();
  render(projects, canLaunch);
}

function render(projects, canLaunch) {
  const list = $('project-list');
  list.innerHTML = '';
  if (!projects.length) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = me?.role === 'admin'
      ? 'No projects yet. Create one below, or import one exported from another machine.'
      : 'No projects yet. An admin can create one.';
    list.appendChild(empty);
    return;
  }
  const options = { admin: me?.role === 'admin', canLaunch };
  for (const project of projects) list.appendChild(row(project, options));
}

function row({ id, name, runner }, options) {
  const li = document.createElement('li');
  li.className = `project project--${runner?.status ?? 'none'}`;

  const title = document.createElement('div');
  title.className = 'project-name';
  title.textContent = name;
  if (name !== id) title.title = id;

  const status = document.createElement('div');
  status.className = 'project-status';
  status.textContent = busy.get(id) ?? statusText(runner);

  const actions = document.createElement('div');
  actions.className = 'project-actions';
  if (!busy.has(id)) {
    for (const action of rowActions(runner, options)) actions.appendChild(actionButton(action, id, name, runner));
  }

  li.append(title, status, actions);
  return li;
}

const LABEL = { open: 'Open', start: 'Start', stop: 'Stop', export: 'Export' };

function actionButton(action, id, name, runner) {
  const b = document.createElement(action === 'open' ? 'a' : 'button');
  b.className = `btn btn--${action}`;
  b.textContent = LABEL[action];
  if (action === 'open') { b.href = runnerHref(runner); return b; }
  b.type = 'button';
  b.addEventListener('click', () => {
    if (action === 'start') void start(id, name);
    if (action === 'stop') void stop(id, name);
    if (action === 'export') void exportProject(id);
  });
  return b;
}

async function start(id, name) {
  busy.set(id, 'Starting…');
  notify('');
  void refresh();
  const res = await fetch('/api/v1/runners', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project: id }),
  }).catch(() => null);
  busy.delete(id);
  if (!res?.ok) notify(`Could not start ${name}: ${await errorOf(res, 'the runner manager is not answering')}`, true);
  else notify(`${name} is starting. It shows as running once its team has loaded, usually within a minute.`);
  void refresh();
}

async function stop(id, name) {
  if (!confirm(`Stop ${name}? Its agents finish what they are doing, then it saves and stops.`)) return;
  busy.set(id, 'Stopping…');
  notify('');
  void refresh();
  const res = await fetch(`/api/v1/runners/${encodeURIComponent(id)}/stop`, { method: 'POST' }).catch(() => null);
  busy.delete(id);
  if (!res?.ok) notify(`Could not stop ${name}: ${await errorOf(res, 'the runner manager is not answering')}`, true);
  void refresh();
}

// ── Making and moving projects ───────────────────────────────────────────────

$('new-project').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = e.target.elements.name;
  const name = input.value.trim();
  if (!name) return;
  const res = await fetch('/api/v1/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  }).catch(() => null);
  if (!res?.ok) { notify(`Could not create ${name}: ${await errorOf(res, 'the Project Server is not answering')}`, true); return; }
  input.value = '';
  notify(`Created ${name}. Start it to give it a runner, then add its team from its dashboard or the Project Designer.`);
  void refresh();
});

async function exportProject(id) {
  const credentials = $('export-credentials').checked ? '?credentials=true' : '';
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/export${credentials}`).catch(() => null);
  if (!res?.ok) { notify(`Could not export ${id}: ${await errorOf(res, 'the runner manager is not answering')}`, true); return; }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = downloadName(res.headers.get('Content-Disposition'), `${id}.hats.zip`);
  a.click();
  URL.revokeObjectURL(url);
}

$('import-btn').addEventListener('click', () => $('import-file').click());
$('import-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  notify(`Importing ${file.name}…`);
  let query = '';
  for (;;) {
    const res = await fetch(`/api/projects/import${query}`, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
    }).catch(() => null);
    if (res?.ok) { notify(importSummary(await res.json())); void refresh(); return; }
    const error = await errorOf(res, 'the runner manager is not answering');
    if (!needsNewId(res?.status, error)) { notify(`Could not import ${file.name}: ${error}`, true); return; }
    const id = prompt(`${error} Import it under another id:`);
    if (!id?.trim()) { notify(''); return; }
    query = `?as=${encodeURIComponent(id.trim())}`;
  }
});

// ── Start ────────────────────────────────────────────────────────────────────

const user = await whoAmI();
if (user) showSignedIn(user); else showSignIn();
