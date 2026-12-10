// ── Settings section ────────────────────────────────────────────────────────────

import { esc } from './utils.js';
import { notify } from './notice.js';
import { setToolCallDetail, toolCallDetail } from './agent-detail.js';
import { resetProvidersCache, refreshProviderModels, loadProviders } from './providers.js';
import { resetPricingCache } from './pricing.js';
import { initModelCatalogue, openModelCatalogue } from './model-catalogue.js';
import { toggleMute } from './voice.js';
import { currentUser, logout } from './auth.js';
import {
  mcpSettingFields, envFieldHtml, addSettingHtml, addedSetting, revealFocusedSetting,
} from './settings-env.js';

export const ENV_META = {
  ANTHROPIC_API_KEY:  { label: 'Anthropic API Key',        group: 'API Keys',     secret: true,  hint: 'sk-ant-…'             },
  OPENAI_API_KEY:     { label: 'OpenAI API Key',            group: 'API Keys',     secret: true,  hint: 'sk-proj-…'            },
  GEMINI_API_KEY:     { label: 'Google Gemini API Key',     group: 'API Keys',     secret: true,  hint: 'AIzaSy…'              },
  BRAVE_API_KEY:      { label: 'Brave Search API Key',      group: 'API Keys',     secret: true,  hint: ''                     },
  GOOGLE_CLIENT_ID:   { label: 'Google sign-in Client ID',  group: 'API Keys',     secret: false, hint: '….apps.googleusercontent.com' },
  GOOGLE_CLIENT_SECRET: { label: 'Google sign-in Client Secret', group: 'API Keys', secret: true, hint: 'GOCSPX-…'             },
  ANTHROPIC_MODEL:    { label: 'Anthropic Default Model',   group: 'Models',       secret: false, hint: 'claude-haiku-4-5-20251001' },
  OPENAI_MODEL:       { label: 'OpenAI Default Model',      group: 'Models',       secret: false, hint: 'gpt-4.1-mini'              },
  GEMINI_MODEL:       { label: 'Gemini Default Model',      group: 'Models',       secret: false, hint: 'gemini-2.5-flash'           },
  OLLAMA_BASE_URL:    { label: 'Ollama Server URL',         group: 'Local Models', secret: false, hint: 'http://localhost:11434/v1'  },
  OLLAMA_MODEL:       { label: 'Ollama Default Model',      group: 'Local Models', secret: false, hint: 'llama3.2'                   },
  LM_STUDIO_BASE_URL: { label: 'LM Studio Server URL',      group: 'Local Models', secret: false, hint: 'http://localhost:1234/v1'   },
  LM_STUDIO_MODEL:    { label: 'LM Studio Default Model',   group: 'Local Models', secret: false, hint: 'model name from LM Studio'  },
};

export const GROUP_ORDER = ['API Keys', 'Models', 'Local Models', 'MCP servers', 'Other'];

let activeTab = 'general';

export function initSettings() {
  document.getElementById('mute-btn').addEventListener('click', toggleMute);
  // Cancel puts back what is saved; the section is shown and left from the menu.
  document.getElementById('settings-cancel').addEventListener('click', openSettings);
  document.getElementById('settings-save').addEventListener('click', saveSettings);
  document.getElementById('settings-view').addEventListener('click', e => {
    const opt = e.target.closest('.toggle-slider-opt');
    if (opt) {
      const slider = opt.closest('.toggle-slider');
      slider.querySelectorAll('.toggle-slider-opt').forEach(b => b.classList.remove('active'));
      opt.classList.add('active');
    }
    const tab = e.target.closest('.settings-tab-btn');
    if (tab) switchTab(tab.dataset.tab);
  });
  document.getElementById('logout-btn')?.addEventListener('click', logout);
}

