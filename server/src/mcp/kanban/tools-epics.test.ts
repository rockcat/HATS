// Reassigning tickets and grouping them into epics, through the agent tools.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import * as path from 'path';
import { KanbanStore } from './store.js';
import { closeAllProjectDbs } from '../../store/project-db.js';
import { handleKanbanCall, matchMember, type KanbanCallContext, type KanbanChange } from './tools.js';

let dir: string;
let store: KanbanStore;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'hats-kanban-epics-'));
  store = new KanbanStore(path.join(dir, 'kanban-board.json'));
  await store.load();
});

afterEach(async () => {
  closeAllProjectDbs();
  await rm(dir, { recursive: true, force: true });
});

const call = (name: string, args: Record<string, unknown> = {}, ctx?: KanbanCallContext) =>
  handleKanbanCall(name, args, store, ctx);

async function makeTicket(title: string): Promise<string> {
  const said = await call('create_ticket', { title, description: 'something to do', creator: 'Poppy' }) as string;
  const id = /TKT-\d+/.exec(said)?.[0];
  if (!id) throw new Error(`no ticket id in: ${said}`);
  return id;
}

describe('reassigning a ticket', () => {
  const team = ['Sam Lee', 'Ava', 'Bob'];
  let changes: KanbanChange[];
  const as = (agent: string): KanbanCallContext => ({
    agent,
    resolveMember: (n) => matchMember(n, team, 'Paul'),
    members: () => [...team, 'Paul'],
    changed: (c) => { changes.push(c); },
  });
  const assign = (args: Record<string, unknown>, agent = 'Ava') => call('assign_ticket', args, as(agent));

  beforeEach(() => { changes = []; });

  it('hands it over, says why on the ticket, and reports who had it', async () => {
    const id = await makeTicket('Write the launch post');
    await store.assignTicket(id, 'Ava');
    const said = await assign({ id, assignee: 'sam lee', reason: 'Sam knows the product better' }) as string;
    expect(said).toContain(`Assigned ${id} to Sam Lee (was Ava)`);
    const ticket = await store.getTicket(id);
    expect(ticket?.assignee).toBe('Sam Lee');
    expect(ticket?.comments.at(-1)).toMatchObject({
      author: 'Ava', text: 'Reassigned from Ava to Sam Lee: Sam knows the product better',
    });
    expect(changes).toEqual([
      { tool: 'assign_ticket', by: 'Ava', ticketId: id, assignee: 'Sam Lee', previousAssignee: 'Ava' },
    ]);
  });

  it('refuses a name that is nobody on the team, saying who is', async () => {
    const id = await makeTicket('Fix the build');
    await expect(assign({ id, assignee: 'Zed' })).rejects.toThrow(/Nobody called "Zed".*Sam Lee, Ava, Bob, Paul/);
    expect((await store.getTicket(id))?.assignee).toBeUndefined();
    expect(changes).toEqual([]);
  });

  it('can give a ticket to the human', async () => {
    const id = await makeTicket('Approve the budget');
    await assign({ id, assignee: 'human' });
    expect((await store.getTicket(id))?.assignee).toBe('Paul');
  });

  it('changes nothing when it already has that assignee', async () => {
    const id = await makeTicket('Tidy the docs');
    await store.assignTicket(id, 'Bob');
    expect(await assign({ id, assignee: 'bob' })).toMatch(/already assigned to Bob/);
    expect(changes).toEqual([]);
  });

  it('reports other changes too, so the dashboard can follow them', async () => {
    const id = await makeTicket('Something');
    await call('move_ticket', { id, column: 'ready' }, as('Bob'));
    await call('get_ticket', { id }, as('Bob'));
    expect(changes).toEqual([{ tool: 'move_ticket', by: 'Bob', ticketId: id }]);
  });
});

describe('matching a team member', () => {
  const team = ['Sam Lee', 'Sam Ray', 'Ava'];

  it('matches exactly, then by case, then by a unique first name', () => {
    expect(matchMember('Ava', team, 'Paul')).toBe('Ava');
    expect(matchMember('ava', team, 'Paul')).toBe('Ava');
    expect(matchMember('sam lee', team, 'Paul')).toBe('Sam Lee');
    expect(matchMember('ava', ['Ava Stone'], 'Paul')).toBe('Ava Stone');
  });

  it('is nobody for an ambiguous first name or an unknown one', () => {
    expect(matchMember('Sam', team, 'Paul')).toBeNull();
    expect(matchMember('Zed', team, 'Paul')).toBeNull();
  });

  it('knows the human by name or as "human"', () => {
    expect(matchMember('human', team, 'Paul')).toBe('Paul');
    expect(matchMember('paul', team, 'Paul')).toBe('Paul');
  });
});

