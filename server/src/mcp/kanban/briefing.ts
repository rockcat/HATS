import type { Comment, Ticket } from './types.js';

type BriefedTicket = Pick<Ticket, 'id' | 'title' | 'description'> & { comments?: Comment[]; longRunning?: boolean };

/** What an agent is told about a ticket it is to work on: its text, how to treat it, and what has happened so far. */
export function ticketBriefing(ticket: BriefedTicket): string {
  const comments = ticket.comments ?? [];
  const log = comments.length > 0
    ? `\n\n## Activity log\n${comments.map(c => `- [${c.ts.slice(0, 16).replace('T', ' ')}] ${c.author}: ${c.text}`).join('\n')}`
    : '';
  const longRunningNote = ticket.longRunning
    ? '\n\nThis is a long-running ticket: leave it in "in_progress" when you finish a piece of it. '
      + 'Record progress with add_comment, and only move it if you are explicitly told to.'
    : '';
  return `Work on ticket ${ticket.id}: ${ticket.title}${ticket.description ? `\n\n${ticket.description}` : ''}${longRunningNote}${log}`;
}

/**
 * Why a ticket cannot be worked on by a schedule, or null if it can.
 *
 * Only long-running tickets can be: a schedule comes back to the same work
 * again and again, which is what marks a ticket as long-running.
 */
export function ticketScheduleProblem(ticketId: string | undefined, ticket: Pick<Ticket, 'longRunning'> | undefined): string | null {
  if (!ticketId) return 'no ticket was chosen';
  if (!ticket) return `ticket ${ticketId} is not on this project's board`;
  if (!ticket.longRunning) return `ticket ${ticketId} is not marked as a long-running task`;
  return null;
}