function switchTab(tab) {
  activeTab = tab;
  document.querySelectorAll('.settings-tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.getElementById('settings-save').hidden   = tab !== 'general';
  document.getElementById('settings-cancel').hidden = tab !== 'general';
  document.querySelector('.settings-footer').hidden = tab !== 'general';
  if (tab === 'general') {
    openSettings();
  } else if (tab === 'users') {
    renderUsersTab();
  }
}

export function openSettings() {
  activeTab = 'general';
  refreshProviderModels();
  const body  = document.getElementById('settings-body');
  const msg   = document.getElementById('settings-msg');
  msg.textContent = '';
  msg.className   = 'settings-msg';
  body.innerHTML  = '<p class="settings-loading">Loading…</p>';
  document.querySelectorAll('.settings-tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === 'general'));
  document.getElementById('settings-save').hidden   = false;
  document.getElementById('settings-cancel').hidden = false;
  document.querySelector('.settings-footer').hidden = false;

  const mcpFields = fetch('/api/mcp/catalogue').then(r => r.json())
    .then(catalogue => mcpSettingFields(catalogue, new Set(Object.keys(ENV_META))))
    .catch(() => []);
  // Ask for the running value of every setting shown, not just what is on file.
  const envEntries = mcpFields.then(fields => {
    const keys = [...Object.keys(ENV_META), ...fields.map(f => f.key)];
    return fetch(`/api/env?keys=${encodeURIComponent(keys.join(','))}`).then(r => r.json());
  });

  Promise.all([
    envEntries,
    fetch('/api/providers').then(r => r.json()),
    fetch('/api/project/human-name').then(r => r.json()).catch(() => ({ humanName: 'Human' })),
    fetch('/api/debug/logging').then(r => r.json()).catch(() => ({ logPrompts: false })),
    mcpFields,
  ])
    .then(([entries, providers, { humanName }, { logPrompts }, fields]) => {
      if (activeTab === 'general') renderSettingsBody(entries, providers, humanName, logPrompts, fields);
    })
    .catch(() => {
      if (activeTab === 'general') body.innerHTML = '<p class="settings-loading">Failed to load settings.</p>';
    });
}

export function renderSettingsBody(entries, providers, humanName, logPrompts, mcpFields = []) {
  const body    = document.getElementById('settings-body');
  const grouped = {};
  const isAdmin = currentUser?.role === 'admin';
  const valueOf = new Map(entries.map(e => [e.key, e.value]));
  const mcpKeys = new Set(mcpFields.map(f => f.key));
  const field = (key, extra) => ({ key, value: valueOf.get(key) ?? '', ...extra });
  const add = (group, item) => { (grouped[group] ??= []).push(item); };

  for (const [key, meta] of Object.entries(ENV_META)) {
    add(meta.group, field(key, { label: meta.label, hint: meta.hint, secret: meta.secret }));
  }
  for (const f of mcpFields) {
    add('MCP servers', field(f.key, { hint: f.hint, secret: f.secret, note: f.servers.join(', ') }));
  }
  for (const e of entries) {
    if (!ENV_META[e.key] && !mcpKeys.has(e.key)) add('Other', field(e.key, { secret: e.isSecret }));
  }

  let html = `
    <div class="settings-section">
      <div class="settings-section-title">Profile</div>
      <div class="env-field">
        <label class="env-label" for="setting-human-name">Your name</label>
        <input type="text" id="setting-human-name" class="env-input" data-setting="humanName"
               value="${esc(humanName ?? 'Human')}" placeholder="Human" autocomplete="off" spellcheck="false">
      </div>
      <div class="env-field env-field--toggle">
        <label class="env-label" for="setting-debug-logging">Prompt debug logging</label>
        <input type="checkbox" id="setting-debug-logging" data-setting="debugLogging"${logPrompts ? ' checked' : ''}>
      </div>
      <div class="env-field env-field--toggle">
        <label class="env-label" for="setting-tool-detail">Tool call detail</label>
        <div class="toggle-slider" id="setting-tool-detail" data-setting="toolCallDetail">
          <button class="toggle-slider-opt${toolCallDetail === 'simple'   ? ' active' : ''}" data-val="simple">Simple</button>
          <button class="toggle-slider-opt${toolCallDetail === 'detailed' ? ' active' : ''}" data-val="detailed">Detailed</button>
        </div>
      </div>
    </div>`;

  if (!isAdmin) {
    html += `<p class="settings-note">Only an admin can change these settings, or see the keys.</p>`;
  }
  for (const group of GROUP_ORDER) {
    const items = grouped[group] ?? [];
    if (group !== 'Other' && items.length === 0) continue;
    if (group === 'Other' && items.length === 0 && !isAdmin) continue;
    html += `<div class="settings-section"><div class="settings-section-title">${esc(group)}</div>`;
    if (group === 'MCP servers') {
      html += `<p class="settings-note">What the shared MCP servers need. Saved values are used the next time a server starts — turn it off and on in MCP Servers — and are kept, encrypted, after a restart.</p>`;
    }
    for (const item of items) html += envFieldHtml(item, !isAdmin);
    if (group === 'Other' && isAdmin) html += addSettingHtml();
    html += '</div>';
  }

  if (providers && providers.length) {
    html += `<div class="settings-section"><div class="settings-section-title">Provider Status <button id="refresh-models-btn" class="modal-btn secondary" style="font-size:11px;padding:2px 8px;margin-left:8px">Refresh models</button><button id="update-pricing-btn" class="modal-btn secondary" style="font-size:11px;padding:2px 8px;margin-left:6px" title="Fetch current pricing from provider websites using Claude Haiku">Update pricing</button><button id="view-models-btn" class="modal-btn secondary" style="font-size:11px;padding:2px 8px;margin-left:6px" title="Every model the providers returned, with its price">View models</button></div>`;
    for (const p of providers) {
      const dot        = p.available ? '🟢' : '🔴';
      const modelCount = p.models?.length ? ` · ${p.models.length} model${p.models.length !== 1 ? 's' : ''}` : '';
      let note = p.available ? ` · ${esc(p.defaultModel ?? '')}${modelCount}` : ' · no API key set';
      if (p.baseUrlEnvKey) note = ` · ${esc(p.baseUrl || p.defaultBaseUrl || '')}${p.available ? modelCount : ' · offline'}`;
      html += `<div class="provider-status-row"><span>${dot} ${esc(p.label)}</span><span class="provider-status-note">${note}</span></div>`;
    }
    html += '</div>';
  }

  body.innerHTML = html;

  document.getElementById('refresh-models-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('refresh-models-btn');
    btn.disabled = true; btn.textContent = 'Refreshing…';
    resetProvidersCache();
    await refreshProviderModels(true);
    openSettings();
  });

  document.getElementById('view-models-btn')?.addEventListener('click', () => {
    initModelCatalogue();
    openModelCatalogue();
  });

  document.getElementById('update-pricing-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('update-pricing-btn');
    btn.disabled = true; btn.textContent = 'Fetching…';
    try {
      const r = await fetch('/api/pricing/refresh', { method: 'POST' }).then(res => res.json());
      if (r.error) throw new Error(r.error);
      resetPricingCache();
      const summary = `+${r.added} added, ${r.updated} updated, ${r.unchanged} unchanged`;
      const problems = r.errors ?? [];
      btn.textContent = `${problems.length ? '⚠' : '✓'} ${summary}`;
      const msgEl = document.getElementById('settings-msg');
      if (msgEl) {
        msgEl.textContent = problems.length
          ? `Pricing updated: ${summary}. Problems — ${problems.join('; ')}`
          : `Pricing updated: ${summary}`;
        msgEl.className = `settings-msg settings-msg--${problems.length ? 'error' : 'ok'}`;
      }
    } catch (err) {
      btn.textContent = `✗ ${err.message}`;
    }
    setTimeout(() => {
      if (document.getElementById('update-pricing-btn')) {
        document.getElementById('update-pricing-btn').disabled = false;
        document.getElementById('update-pricing-btn').textContent = 'Update pricing';
      }
    }, 6000);
  });

  body.querySelectorAll('.env-eye').forEach(btn => {
    btn.addEventListener('click', () => {
      const inp = document.getElementById(btn.dataset.for);
      if (!inp) return;
      inp.type = inp.type === 'password' ? 'text' : 'password';
      btn.querySelector('.eye-icon').textContent = inp.type === 'password' ? '👁' : '🙈';
    });
  });
  revealFocusedSetting(body);
}

