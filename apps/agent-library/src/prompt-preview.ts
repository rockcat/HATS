/**
 * Rendering the system prompt a template would produce.
 *
 * Reuses the Team Runner's prompt generator so the library shows exactly what
 * the runner will build — one generator, no second implementation to drift.
 *
 * Works from partial input as well as a stored template, because the editor
 * re-renders the prompt live while the user is still typing.
 */

import { promptContext } from '@hats/core/prompt/context';
import { generateSystemPrompt } from '@hats/core/prompt/generator';
import type { HatType } from '@hats/core/hats/types';
import type { AgentTemplate, AgentTemplateInput, HatTypeName } from '@hats/contracts/types';

type PromptSource = AgentTemplate | AgentTemplateInput;

export function renderTemplatePrompt(template: PromptSource): string {
  const hats = (template.hats?.length ? template.hats : ['none']) as HatTypeName[];
  const prompt = generateSystemPrompt(promptContext(hats as unknown as HatType[], {
    ...template.identity,
    name: template.name?.trim() || 'Agent',
  }));
  return prompt.text;
}
