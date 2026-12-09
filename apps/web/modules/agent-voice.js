// ── An agent's voice, in its Configure panel ──────────────────────────────────
//
// A voice and, for voices with several, a speaker. The play button lets you
// hear the choice first; Apply saves it to the running agent (and its saved
// team), as the rest of the panel does, and the agent speaks with it at once.

import {
  getVoices, speakerNames, playVoicePreview, setVoiceOverride, setSpeakerOverride,
  setSpeechAgent, findVoiceForAgent,
} from './voice.js';

const el = id => document.getElementById(id);
const voiceSel   = () => el('agent-config-voice');
const speakerSel = () => el('agent-config-speaker');

/** The body for the voice route, or null when nothing changed. "" means none chosen. */
export function voiceChange(current, chosen) {
  const now  = { voice: String(current?.voice ?? ''), speakerName: String(current?.speakerName ?? '') };
  const next = { voice: String(chosen?.voice ?? ''),  speakerName: String(chosen?.speakerName ?? '') };
  if (!next.voice) next.speakerName = '';
  return now.voice === next.voice && now.speakerName === next.speakerName ? null : next;
}

let bound = null; // { name, voice, speakerName } as the panel was filled

function fillSpeakers(voices, voiceName, chosen) {
  const sel = speakerSel();
  if (!sel) return;
  const names = speakerNames(voices.find(v => v.name === voiceName));
  sel.innerHTML = '';
  sel.append(new Option('(default speaker)', ''));
  for (const n of names) sel.append(new Option(n, n));
  if (chosen && !names.includes(chosen)) sel.append(new Option(`${chosen} (missing)`, chosen));
  sel.value = chosen ?? '';
  sel.hidden = names.length === 0 && !chosen;
}

/** Fill the menus for this agent. */
export async function bindAgentVoice(agent) {
  const sel = voiceSel();
  if (!sel || !agent) return;
  bound = { name: agent.name, voice: agent.voice ?? '', speakerName: agent.speakerName ?? '' };
  const voices = await getVoices();
  if (bound.name !== agent.name) return; // another agent opened meanwhile
  sel.innerHTML = '';
  sel.append(new Option(voices.length ? `(default: ${voices[0].name})` : '(no voices available)', ''));
  for (const v of voices) sel.append(new Option(v.name, v.name));
  // One the list no longer has is still shown, so Apply does not drop it unasked.
  if (bound.voice && !voices.some(v => v.name === bound.voice)) {
    sel.append(new Option(`${bound.voice} (missing)`, bound.voice));
  }
  sel.value = bound.voice;
  fillSpeakers(voices, bound.voice, bound.speakerName);
}

export function initAgentVoice() {
  voiceSel()?.addEventListener('change', async () => {
    fillSpeakers(await getVoices(), voiceSel().value, '');
  });
  el('agent-config-preview-voice')?.addEventListener('click', async () => {
    const btn = el('agent-config-preview-voice');
    btn.disabled = true;
    try {
      const voices = await getVoices();
      const voice  = voiceSel().value || voices[0]?.name;
      await playVoicePreview(voice, speakerSel()?.value || undefined);
    } finally { btn.disabled = false; }
  });
}

/** Save the voice if it changed; part of the Configure panel's Apply. */
export async function saveAgentVoice(name) {
  if (!bound || bound.name !== name) return;
  const body = voiceChange(bound, { voice: voiceSel()?.value, speakerName: speakerSel()?.value });
  if (!body) return;
  const r = await fetch(`/api/agents/${encodeURIComponent(name)}/voice`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'Could not change the voice');
  bound = { name, ...body };
  setVoiceOverride(name, body.voice || null);
  setSpeakerOverride(name, body.speakerName || null);
  const voices = await getVoices();
  setSpeechAgent(name, findVoiceForAgent(name, voices), body.speakerName || null);
}
