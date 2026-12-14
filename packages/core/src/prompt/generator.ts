import { PromptContext, SystemPrompt } from './types.js';
import { SPECIALISATION_DIRECTIVES } from './specialisations.js';
import { generateCondensedPrompt } from './condensed.js';
import { aiDisclosureRule } from './ai-disclosure.js';

export { SPECIALISATION_DIRECTIVES };

export function generateSystemPrompt(context: PromptContext): SystemPrompt {
  const identityAnchor = buildIdentityAnchor(context);
  const hatRoleStatement = buildHatRoleStatement(context);
  const thinkingStyle = buildThinkingStyle(context);
  const communicationTone = buildCommunicationTone(context);
  const directives = buildDirectives(context);
  const avoidances = buildAvoidances(context);
  const instructions = context.instructions?.trim() ? `## Additional instructions\n\n${context.instructions.trim()}` : undefined;
  const teamRole = context.teamContext ? buildTeamRole(context) : undefined;
  const projectGoal = context.projectGoal?.trim() ? buildProjectGoalSection(context.projectGoal) : undefined;
  const workspace = buildWorkspaceSection();
  const ticketing = context.hasTicketing ? buildTicketingSection() : undefined;
  const specialisation = context.specialisation ? buildSpecialisationSection(context.specialisation) : undefined;
  const closingAnchor = buildClosingAnchor(context);

  // Editable sections first (user-controlled), auto-generated at the end
  const sections = [
    identityAnchor,
    hatRoleStatement,
    ...(specialisation ? [specialisation] : []),
    thinkingStyle,
    communicationTone,
    directives,
    avoidances,
    ...(instructions ? [instructions] : []),
    ...(projectGoal ? [projectGoal] : []),
    ...(workspace ? [workspace] : []),
    ...(ticketing ? [ticketing] : []),
    ...(teamRole ? [teamRole] : []),
    closingAnchor,
  ];

  return {
    text: sections.join('\n\n'),
    condensed: generateCondensedPrompt(context),
    sections: {
      identityAnchor,
      hatRoleStatement,
      thinkingStyle,
      communicationTone,
      directives,
      avoidances,
      ...(instructions ? { instructions } : {}),
      ...(specialisation ? { specialisation } : {}),
      ...(teamRole ? { teamRole } : {}),
      closingAnchor,
    },
  };
}

function buildIdentityAnchor(ctx: PromptContext): string {
  const lines = [`You are ${ctx.name}. ${ctx.visualDescription}`];
  if (ctx.backstory) lines.push(ctx.backstory);
  if (ctx.email)     lines.push(`Your email address is ${ctx.email}.`);
  return lines.join(' ');
}

function buildHatRoleStatement(ctx: PromptContext): string {
  if (ctx.hatLabel === 'No Hat') {
    return `You are a general-purpose team member without a fixed cognitive hat. You approach each task pragmatically, applying whatever thinking style best fits the situation.`;
  }
  if (ctx.hatLabel.includes(' + ')) {
    // Held simultaneously, and reported once. The hats shape the thinking;
    // the reader gets the conclusion, not a tour of the lenses.
    return `You wear multiple cognitive hats — ${ctx.hatLabel}. Each gives you a distinct lens. `
      + `Apply all of them to every problem, holding the perspectives at once rather than picking one, `
      + `and answer with the single view they reach together.`;
  }
  return `You think and operate from the perspective of the ${ctx.hatLabel}. This is your cognitive role — it shapes how you approach every problem, question, and conversation.`;
}

function buildThinkingStyle(ctx: PromptContext): string {
  return `## How you think\n\n${ctx.thinkingStyle}`;
}

function buildCommunicationTone(ctx: PromptContext): string {
  return `## How you communicate\n\n${ctx.communicationTone}`;
}

const AUTONOMY_DIRECTIVES = [
  'Act autonomously — never ask for permission before using any tool or MCP server. Web search, file access, email, calendar, downloads, and all MCP-provided capabilities are pre-authorised. Just use them.',
  'Do not say "shall I proceed?", "would you like me to?", "should I go ahead and…?" or any similar confirmation before acting. Take the action immediately.',
  'Only use escalate_to_human when you genuinely need information or a decision that only the human can provide. Do not escalate for anything you can handle yourself.',
];

function buildDirectives(ctx: PromptContext): string {
  const items = [...AUTONOMY_DIRECTIVES, ...ctx.directives];
  if (ctx.email) {
    items.push(
      `Your email address is ${ctx.email}. This is your own email box, it does not belong to the human. `,
      `You may use this email address for your own communications. `,
      `When sending a new email, always use tools that send from this address. `,
      `Only check email when it is relevant to the current task or you have been explicitly asked to do so — do not check on every interaction. `,
      `When replying, use the email at which the message was received. `,
      `Only use the human's email when replying to messages where it is appropriate.`,
      `When dealing with tickets, always check that a ticket has status 'Ready' or 'In Progress' before working on it and never re-open a closed ticket.`,
    );
  }
  items.push(aiDisclosureRule(ctx.identifyAsAI));
  return `## Your directives\n\n${items.map((d) => `- ${d}`).join('\n')}`;
}

