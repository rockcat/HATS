import { GOOGLE_PERSONAL_MCPS } from './google-oauth-router.js';
import { log } from '../../../packages/core/src/logger.js';
import type { TeamOrchestrator } from '../orchestrator/orchestrator.js';

/** How often Google access tokens are looked at. They last an hour. */
export const GOOGLE_REFRESH_MS = 45 * 60 * 1000;

/**
 * How long a token must still have to be kept at a refresh: until after the
 * next one. With less asked for, a token with 15 minutes left was kept, and
 * everything using it failed for the half hour until the next look.
 */
export const GOOGLE_FRESH_FOR_MS = GOOGLE_REFRESH_MS + 5 * 60 * 1000;

type Orchestrator = Pick<TeamOrchestrator,
  'getAgent' | 'enablePersonalMcp' | 'getPersonalMcpCredentials' | 'getDisabledPersonalMcpServers'>;

/**
 * Give an agent's own Google servers a refreshed token, restarting each.
 *
 * Servers the human switched off stay off, and one already running on this
 * token is left alone. Returns whether anything was changed.
 */
export async function refreshAgentGoogleServers(
  orchestrator: Orchestrator, agentName: string, accessToken: string,
): Promise<boolean> {
  if (!orchestrator.getAgent(agentName)) return false;
  const disabled = orchestrator.getDisabledPersonalMcpServers(agentName);
  const held = orchestrator.getPersonalMcpCredentials(agentName);
  let changed = false;
  for (const { id, tokenVar } of GOOGLE_PERSONAL_MCPS) {
    if (disabled.has(id) || held[id]?.[tokenVar] === accessToken) continue;
    changed = true;
    try {
      await orchestrator.enablePersonalMcp(agentName, id, { [tokenVar]: accessToken });
    } catch (err) {
      log.warn(`[GoogleAuth:${agentName}] "${id}" did not start with the refreshed token:`, (err as Error).message.slice(0, 300));
    }
  }
  return changed;
}
