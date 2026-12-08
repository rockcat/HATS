// ── A catalogue entry's environment, as the MCP editor shows it ────────────────
//
// One line per variable: NAME, or NAME=value for a fixed value the server is
// always started with (PRECIS_STAGE=prod). A bare NAME keeps the value the
// entry already had, so editing an entry never blanks one.
//
// Secrets never take a value here: the catalogue file is not encrypted. They
// are set in Settings, which keeps them encrypted, and a value set there wins
// over the entry's anyway.

import { isSecretName } from './settings-env.js';

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The editor's text for an entry: its variables, with their fixed values. */
export function formatEnvLines(names, env = {}) {
  return names.map(n => (env[n] ? `${n}=${env[n]}` : n)).join('\n');
}

/**
 * The editor's text as variable names and the env to start the server with.
 * `previous` is the entry's env before editing. Lines that are not a variable
 * are reported, not dropped silently; so are values given for secrets.
 */
export function parseEnvLines(text, previous = {}) {
  const names = [];
  const env = {};
  const problems = [];
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const eq = line.indexOf('=');
    const name = (eq < 0 ? line : line.slice(0, eq)).trim();
    if (!NAME.test(name)) { problems.push(`"${line}" is not NAME or NAME=value`); continue; }
    if (names.includes(name)) continue;
    names.push(name);
    const given = eq < 0 ? undefined : line.slice(eq + 1).trim();
    if (given && isSecretName(name)) {
      problems.push(`${name} is a secret: set it in Settings, where it is kept encrypted`);
      env[name] = '';
      continue;
    }
    env[name] = given ?? (isSecretName(name) ? '' : (previous[name] ?? ''));
  }
  return { names, env, problems };
}
