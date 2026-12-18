// ── What the launcher shows for each project ─────────────────────────────────
// Pure: no DOM, no fetch, no imports, so it can be tested.

export const STATUS_TEXT = {
  running: 'Running', starting: 'Starting…', stopped: 'Stopped', unreachable: 'Not answering',
};

/** The status line for a project's row. */
export function statusText(runner) {
  if (!runner) return 'Not started';
  const text = STATUS_TEXT[runner.status] ?? runner.status;
  return runner.status === 'running' ? `${text} on port ${runner.port}` : text;
}

/**
 * The buttons a project's row offers, in order. Only an admin starts, stops
 * or exports. A runner that is not answering, or stopped somewhere this
 * installation cannot reach, is left alone: starting another would put two
 * runners on one project. A running project exports from its own dashboard,
 * which saves first.
 */
export function rowActions(runner, { admin, canLaunch }) {
  const actions = [];
  if (runner?.status === 'running') actions.push('open');
  if (admin && canLaunch) {
    if (!runner || (runner.status === 'stopped' && (runner.managed || runner.container))) actions.push('start');
    if (runner?.status === 'running' && runner.container) actions.push('stop');
  }
  if (admin && (!runner || runner.status === 'stopped')) actions.push('export');
  return actions;
}
