// Pure helpers for modules/project-transfer.js, kept apart so they can be
// tested without a browser.

/** The file name a download was given, or `fallback`. Pure. */
export function downloadName(contentDisposition, fallback) {
  const match = /filename="?([^";]+)"?/i.exec(contentDisposition ?? '');
  return match?.[1] || fallback;
}

/** True when an import was refused only because the project is here already. Pure. */
export function needsNewId(status, error) {
  return status === 409 && /already exists/i.test(error ?? '');
}

const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What an import brought, in a sentence or two. Pure. */
export function importSummary(report) {
  const agents = (report.templates?.created?.length ?? 0) + (report.templates?.kept?.length ?? 0);
  const actions = (report.scheduledActions?.added ?? 0) + (report.scheduledActions?.kept ?? 0);
  const parts = [`Imported "${report.projectId}" with ${plural(agents, 'agent')} and ${plural(actions, 'scheduled action')}.`];
  if (report.missingVoices?.length) parts.push(`Voices to install: ${report.missingVoices.join(', ')}.`);
  if (report.warnings?.length) parts.push(`${plural(report.warnings.length, 'warning')}: ${report.warnings.join(' ')}`);
  return parts.join(' ');
}
