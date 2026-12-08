// ── An agent's avatar, in its Configure panel ──────────────────────────────────
//
// Picking one shows it at once in the agent's panel; Apply saves it to the
// running agent (and its saved team), as the rest of the panel does.

import { getAvatars, setAvatarOverride } from './avatars.js';
import { agentConfigs } from './state.js';

const select = () => document.getElementById('agent-config-avatar');

/** The body for the avatar route, or null when the choice is unchanged. "" means none chosen. */
export function avatarChange(current, chosen) {
  const next = String(chosen ?? '');
  return next === String(current ?? '') ? null : { avatar: next };
}

let bound = null; // { name, avatar } as the panel was filled

function preview(file, name) {
  if (!window.avatarAPI) return;
  getAvatars().then(avatars => {
    // None chosen: the avatar named like the agent, as the cards show it.
    const av = file ? avatars.find(a => a.file === file)
      : avatars.find(a => a.name.toLowerCase() === name.toLowerCase());
    const bg = agentConfigs.get(name)?.background ?? null;
    if (av) window.avatarAPI.show(av.file, av.camera, av.rotate, av.fov, av.scale, bg);
    else window.avatarAPI.hide();
  });
}

/** Fill the menu for this agent. */
export async function bindAgentAvatar(agent) {
  const sel = select();
  if (!sel || !agent) return;
  bound = { name: agent.name, avatar: agent.avatar ?? '' };
  const avatars = await getAvatars();
  if (bound.name !== agent.name) return; // another agent opened meanwhile
  sel.innerHTML = '';
  sel.append(new Option('(the one named like the agent)', ''));
  for (const av of avatars) sel.append(new Option(av.name, av.file));
  // One the list no longer has is still shown, so Apply does not drop it unasked.
  if (bound.avatar && !avatars.some(a => a.file === bound.avatar)) {
    sel.append(new Option(`${bound.avatar} (missing)`, bound.avatar));
  }
  sel.value = bound.avatar;
}

export function initAgentAvatar() {
  select()?.addEventListener('change', () => {
    if (bound) preview(select().value, bound.name);
  });
}

/** Save the avatar if it changed; part of the Configure panel's Apply. */
export async function saveAgentAvatar(name) {
  if (!bound || bound.name !== name) return;
  const body = avatarChange(bound.avatar, select()?.value);
  if (!body) return;
  const r = await fetch(`/api/agents/${encodeURIComponent(name)}/avatar`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'Could not change the avatar');
  bound = { name, avatar: body.avatar };
  setAvatarOverride(name, body.avatar || null);
}
