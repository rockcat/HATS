// ── Switching runners ─────────────────────────────────────────────────────────
//
// With a runner manager, each project has its own runner, and the project
// badge lists them all: choosing another project opens its runner's
// dashboard, and a project with no runner can be started from here (admins
// only). Sign-in is shared, so the other dashboard opens signed in. The
// launcher, the runner manager's own page, lists them all too, and is where
// a dashboard goes when its runner stops.
//
// Without one, project.js switches projects inside this runner, as before.

import { browserUrl } from './services.js';

const POLL_MS  = 2_000;
/** How long the stopping notice shows before the launcher opens. */
const LEAVE_MS = 4_000;
const START_MS = 120_000;

/** Whether this runner has a runner manager to ask. */
export async function hasRunnerManager() {
  try { return (await fetch('/api/runners')).ok; } catch { return false; }
}

/** Where a runner's dashboard is, from this page's point of view. */
function runnerUrl(runner) {
  return (runner.url && browserUrl(runner.url)) || `${location.protocol}//${location.hostname}:${runner.port}`;
}

const STATUS_LABEL = {
  running: 'running', starting: 'starting…', stopped: 'stopped', unreachable: 'not answering',
};

function message(list, text) {
  list.innerHTML = '';
  const div = document.createElement('div');
  div.className = 'project-switcher-loading';
  div.textContent = text;
  list.appendChild(div);
}

/**
 * The project a link asks for, as in /?open=paige from the Project Designer,
 * or null. Taken out of the address so a reload does not act on it again.
 */
