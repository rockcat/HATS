// Handing a ticket from one agent to another.

import { describe, it, expect, vi } from 'vitest';
import { KanbanManager, boardUpdate } from './kanban-manager.js';
import type { Board, Ticket } from '../mcp/kanban/types.js';
import type { KanbanStore } from '../mcp/kanban/store.js';
import type { TeamOrchestrator } from '../orchestrator/orchestrator.js';

const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({
  id, title: 'Write the post', description: '', priority: 'medium', column: 'ready',
  creator: 'human', assignee: 'Sam', tags: [], comments: [],
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  ...over,
});

function managerFor(t: Ticket) {
  const board: Board = { tickets: { [t.id]: t }, nextSeq: 2, epics: {} };
  const humanMessage = vi.fn(() => Promise.resolve());
  const orchestrator = {
    listAgents: () => [{ name: 'Ava' }, { name: 'Sam' }],
    listTasks: () => [],
    humanMessage,
    humanAssignTask: vi.fn(async () => {}),
  } as unknown as TeamOrchestrator;
  const store = {
    getBoard: async () => board,
    getTicket: async (id: string) => board.tickets[id],
  } as unknown as KanbanStore;
  const agentTicketMap = new Map<string, string>();
  const broadcasts: object[] = [];
  const manager = new KanbanManager('kanban-board.json', {
    getOrchestrator: () => orchestrator,
    agentTicketMap,
    agentActivity: new Map(),
    resolveAgentName: (n) => n,
    agentIdForName: (n) => `id-${n}`,
    sseBroadcast: (d) => { broadcasts.push(d); },
    getKanbanStore: () => store,
    json: () => {},
    readBody: async () => '',
  });
  return { manager, humanMessage, orchestrator, agentTicketMap, broadcasts };
}

describe('handing a ticket over', () => {
  it('stops the old assignee finishing their task from closing it', async () => {
    const t = ticket('TKT-001', { column: 'in_progress' });
    const { manager, agentTicketMap } = managerFor(t);
    agentTicketMap.set('id-Ava', 'TKT-001');
    manager.handOver(t, 'Ava', 'Ava');
    expect(agentTicketMap.has('id-Ava')).toBe(false);
  });

  it('leaves the old assignee\'s link to a different ticket alone', () => {
    const t = ticket('TKT-001');
    const { manager, agentTicketMap } = managerFor(t);
    agentTicketMap.set('id-Ava', 'TKT-009');
    manager.handOver(t, 'Ava', 'Ava');
    expect(agentTicketMap.get('id-Ava')).toBe('TKT-009');
  });

  it('starts the new assignee on a ticket in progress', async () => {
    const t = ticket('TKT-001', { column: 'in_progress' });
    const { manager, orchestrator } = managerFor(t);
    manager.handOver(t, 'Ava', 'Ava');
    await vi.waitFor(() => expect(orchestrator.humanAssignTask).toHaveBeenCalled());
    expect((orchestrator.humanAssignTask as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toBe('Sam');
  });

  it('tells the new assignee about a ticket not yet in progress, and the old one it has gone', () => {
    const t = ticket('TKT-001');
    const { manager, humanMessage } = managerFor(t);
    manager.handOver(t, 'Ava', 'Bob');
    const told = humanMessage.mock.calls.map((c) => (c as unknown as [string, string]));
    expect(told).toEqual([
      ['Ava', expect.stringContaining('Bob has reassigned TKT-001')],
      ['Sam', expect.stringContaining('Bob has assigned TKT-001: "Write the post" to you')],
    ]);
  });

  it('does not tell an agent what it just did itself', () => {
    const t = ticket('TKT-001');
    const { manager, humanMessage } = managerFor(t);
    manager.handOver(t, 'Ava', 'Ava');
    expect(humanMessage.mock.calls.map((c) => (c as unknown as [string])[0])).toEqual(['Sam']);
  });

  it('shows the dashboard the change when an agent reassigns', async () => {
    const t = ticket('TKT-001');
    const { manager, broadcasts } = managerFor(t);
    await manager.agentChanged({ tool: 'assign_ticket', ticketId: 'TKT-001', assignee: 'Sam', previousAssignee: 'Ava', by: 'Ava' });
    expect(broadcasts).toHaveLength(1);
    expect(broadcasts[0]).toMatchObject({ type: 'kanban_update', tickets: [t], epics: [] });
  });
});

describe('the board message', () => {
  it('carries each epic with its progress', () => {
    const board: Board = {
      tickets: { 'TKT-001': ticket('TKT-001', { epicId: 'EPIC-001', column: 'closed' }) },
      nextSeq: 2,
      epics: { 'EPIC-001': { id: 'EPIC-001', title: 'Launch', description: '', createdAt: '', updatedAt: '' } },
    };
    expect(boardUpdate(board).epics[0]).toMatchObject({ id: 'EPIC-001', progress: { done: 1, percent: 100 } });
  });
});
