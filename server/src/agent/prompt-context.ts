/**
 * What a running agent's system prompt is built from.
 *
 * The agent builds its prompt from this, and so does the editor's preview, so
 * the preview shows what the agent is actually given.
 */

import { promptContext, type PromptIdentity } from '../../../packages/core/src/prompt/context.js';
import type { HatType } from '../../../packages/core/src/hats/types.js';
import type { PromptContext } from '../../../packages/core/src/prompt/types.js';
import type { AgentConfig } from './types.js';

/** Unsaved edits the preview shows before they are applied. A field left undefined is as saved. */
export interface PromptOverrides extends Partial<PromptIdentity> {
  hatTypes?: HatType[];
  instructions?: string;
}

export function promptContextFor(config: AgentConfig, hasTicketing: boolean, overrides: PromptOverrides = {}): PromptContext {
  const { hatTypes, instructions, ...edits } = overrides;
  const edited = Object.fromEntries(Object.entries(edits).filter(([, v]) => v !== undefined));
  return promptContext(hatTypes?.length ? hatTypes : config.hatType, { ...config.identity, ...edited }, {
    teamContext: config.teamContext,
    projectDir: config.projectDir,
    projectGoal: config.projectGoal,
    instructions: instructions ?? config.instructions,
    hasTicketing,
  });
}
