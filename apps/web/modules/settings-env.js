// ── Settings fields: the MCP servers' keys, and any other setting ─────────────
//
// Every key a shared MCP server in the catalogue reads is offered in Settings,
// so none has to be put in .env by hand. Saved values apply at once (a server
// started afterwards gets them) and are kept, encrypted, for the next start.

import { esc } from './utils.js';

/** The same rule the runner uses to decide what it encrypts and hides. */
export const SECRET_NAME = /(_API_KEY|_KEY|_SECRET|_TOKEN|_PASSWORD|_PASS)$/i;

const SETTING_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const isSecretName = (key) => SECRET_NAME.test(key);
export const validSettingName = (key) => SETTING_NAME.test(String(key ?? '').trim());

const varDef = (v) => (typeof v === 'string' ? { name: v } : v);

/**
 * One field per key the shared servers read, with the servers that read it.
 * Keys already shown elsewhere in Settings (`skip`) are left out, as are
 * per-agent servers, whose logins are set on the agent instead.
 */
export function mcpSettingFields(catalogue, skip = new Set()) {
  const byKey = new Map();
  for (const entry of catalogue ?? []) {
    if (!(entry.users ?? ['human']).includes('human')) continue;
    for (const def of (entry.envVars ?? []).map(varDef)) {
      if (def.type === 'features' || skip.has(def.name)) continue;
      const field = byKey.get(def.name) ?? {
        key: def.name,
        hint: def.placeholder && def.placeholder !== def.name ? def.placeholder : '',
        secret: def.type === 'password' || isSecretName(def.name),
        servers: [],
      };
      if (!field.servers.includes(entry.name)) field.servers.push(entry.name);
      byKey.set(def.name, field);
    }
  }
  return [...byKey.values()].sort((a, b) => a.servers[0].localeCompare(b.servers[0]) || a.key.localeCompare(b.key));
}

/** One setting's label and input. */
export function envFieldHtml({ key, value = '', label = key, hint = '', secret = false, note = '' }, readOnly = false) {
  const id = `env-field-${key}`;
  const attrs = `id="${esc(id)}" class="env-input" data-key="${esc(key)}" value="${esc(value)}"
    placeholder="${esc(hint)}" autocomplete="off" spellcheck="false"${readOnly ? ' disabled' : ''}`;
  const noteHtml = note ? `<span class="env-note">${esc(note)}</span>` : '';
  const input = secret
    ? `<div class="env-secret-wrap">
         <input type="password" ${attrs}>
         <button class="env-eye" type="button" data-for="${esc(id)}" title="Show/hide value"><span class="eye-icon">👁</span></button>
       </div>`
    : `<input type="text" ${attrs}>`;
  return `<div class="env-field"><label class="env-label" for="${esc(id)}">${esc(label)}${noteHtml}</label>${input}</div>`;
}

/** A row to add a setting no list knows about. */
export const addSettingHtml = () => `
  <div class="env-field env-add">
    <label class="env-label" for="env-new-key">Add a setting</label>
    <div class="env-add-row">
      <input type="text" id="env-new-key" class="env-input env-new-key" placeholder="NAME" autocomplete="off" spellcheck="false">
      <input type="text" id="env-new-value" class="env-input env-new-value" placeholder="value" autocomplete="off" spellcheck="false">
    </div>
  </div>`;

/** The added setting, as an update; null when there is none; an error when its name will not do. */
export function addedSetting(name, value) {
  const key = String(name ?? '').trim();
  if (!key) return null;
  if (!validSettingName(key)) return { error: `"${key}" is not a setting name: letters, digits and _ only.` };
  return { update: { [key]: String(value ?? '') } };
}

// The MCP section links here, and the field it was opened for is shown.
let focusKey = null;

/** Show this field when Settings next draws. */
export function focusSettingOnOpen(key) { focusKey = key; }

/** Called once Settings has drawn. */
export function revealFocusedSetting(root) {
  if (!focusKey) return;
  const input = root.querySelector(`.env-input[data-key="${CSS.escape(focusKey)}"]`);
  focusKey = null;
  if (!input) return;
  input.scrollIntoView({ block: 'center' });
  input.focus();
}
