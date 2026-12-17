// ── Export and import a project ──────────────────────────────────────────────
//
// Buttons at the foot of the project switcher, for admins. Export downloads
// the project this runner holds as one zip; import uploads one. The runner
// does the work: GET /api/projects/{id}/export and POST /api/projects/import.

import { currentUser } from './auth.js';
import { notify } from './notice.js';
import { downloadName, importSummary, needsNewId } from './project-transfer-text.js';

async function errorOf(res) {
  const body = await res.json().catch(() => ({}));
  return body.error ?? `${res.status} ${res.statusText}`;
}

async function exportProject(projectId, withCredentials) {
  const url = `/api/projects/${encodeURIComponent(projectId)}/export${withCredentials ? '?credentials=true' : ''}`;
  const res = await fetch(url);
  if (!res.ok) { notify(`Export failed: ${await errorOf(res)}`, 'error'); return; }
  const blob = await res.blob();
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = downloadName(res.headers.get('Content-Disposition'), `${projectId}.hats.zip`);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  notify(withCredentials
    ? `Exported "${projectId}" with its agents' passwords. Keep the file safe, and delete it once imported.`
    : `Exported "${projectId}". Agents' passwords were left out.`);
}

async function importProject(file, as, onImported) {
  const res = await fetch(`/api/projects/import${as ? `?as=${encodeURIComponent(as)}` : ''}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
  });
  if (res.ok) {
    notify(importSummary(await res.json()));
    onImported();
    return;
  }
  const error = await errorOf(res);
  if (!needsNewId(res.status, error)) { notify(`Import failed: ${error}`, 'error'); return; }
  const other = prompt(`${error}\n\nImport it under this name instead:`, '');
  if (other?.trim()) await importProject(file, other.trim(), onImported);
}

/**
 * Wire the buttons. `projectId` is what this runner holds; `canImport` is
 * false on a runner kept to its own project, which could not place another.
 */
export function initProjectTransfer({ projectId, canImport, onImported }) {
  const box = document.getElementById('project-transfer');
  if (!box || currentUser?.role !== 'admin') return;
  box.hidden = false;

  const importBtn = document.getElementById('project-import-btn');
  const file = document.getElementById('project-import-file');
  importBtn.hidden = !canImport;

  document.getElementById('project-export-btn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try { await exportProject(projectId, document.getElementById('project-export-creds').checked); }
    finally { btn.disabled = false; }
  });

  importBtn.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const chosen = file.files?.[0];
    file.value = '';
    if (!chosen) return;
    importBtn.disabled = true;
    notify(`Importing ${chosen.name}…`);
    try { await importProject(chosen, null, onImported); }
    finally { importBtn.disabled = false; }
  });
}