// ── Users tab ─────────────────────────────────────────────────────────────────

async function renderUsersTab() {
  const body = document.getElementById('settings-body');
  body.innerHTML = '<p class="settings-loading">Loading users…</p>';

  const isAdmin = currentUser?.role === 'admin';
  let users = [];
  if (isAdmin) {
    try {
      const r = await fetch('/api/users');
      if (r.ok) users = await r.json();
    } catch { /* ignore */ }
  } else {
    users = [currentUser];
  }

  let html = `<div class="settings-section">
    <div class="settings-section-title">Users</div>
    ${isAdmin ? `
    <div class="user-add-form">
      <input type="text"     id="new-user-name" class="env-input" placeholder="Username"        autocomplete="off">
      <input type="password" id="new-user-pass" class="env-input" placeholder="Password"        autocomplete="new-password">
      <select id="new-user-role" class="env-input"><option value="user">User</option><option value="admin">Admin</option></select>
      <button id="new-user-btn" class="modal-btn secondary">Add user</button>
    </div>` : ''}
    <div id="users-list" class="users-list">`;

  for (const u of users) {
    const isSelf = u.id === currentUser?.id;
    html += `
    <div class="user-row" data-id="${esc(u.id)}">
      <span class="user-name">${esc(u.username)}</span>
      <span class="user-role-badge user-role-${u.role}">${u.role}</span>
      ${isSelf ? '<span class="user-self-tag">you</span>' : ''}
      <div class="user-actions">
        <button class="modal-btn secondary user-chpw-btn" data-id="${esc(u.id)}" data-name="${esc(u.username)}">Change password</button>
        <button class="modal-btn secondary user-pair-btn" data-id="${esc(u.id)}">Pair mobile</button>
        ${isAdmin && !isSelf ? `<button class="modal-btn secondary user-del-btn" data-id="${esc(u.id)}">Delete</button>` : ''}
      </div>
      ${u.apiKeys?.length ? `
      <div class="user-keys">
        <span class="user-keys-label">API keys</span>
        ${u.apiKeys.map(k => `
        <span class="user-key-row">
          <span>${esc(k.label)}</span>
          <span class="user-key-date">${new Date(k.createdAt).toLocaleDateString()}</span>
          <button class="user-key-revoke" data-uid="${esc(u.id)}" data-kid="${esc(k.id)}" title="Revoke">×</button>
        </span>`).join('')}
      </div>` : ''}
    </div>`;
  }

  html += `</div></div>
  <div id="qr-panel" class="qr-panel" hidden>
    <div class="qr-inner">
      <button id="qr-close-btn" class="qr-close">×</button>
      <p class="qr-title">Scan to pair a mobile device</p>
      <div id="qr-image" class="qr-image"></div>
      <p id="qr-url"  class="qr-url"></p>
      <div id="qr-addresses" class="qr-addresses"></div>
      <p id="qr-timer" class="qr-timer"></p>
    </div>
  </div>`;

  body.innerHTML = html;
  bindUsersTabEvents(isAdmin);
}

