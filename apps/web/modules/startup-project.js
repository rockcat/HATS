// ── Opening another project on this runner ───────────────────────────────────
//
// With a runner manager, the main runner never switches project while it
// runs. Choosing another one here makes it the project this runner starts
// with, and the runner restarts onto it: PUT /api/project/startup.

import { notify } from './notice.js';

const POLL_MS = 2_000;
const WAIT_MS = 180_000;

/** The question asked before the runner restarts. Pure. */
export function openHereQuestion(name, currentName) {
  return `Open ${name} on this runner instead of ${currentName}?\n\n`
    + `This runner restarts: its agents finish what they are doing and it saves, then it comes back with ${name}. `
    + `${currentName} can then run on a runner of its own.`;
}

function cover(text) {
  let el = document.getElementById('runner-stopping');
  if (!el) {
    el = document.createElement('div');
    el.id = 'runner-stopping';
    el.className = 'runner-stopping';
    document.body.appendChild(el);
  }
  el.textContent = text;
}

/** Wait until this runner answers with `project`, then reload onto it. */
async function waitFor(project, name) {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const current = await fetch('/api/project').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (current?.id?.toLowerCase() === project.toLowerCase()) { location.reload(); return; }
  }
  cover(`${name} has not come up after three minutes. Check the runner's log: docker compose logs hats`);
}

/** Make `project` the one this runner opens, restarting onto it. */
export async function openHere(project, name, currentName) {
  if (!confirm(openHereQuestion(name, currentName))) return;
  const res = await fetch('/api/project/startup', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: project }),
  }).catch(() => null);
  const body = res ? await res.json().catch(() => ({})) : {};
  if (!res?.ok) { notify(`Could not open ${name} here: ${body.error ?? 'the runner did not answer'}`, 'error'); return; }
  if (!body.restarting) {
    notify(`${name} opens on this runner when it is next restarted.`);
    return;
  }
  document.getElementById('project-switcher').hidden = true;
  cover(`Restarting with ${name}: ${currentName}'s agents are finishing what they are doing, then it saves. This page reloads when ${name} is ready.`);
  await waitFor(project, name);
}
