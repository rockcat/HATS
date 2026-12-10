import { describe, it, expect } from 'vitest';
import { AgendaStore, type AgendaEntry } from '../api/agenda-store.js';
import { AgendaRunner } from './agenda-runner.js';
import type { Ticket } from '../mcp/kanban/types.js';
import { ticketScheduleProblem } from '../mcp/kanban/briefing.js';

const ticket = (fields: Partial<Ticket> = {}): Ticket => ({
  id: 'TKT-7', title: 'Weekly competitor sweep', description: 'Check the five rivals.',
  column: 'in_progress', priority: 'medium', tags: [], comments: [], blockers: [],
  createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', longRunning: true,
  ...fields,
} as Ticket);

async function setup(board: Record<string, Ticket>) {
  const store = new AgendaStore(null);
  const entry = await store.add({
    agentName: 'Rhoda', label: 'Sweep', description: 'Work on ticket TKT-7',
    intervalSeconds: 3600, type: 'ticket', ticketId: 'TKT-7',
  });
  const sent: string[] = [];
  const problems: { entry: AgendaEntry; problem: string }[] = [];
  const runner = new AgendaRunner(store, async (_name, msg) => { sent.push(msg.content); });
  runner.setTickets(async (id) => board[id], (e, problem) => problems.push({ entry: e, problem }));
  return { store, entry, sent, problems, runner };
}

describe('a scheduled ticket', () => {
  it('tells the agent to work on the ticket, with what the ticket says', async () => {
    const { sent, problems, runner } = await setup({ 'TKT-7': ticket() });
    await runner.tick(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Process this ticket now');
    expect(sent[0]).toContain('Work on ticket TKT-7: Weekly competitor sweep');
    expect(sent[0]).toContain('Check the five rivals.');
    expect(sent[0]).toContain('long-running ticket');
    expect(problems).toEqual([]);
  });

  it('does not run, and tells the human once, when the ticket stops being long-running', async () => {
    const board = { 'TKT-7': ticket() };
    const { store, entry, sent, problems, runner } = await setup(board);
    board['TKT-7'] = ticket({ longRunning: false });

    await runner.tick();          // not due yet: still checked
    await runner.tick(true);      // due: refuses to run
    await runner.tick();

    expect(sent).toEqual([]);
    expect(problems).toHaveLength(1);
    expect(problems[0].problem).toBe('ticket TKT-7 is not marked as a long-running task');
    expect(store.get(entry.id)!.lastError).toBe(problems[0].problem);
  });

  it('tells the human again if the problem comes back after being fixed', async () => {
    const board = { 'TKT-7': ticket({ longRunning: false }) };
    const { problems, runner } = await setup(board);
    await runner.tick();
    board['TKT-7'] = ticket();
    await runner.tick();
    board['TKT-7'] = ticket({ longRunning: false });
    await runner.tick();
    expect(problems).toHaveLength(2);
  });

  it('says so when the ticket has gone from the board', async () => {
    const { problems, runner } = await setup({});
    await runner.tick();
    expect(problems[0].problem).toBe("ticket TKT-7 is not on this project's board");
  });
});

describe('which tickets can be scheduled', () => {
  it('is long-running ones only', () => {
    expect(ticketScheduleProblem('TKT-7', ticket())).toBeNull();
    expect(ticketScheduleProblem('TKT-7', ticket({ longRunning: false }))).toMatch(/not marked as a long-running/);
    expect(ticketScheduleProblem(undefined, undefined)).toBe('no ticket was chosen');
  });
});
