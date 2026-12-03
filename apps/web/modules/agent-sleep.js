// ── Putting an agent to sleep, and waking it ─────────────────────────────────
//
// Asleep, an agent stays on the team but takes no part until woken: what is
// sent to it waits, and its teammates are told it is unavailable.

import { notify } from './notice.js';

/** Ask the runner to put `name` to sleep, or wake it. */
export async function setAgentAsleep(name, asleep) {
  try {
    const res = await fetch(`/api/agents/${encodeURIComponent(name)}/sleep`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ asleep }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) throw new Error(data.error ?? `Failed (${res.status})`);
    notify(asleep ? `${name} is asleep` : `${name} is awake`, 'info');
    return true;
  } catch (err) {
    notify(`Could not ${asleep ? 'put' : 'wake'} ${name}${asleep ? ' to sleep' : ''}: ${err.message}`, 'error');
    return false;
  }
}

/** Show the Sleep / Wake button as right for `agent`. */
export function showSleepState(agent) {
  const btn = document.getElementById('agent-sleep-btn');
  if (!btn) return;
  const asleep = !!agent?.sleeping;
  btn.textContent = asleep ? 'Wake' : 'Sleep';
  btn.title = asleep
    ? 'Wake this agent: it works through anything that waited'
    : 'Put this agent to sleep: it stays on the team but takes no part until woken';
  btn.classList.toggle('agent-sleep-btn--asleep', asleep);
  btn.dataset.asleep = asleep ? '1' : '';
}

/** Wire the button to whichever agent `currentName()` names. */
export function initAgentSleep(currentName) {
  document.getElementById('agent-sleep-btn')?.addEventListener('click', async (e) => {
    const name = currentName();
    if (!name) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    await setAgentAsleep(name, !btn.dataset.asleep);
    btn.disabled = false; // the agent update that follows redraws its label
  });
}
