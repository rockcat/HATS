import { describe, it, expect } from 'vitest';
import { pickableTickets, ticketOptions } from './schedule-ticket.js';

const tickets = [
  { id: 'TKT-10', title: 'Weekly report', longRunning: true },
  { id: 'TKT-2', title: 'Inbox', longRunning: true },
  { id: 'TKT-3', title: 'One-off fix' },
];

describe('which tickets a schedule can work on', () => {
  it('is only the long-running ones, in board order', () => {
    expect(pickableTickets(tickets).map((t: { id: string }) => t.id)).toEqual(['TKT-2', 'TKT-10']);
  });

  it('still shows a chosen ticket that stopped being long-running, but not as a choice', () => {
    const options = ticketOptions(tickets, 'TKT-3');
    expect(options[0]).toEqual({ value: 'TKT-3', text: 'TKT-3 — not long-running any more', disabled: true });
    expect(options.filter((o: { disabled: boolean }) => !o.disabled)).toHaveLength(2);
  });

  it('says so when the chosen ticket has gone from the board', () => {
    expect(ticketOptions(tickets, 'TKT-99')[0].text).toBe('TKT-99 — not on this board');
  });
});
