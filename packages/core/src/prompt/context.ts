/**
 * What a system prompt is generated from.
 *
 * The one place an agent's hats and identity become a prompt context. The
 * running agent, its preview, the preview of an agent not yet added and the
 * library's preview all come through here, so a field added to the prompt
 * cannot reach one and be missed by another.
 */

import { mergeHatDefinitions } from '../hats/definitions.js';
import type { HatType } from '../hats/types.js';
import type { PromptContext } from './types.js';

/** Who the agent is, as far as its prompt is concerned. */
export type PromptIdentity =
  Pick<PromptContext, 'name' | 'backstory' | 'specialisation' | 'email' | 'identifyAsAI'>
  & { visualDescription?: string };

/** Where the agent is working, and what it was told. Absent in a preview with no project. */
export type PromptSetting =
  Pick<PromptContext, 'teamContext' | 'projectDir' | 'projectGoal' | 'instructions' | 'hasTicketing'>;

export function promptContext(hats: HatType[], identity: PromptIdentity, setting: PromptSetting = {}): PromptContext {
  const hat = mergeHatDefinitions(hats);
  return {
    name: identity.name,
    visualDescription: identity.visualDescription ?? '',
    backstory: identity.backstory,
    specialisation: identity.specialisation,
    email: identity.email,
    identifyAsAI: identity.identifyAsAI,
    hatLabel: hat.label,
    coreTrait: hat.coreTrait,
    thinkingStyle: hat.thinkingStyle,
    communicationTone: hat.communicationTone,
    directives: hat.directives,
    avoidances: hat.avoidances,
    teamRole: hat.teamRole,
    ...setting,
  };
}
