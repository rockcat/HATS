import { describe, it, expect } from 'vitest';
import { epicProgress, epicsWithProgress, findEpic, nextEpicSeq } from './epics.js';
import type { Board, Epic, Ticket } from './types.js';

const ticket = (id: string, fields: Partial<Ticket>): Ticket => ({
  id, title: id, description: '', priority: 'medium', column: 'backlog', creator: 'x',
  tags: [], comments: [], createdAt: '', updatedAt: '', ...fields,
});

const epic = (id: string, title: string, closed = false): Epic =>
  ({ id, title, description: '', createdAt: '', updatedAt: '', ...(closed ? { closed: true } : {}) });

describe('how complete an epic is', () => {
  it('counts done out of those not cancelled', () => {
    const tickets = [
      ticket('1', { epicId: 'E', column: 'closed', closedReason: 'completed' }),
      ticket('2', { epicId: 'E', column: 'closed' }), // closed with no reason counts as done
      ticket('3', { epicId: 'E', column: 'review' }),
      ticket('4', { epicId: 'E', column: 'closed', closedReason: 'cancelled' }),
      ticket('5', { epicId: 'E', column: 'backlog' }),
      ticket('6', { epicId: 'OTHER', column: 'closed' }),
    ];
    expect(epicProgress('E', tickets)).toEqual({ total: 5, done: 2, cancelled: 1, inProgress: 1, percent: 50 });
  });

  it('is 0% with nothing left that counts, rather than dividing by nothing', () => {
    expect(epicProgress('E', []).percent).toBe(0);
    expect(epicProgress('E', [ticket('1', { epicId: 'E', column: 'closed', closedReason: 'cancelled' })]).percent).toBe(0);
  });
});

describe('the epics on a board', () => {
  const board: Board = {
    tickets: {}, nextSeq: 1, nextEpicSeq: 2,
    epics: {
      'EPIC-003': epic('EPIC-003', 'Done one', true),
      'EPIC-001': epic('EPIC-001', 'Launch'),
      'EPIC-002': epic('EPIC-002', 'Hiring'),
    },
  };

  it('lists open ones first, then by number', () => {
    expect(epicsWithProgress(board).map((e) => e.id)).toEqual(['EPIC-001', 'EPIC-002', 'EPIC-003']);
  });

  it('finds one by id or title, ignoring case', () => {
    expect(findEpic(board, 'epic-002')?.title).toBe('Hiring');
    expect(findEpic(board, ' launch ')?.id).toBe('EPIC-001');
    expect(findEpic(board, 'nope')).toBeUndefined();
  });

  it('numbers the next one past any already used', () => {
    expect(nextEpicSeq(board)).toBe(4);
    expect(nextEpicSeq({ tickets: {}, nextSeq: 1 })).toBe(1);
  });
});