describe('epics', () => {
  it('puts tickets in an epic by id or title, and reports how complete it is', async () => {
    expect(await call('create_epic', { title: 'Launch', description: 'Ship v1' })).toMatch(/Created EPIC-001/);
    const a = await makeTicket('Write copy');
    const b = await makeTicket('Build page');
    const c = await makeTicket('Old idea');
    await call('update_ticket', { id: a, epic: 'EPIC-001' });
    await call('update_ticket', { id: b, epic: 'launch' });
    await call('update_ticket', { id: c, epic: 'Launch' });
    await call('move_ticket', { id: a, column: 'closed', closed_reason: 'completed' });
    await call('move_ticket', { id: b, column: 'in_progress' });
    await call('move_ticket', { id: c, column: 'closed', closed_reason: 'cancelled' });
    const [epic] = await call('list_epics') as Array<{ id: string; progress: Record<string, number> }>;
    expect(epic!.id).toBe('EPIC-001');
    expect(epic!.progress).toEqual({ total: 3, done: 1, cancelled: 1, inProgress: 1, percent: 50 });
  });

  it('creates a ticket straight into an epic, and lists by epic', async () => {
    await call('create_epic', { title: 'Onboarding' });
    expect(await call('create_ticket', { title: 'Welcome email', description: 'x', creator: 'Ava', epic: 'Onboarding' }))
      .toMatch(/in EPIC-001/);
    await makeTicket('Unrelated');
    const listed = await call('list_tickets', { epic: 'EPIC-001' }) as Array<{ title: string }>;
    expect(listed.map((t) => t.title)).toEqual(['Welcome email']);
  });

  it('says which epics there are when one is unknown', async () => {
    await call('create_epic', { title: 'Launch' });
    const id = await makeTicket('Something');
    await expect(call('update_ticket', { id, epic: 'Nope' })).rejects.toThrow(/Open epics: EPIC-001 "Launch"/);
  });

  it('takes a ticket out of its epic with an empty string', async () => {
    await call('create_epic', { title: 'Launch' });
    const id = await makeTicket('Something');
    await call('update_ticket', { id, epic: 'Launch' });
    await call('update_ticket', { id, epic: '' });
    expect((await store.getTicket(id))?.epicId).toBeUndefined();
  });

  it('does not make a second epic with the same title, and hides closed ones', async () => {
    await call('create_epic', { title: 'Launch' });
    expect(await call('create_epic', { title: 'launch' })).toMatch(/already exists/);
    await call('update_epic', { epic: 'EPIC-001', closed: true });
    expect(await call('list_epics')).toBe('Every epic is closed.');
    expect(await call('list_epics', { include_closed: true })).toHaveLength(1);
  });

  it('releases its tickets when an epic is deleted', async () => {
    await call('create_epic', { title: 'Launch' });
    const id = await makeTicket('Something');
    await call('update_ticket', { id, epic: 'Launch' });
    expect(await store.deleteEpic('EPIC-001')).toMatchObject({ released: 1 });
    expect((await store.getTicket(id))?.epicId).toBeUndefined();
  });

  it('keeps epics and the ticket links across a reload', async () => {
    await call('create_epic', { title: 'Launch' });
    const id = await makeTicket('Something');
    await call('update_ticket', { id, epic: 'Launch' });
    closeAllProjectDbs();
    const again = new KanbanStore(path.join(dir, 'kanban-board.json'));
    await again.load();
    expect((await again.getTicket(id))?.epicId).toBe('EPIC-001');
    expect((await again.listEpics())[0]).toMatchObject({ id: 'EPIC-001', title: 'Launch' });
  });

  it('keeps epics when the board is replaced by a caller that knows nothing of them', async () => {
    await call('create_epic', { title: 'Launch' });
    const board = await store.getBoard();
    await store.replaceBoard({ tickets: board.tickets, nextSeq: board.nextSeq });
    expect(await store.listEpics()).toHaveLength(1);
  });
});
