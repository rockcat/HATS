// crm-link.js — the CRM in the section menu, while the project has it on.
//
// The CRM has pages of its own, which the runner serves at /crm/. The menu
// item opens them in a new tab; it is hidden while the CRM is off, and checked
// again whenever the tools change, which turning a server on or off does.

/** Whether the catalogue shows the CRM turned on for this project. */
export function crmIsOn(catalogue) {
  return Array.isArray(catalogue) && catalogue.some(e => e.id === 'crm' && e.enabled);
}

export async function refreshCrmLink() {
  const link = document.getElementById('crm-link');
  if (!link) return;
  try {
    const res = await fetch('/api/mcp/catalogue');
    link.hidden = !crmIsOn(res.ok ? await res.json() : []);
  } catch {
    link.hidden = true;
  }
}