function bindUsersTabEvents(isAdmin) {
  const body = document.getElementById('settings-body');

  if (isAdmin) {
    body.querySelector('#new-user-btn')?.addEventListener('click', async () => {
      const name = body.querySelector('#new-user-name').value.trim();
      const pass = body.querySelector('#new-user-pass').value;
      const role = body.querySelector('#new-user-role').value;
      if (!name || !pass) return;
      const r = await fetch('/api/users', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: name, password: pass, role }),
      });
      if (r.ok) renderUsersTab(); else alert((await r.json()).error ?? 'Failed');
    });
  }

  body.querySelectorAll('.user-chpw-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const pw = prompt(`New password for ${btn.dataset.name}:`);
      if (!pw) return;
      const r = await fetch(`/api/users/${btn.dataset.id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pw }),
      });
      if (r.ok) alert('Password updated.'); else alert((await r.json()).error ?? 'Failed');
    });
  });

  body.querySelectorAll('.user-del-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm('Delete this user?')) return;
      const r = await fetch(`/api/users/${btn.dataset.id}`, { method: 'DELETE' });
      if (r.ok) renderUsersTab(); else alert((await r.json()).error ?? 'Failed');
    });
  });

  body.querySelectorAll('.user-key-revoke').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm('Revoke this API key?')) return;
      await fetch(`/api/users/${btn.dataset.uid}/api-keys/${btn.dataset.kid}`, { method: 'DELETE' });
      renderUsersTab();
    });
  });

  body.querySelectorAll('.user-pair-btn').forEach(btn => {
    btn.addEventListener('click', () => openQrPanel(btn.dataset.id));
  });

  body.querySelector('#qr-close-btn')?.addEventListener('click', () => {
    body.querySelector('#qr-panel').hidden = true;
    clearInterval(body._qrInterval);
  });
}

async function openQrPanel(userId) {
  const body  = document.getElementById('settings-body');
  const panel = body.querySelector('#qr-panel');
  const img   = body.querySelector('#qr-image');
  const urlEl = body.querySelector('#qr-url');
  const timer = body.querySelector('#qr-timer');

  img.innerHTML    = '<p class="settings-loading">Generating…</p>';
  urlEl.textContent = '';
  timer.textContent = '';
  panel.hidden     = false;

  const r    = await fetch('/api/auth/pair/generate', { method: 'POST' });
  const data = await r.json();
  if (!r.ok) { img.innerHTML = `<p style="color:red">${esc(data.error ?? 'Failed')}</p>`; return; }

  img.innerHTML     = data.qrSvg;
  urlEl.textContent = data.url;
  panel.hidden      = false;

  // One QR encodes one address, and a machine with wired and wireless has
  // two right answers. Only the phone knows which, so show them all.
  renderPairAddresses(body, data);

  let remaining = data.expiresIn;
  clearInterval(body._qrInterval);
  body._qrInterval = setInterval(() => {
    remaining--;
    const m = String(Math.floor(remaining / 60)).padStart(2, '0');
    const s = String(remaining % 60).padStart(2, '0');
    timer.textContent = remaining > 0 ? `Expires in ${m}:${s}` : 'Expired';
    if (remaining <= 0) { clearInterval(body._qrInterval); img.innerHTML = '<p>QR code expired — click Pair mobile to generate a new one.</p>'; }
  }, 1000);
}

/**
 * Let the operator switch the QR between the addresses this machine has.
 *
 * The token is the same in every one — only the host differs — so switching
 * costs nothing and does not consume the pairing.
 */
function renderPairAddresses(body, data) {
  const list = body.querySelector('#qr-addresses');
  const img  = body.querySelector('#qr-image');
  const url  = body.querySelector('#qr-url');
  if (!list) return;

  const candidates = data.candidates ?? [];
  if (candidates.length < 2) { list.innerHTML = ''; return; }

  list.innerHTML = '<span class="qr-addresses-label">Reachable at</span>'
    + candidates.map((c, i) =>
        `<button class="qr-address${i === 0 ? ' active' : ''}" data-i="${i}" title="${esc(c.url)}">`
        + `${esc(new URL(c.url).host)}<span class="qr-address-label">${esc(c.label)}</span></button>`).join('');

  list.querySelectorAll('.qr-address').forEach((btn) => {
    btn.addEventListener('click', () => {
      const chosen = candidates[Number(btn.dataset.i)];
      img.innerHTML   = chosen.qrSvg;
      url.textContent = chosen.url;
      list.querySelectorAll('.qr-address').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
}

export function saveSettings() {
  const settingsBody = document.getElementById('settings-body');
  const inputs = settingsBody.querySelectorAll('.env-input[data-key]:not([disabled])');
  const updates = {};
  inputs.forEach(inp => { updates[inp.dataset.key] = inp.value; });
  const added = addedSetting(settingsBody.querySelector('#env-new-key')?.value,
    settingsBody.querySelector('#env-new-value')?.value);
  if (added?.error) {
    const m = document.getElementById('settings-msg');
    m.textContent = added.error;
    m.className   = 'settings-msg settings-msg--error';
    return;
  }
  Object.assign(updates, added?.update);

  const profileInputs  = document.getElementById('settings-body').querySelectorAll('[data-setting]');
  const profileUpdates = {};
  profileInputs.forEach(inp => { profileUpdates[inp.dataset.setting] = inp.value; });

  const saveBtn = document.getElementById('settings-save');
  const msg     = document.getElementById('settings-msg');
  saveBtn.disabled = true;
  msg.textContent  = '';

  // Only an admin may change them; for anyone else the fields are read-only.
  const envSave = Object.keys(updates).length === 0 ? Promise.resolve({ ok: true }) : fetch('/api/env', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  }).then(r => r.json());

  const humanName  = (profileUpdates['humanName'] ?? '').trim() || 'Human';
  const profileSave = fetch('/api/project/human-name', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ humanName }),
  }).then(r => r.json());

  const debugEnabled = document.getElementById('setting-debug-logging')?.checked ?? false;
  fetch('/api/debug/logging', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: debugEnabled }),
  }).catch(() => {});

  const toolDetailEl = document.getElementById('setting-tool-detail');
  if (toolDetailEl) {
    const chosen = toolDetailEl.querySelector('.toggle-slider-opt.active')?.dataset.val ?? 'simple';
    setToolCallDetail(chosen);
    localStorage.setItem('toolCallDetail', chosen);
  }

  Promise.all([envSave, profileSave])
    .then(([res]) => {
      if (res.error) {
        msg.textContent = res.error;
        msg.className   = 'settings-msg settings-msg--error';
        notify(`Settings not saved: ${res.error}`, 'error');
      } else {
        // An added setting is drawn as a field of its own from now on.
        if (added) openSettings();
        msg.textContent = 'Saved.';
        msg.className   = 'settings-msg settings-msg--ok';
        notify('Settings saved.');
      }
    })
    .catch(() => {
      msg.textContent = 'Save failed.';
      msg.className   = 'settings-msg settings-msg--error';
      notify('Settings not saved.', 'error');
    })
    .finally(() => { saveBtn.disabled = false; });
}
