import type { PromptIdentity } from '../../../packages/core/src/prompt/context.js';

const TEXT_FIELDS = ['name', 'visualDescription', 'backstory', 'specialisation', 'email'] as const;

/**
 * The identity fields a prompt preview was asked to show, from its query
 * string. One not sent is left out, so the saved value stands; one sent empty
 * has been cleared in the form.
 */
export function promptEdits(params: URLSearchParams): Partial<PromptIdentity> {
  const edits: Partial<PromptIdentity> = {};
  for (const field of TEXT_FIELDS) {
    const value = params.get(field);
    if (value !== null) edits[field] = value.trim();
  }
  const identify = params.get('identifyAsAI');
  if (identify !== null) edits.identifyAsAI = identify !== 'false';
  return edits;
}