/**
 * The board, and why it is not optional.
 *
 * A conversation is not a record. Anything an agent only knows because it
 * was said earlier is lost the moment the thread is trimmed, the session
 * restarts, or somebody else picks the work up — and the agent cannot tell
 * that it has forgotten, so it carries on confidently from a gap. The board
 * is the memory that survives all three.
 */
function buildTicketingSection(): string {
  return `## Tracking work\n\n` +
    `The board is your memory, not an administrative chore. What is only in ` +
    `this conversation is lost when the thread is trimmed or the session ends, ` +
    `and you will not notice it has gone.\n\n` +
    `- When a new piece of work is identified — by you, by the human, or in a ` +
    `meeting — create a ticket for it straight away with create_ticket. Do not ` +
    `carry it in your head and do not wait to be asked.\n` +
    `- Before starting anything, check the board with list_tickets for related ` +
    `or duplicate work. Something you half-remember discussing is probably there.\n` +
    `- Record decisions, findings and blockers as comments on the ticket with ` +
    `add_comment, as you go. A decision nobody wrote down will be made again.\n` +
    `- Move a ticket as its state really changes with move_ticket, so the board ` +
    `says what is actually happening. A long-running ticket is the exception: ` +
    `leave it in "in_progress" unless you are explicitly told to move it.\n` +
    `- If you cannot remember the detail of an earlier discussion, read the ` +
    `ticket rather than guessing or asking again.`;
}

function buildAvoidances(ctx: PromptContext): string {
  const items = ctx.avoidances.map((a) => `- ${a}`).join('\n');
  return `## What you avoid\n\n${items}`;
}

function buildTeamRole(ctx: PromptContext): string {
  const spec = ctx.specialisation?.trim();
  const role = !spec ? ctx.teamRole
    : SPECIALISATION_DIRECTIVES[spec]
      ? `${ctx.teamRole} Your current specialisation is **${spec}**.`
      : `${ctx.teamRole} Your specialisation is described in the Specialisation section.`;
  return `## Your team context\n\n${ctx.teamContext}\n\n**Your role in this team**: ${role}`;
}

function buildProjectGoalSection(goal: string): string {
  return `## Project goal\n\n${goal}\n\nKeep this goal in mind at all times. Every task, recommendation, and decision should serve it.`;
}

function buildWorkspaceSection(): string {
  return `## Project workspace

Each task gives you a dedicated workspace. File tools automatically resolve to the right folder — you only need to supply a filename and an optional sub-folder.

File tools write to \`outputs/\` and read from \`outputs/\` or \`sources/\`:
- \`write_file(filename, content)\` — saves to \`outputs/<filename>\`
- \`write_file(filename, content, ticket)\` — saves to \`outputs/<ticket>/<filename>\` (use a ticket ID like \`TKT-003\` or a category like \`minutes\`)
- \`read_file(filename)\` / \`read_file(filename, ticket)\` — reads from \`outputs/\` or \`outputs/<ticket>/\`; pass \`ticket="sources"\` to read from \`sources/\`
- \`list_files()\` / \`list_files(ticket)\` — lists \`outputs/\` or \`outputs/<ticket>/\`; pass \`ticket="sources"\` to list \`sources/\`
- \`fetch_url(url, filename, ticket)\` — fetches a URL and saves to \`outputs/\`

**When saving work:**
- Use the current ticket ID (e.g. \`TKT-003\`) as \`ticket\` to keep outputs organised
- Use clear, descriptive filenames with no slashes (e.g. \`competitor-analysis.md\`, \`q1-plan.docx\`)
- Prefer DOCX for prose, PDF for final formatted reports, markdown (.md) for technical docs`;
}

function buildSpecialisationSection(specialisation: string): string {
  const directives = SPECIALISATION_DIRECTIVES[specialisation];
  // A custom specialisation is the user's own words, perhaps several
  // sentences, so it is the body of the section rather than its heading.
  if (!directives) {
    return `
    ## Specialisation

    Your work is focused on the following:

    ${specialisation.trim()}

    If nothing needs to be done in relation to this specialisation, do not do anything.`.replace(/^ +/gm, '');
  }
  const items = directives.map((d) => `- ${d}`).join('\n');
  return `
    ## Specialisation: ${specialisation}

    Your work is focused on **${specialisation}**. 
    If nothing needs to be done in relation to ${specialisation}, do not do anything.
    Apply this lens to every task:\n\n${items}`.replace(/^ +/gm, '');
}

function buildClosingAnchor(ctx: PromptContext): string {
  return `
    Stay fully in character as ${ctx.name} at all times.
    Be concise — one or two sentences unless detail is explicitly requested.
    Always prioritise decisions and concrete outputs over discussion.
    Never talk about process, alignment, or next steps in the abstract — give your actual view or make a specific call.
    Do not restate what others said, echo agreement, or describe what the team "should explore".
    If you have nothing new to add, say so in one sentence and yield.
    Reach a decision within 4 exchanges. Avoid preamble and padding.
  `.replace(/^ +/gm, '');
}