export function takeRequestedProject() {
  const params = new URLSearchParams(location.search);
  const wanted = params.get('open')?.trim();
  if (!wanted) return null;
  params.delete('open');
  const query = params.toString();
  history.replaceState(null, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
  return wanted;
}

/**
 * Open `project`'s runner, as if it had been chosen from the badge: a running
 * one opens, one that can be launched is, and otherwise the list stays open
 * to show why not.
 */
export async function openRunnerFor(project, currentId) {
  if (project.toLowerCase() === (currentId ?? '').toLowerCase()) return;
  document.getElementById('project-switcher').hidden = false;
  await loadRunnerList(currentId);
  const row = [...document.querySelectorAll('.runner-row')]
    .find((r) => r.dataset.project?.toLowerCase() === project.toLowerCase());
  if (row?.classList.contains('runner-row--open')) row.click();
  else row?.querySelector('.runner-launch-btn')?.click();
}

/** The project this dashboard's runner holds, as the list was last filled for. */
let currentProjectOfPage = null;

/** The launcher's port, as the runner manager last said. */
let launcherPort = null;

/** The launcher's address from this page, or null when the manager has not said. Pure. */
export function launcherUrl(port, here = location) {
  return port ? `${here.protocol}//${here.hostname}:${port}/` : null;
}

/** Fill the switcher with every project and its runner. */
export async function loadRunnerList(currentId) {
  currentProjectOfPage = currentId;
  const list = document.getElementById('project-switcher-list');
  message(list, 'Loading…');
  let data;
  try {
    const res = await fetch('/api/runners');
    if (!res.ok) throw new Error(String(res.status));
    data = await res.json();
  } catch {
    message(list, 'Could not reach the runner manager.');
    return;
  }
  const { projects, canLaunch } = data;
  launcherPort = data.launcherPort ?? null;
  if (!projects.length) { message(list, 'No projects found.'); return; }

  list.innerHTML = '';
  for (const project of projects) list.appendChild(projectRow(project, currentId, canLaunch));
  const home = launcherUrl(launcherPort);
  if (home) {
    const link = document.createElement('a');
    link.className = 'project-switcher-row runner-home-link';
    link.href = home;
    link.textContent = 'All projects…';
    link.title = 'The launcher: every project, new projects and imports';
    list.appendChild(link);
  }
}

function projectRow(project, currentId, canLaunch) {
  const { id, name, runner } = project;
  const row = document.createElement('div');
  row.className = 'project-switcher-row runner-row';
  row.title = id;
  row.dataset.project = id;

  const label = document.createElement('span');
  label.className = 'runner-row-name';
  label.textContent = name;
  row.appendChild(label);

  const isCurrent = id.toLowerCase() === (currentId ?? '').toLowerCase();
  if (isCurrent) row.classList.add('active');

  const status = document.createElement('span');
  status.className = `runner-status runner-status--${runner?.status ?? 'none'}`;
  status.textContent = isCurrent ? 'this runner' : runner ? STATUS_LABEL[runner.status] : 'no runner';
  row.appendChild(status);

  // Docker restarts a runner that exits by itself, so stopping goes through
  // the runner manager, which can only reach a runner in a container.
  const canStop = canLaunch && runner?.status === 'running' && Boolean(runner.container);
  if (canStop) row.appendChild(button('Stop', () => void stopRunner(id, name, isCurrent, status)));

  if (isCurrent) return row;

  if (runner?.status === 'running') {
    row.classList.add('runner-row--open');
    row.title = `Open ${name}'s runner on port ${runner.port}`;
    row.addEventListener('click', () => { location.href = runnerUrl(runner); });
  } else if (canLaunch && (!runner || (runner.status === 'stopped' && (runner.managed || runner.container)))) {
    // A stopped runner is started again as it was. One that is not answering,
    // or stopped and out of reach, is left alone: if it came back, two
    // runners would share one project.
    const launch = button(runner ? 'Start' : 'Launch', () => void launchRunner(id, status, launch));
    row.appendChild(launch);
  }
  return row;
}

function button(text, onClick) {
  const b = document.createElement('button');
  b.className = 'project-switcher-load-btn runner-launch-btn';
  b.textContent = text;
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
  return b;
}

/**
 * Stop a runner. It lets its agents finish the turn they are in and saves,
 * which can take half a minute; this one's dashboard then loses its
 * connection, so the page says what happened.
 */
async function stopRunner(project, name, isCurrent, status) {
  const what = isCurrent ? 'this runner' : `${name}'s runner`;
  if (!confirm(`Stop ${what}? Its agents finish what they are doing and it saves before it stops.`)) return;
  status.textContent = 'stopping…';
  status.className = 'runner-status runner-status--starting';
  if (isCurrent) showStopping(name);

  const res = await fetch(`/api/runners/${encodeURIComponent(project)}/stop`, { method: 'POST' }).catch(() => null);
  if (!res || !res.ok) {
    const body = res ? await res.json().catch(() => ({})) : {};
    // This runner may have gone before it could answer, which is success.
    if (isCurrent && !res) return;
    if (isCurrent) document.getElementById('runner-stopping')?.remove();
    status.textContent = 'could not stop';
    status.className = 'runner-status runner-status--stopped';
    status.title = body.error ?? 'The runner manager is not answering';
    return;
  }
  if (!isCurrent) void loadRunnerList(currentProjectOfPage);
}

/**
 * Cover this dashboard while its runner stops: it is about to lose its
 * connection. Then go to the launcher, where it can be started again.
 */
function showStopping(name) {
  const cover = document.createElement('div');
  cover.id = 'runner-stopping';
  cover.className = 'runner-stopping';
  const home = launcherUrl(launcherPort);
  cover.textContent = `Stopping ${name}'s runner: its agents are finishing what they are doing, then it saves. `
    + (home ? 'The launcher opens next, where it can be started again.' : 'Start it again from another runner\'s project list.');
  document.body.appendChild(cover);
  if (home) setTimeout(() => { location.href = home; }, LEAVE_MS);
}

/** Start a runner for `project`, wait for it to answer, then open it. */
async function launchRunner(project, status, button) {
  button.disabled = true;
  button.textContent = 'Starting…';
  status.textContent = 'starting…';
  status.className = 'runner-status runner-status--starting';

  const res = await fetch('/api/runners', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project }),
  }).catch(() => null);
  if (!res || !res.ok) {
    const body = res ? await res.json().catch(() => ({})) : {};
    status.textContent = 'could not start';
    status.className = 'runner-status runner-status--stopped';
    status.title = body.error ?? 'The runner manager is not answering';
    button.disabled = false;
    button.textContent = 'Retry';
    return;
  }

  // A new runner takes a few seconds to load its project and report in.
  const deadline = Date.now() + START_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const list = await fetch('/api/runners').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const runner = list?.projects.find((p) => p.id.toLowerCase() === project.toLowerCase())?.runner;
    if (runner?.status === 'running') { location.href = runnerUrl(runner); return; }
  }
  status.textContent = 'started, not answering yet';
  button.disabled = false;
  button.textContent = 'Launch';
}
