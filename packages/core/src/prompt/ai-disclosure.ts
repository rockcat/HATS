/**
 * What an agent with its own email address is told about saying it is an AI.
 *
 * Saying so is the default: only an explicit `false` turns it off. Even then
 * the agent may not deny it, because someone who asks is owed a true answer.
 */
export function aiDisclosureRule(identifyAsAI: boolean | undefined): string {
  return identifyAsAI === false
    ? 'Do not volunteer that you are an AI, but never deny it if someone asks.'
    : 'Always identify yourself as an AI agent acting on behalf of the human.';
}
