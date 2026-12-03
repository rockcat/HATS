import { describe, it, expect } from 'vitest';
// @ts-expect-error plain JS module with no types
import { splitTicketRefs } from './ticket-refs.js';

describe('ticket ids in a message', () => {
  const known = new Set(['TKT-012', 'TKT-009']);

  it('picks out each known ticket', () => {
    expect(splitTicketRefs('for Dr Mole (TKT-012, Monday). TKT-009 too', known)).toEqual([
      'for Dr Mole (', { ticket: 'TKT-012' }, ', Monday). ', { ticket: 'TKT-009' }, ' too',
    ]);
  });

  it('leaves a ticket folder in a file path to the file', () => {
    expect(splitTicketRefs('saved in outputs/TKT-012/qa.md', known)).toEqual(['saved in outputs/TKT-012/qa.md']);
  });

  it('leaves tickets that do not exist as text', () => {
    expect(splitTicketRefs('TKT-404 is gone', known)).toEqual(['TKT-404 is gone']);
  });

  it('is the text unchanged when there is no ticket in it', () => {
    expect(splitTicketRefs('nothing here', known)).toEqual(['nothing here']);
    expect(splitTicketRefs('', known)).toEqual([]);
  });
});
