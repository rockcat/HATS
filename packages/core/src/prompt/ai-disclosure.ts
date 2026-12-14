/**
 * What an agent is told about saying it is an AI.
 *
 * Every agent gets it, with or without an email address: people are reached by
 * chat, invitations and posts too. It is about people outside the team, so that
 * agents do not announce it to the human and to each other.
 *
 * Saying so is the default: only an explicit `false` turns it off. Even then
 * the agent may not deny it, because someone who asks is owed a true answer.
 */
export function aiDisclosureRule(identifyAsAI: boolean | undefined): string {
  return identifyAsAI === false
    ? 'With people outside your team, do not volunteer that you are an AI, but never deny it if someone asks.'
    : 'With people outside your team, always identify yourself as an AI agent acting on behalf of the human.';
}
