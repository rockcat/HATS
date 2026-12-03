import { describe, it, expect } from 'vitest';
// @ts-expect-error plain JS module with no types
import { mentionAt, matchNames, insertMention, leadingMention } from './mentions.js';

describe('the mention being typed', () => {
  it('is the @ word just before the cursor', () => {
    expect(mentionAt('ask @Wr', 7)).toEqual({ start: 4, fragment: 'Wr' });
    expect(mentionAt('@', 1)).toEqual({ start: 0, fragment: '' });
  });

  it('can run across a space, for names that have one', () => {
    expect(mentionAt('@Ann L', 6)).toEqual({ start: 0, fragment: 'Ann L' });
  });

  it('is nothing in an email address, or with no @ at all', () => {
    expect(mentionAt('mail me@example.com', 19)).toBeNull();
    expect(mentionAt('hello there', 11)).toBeNull();
    expect(mentionAt('@Wren\nthanks', 12)).toBeNull();
  });
});

describe('the names offered', () => {
  const names = ['Wren', 'Poppy', 'wilf', 'Ann Lee'];

  it('are the ones the fragment starts, in any case', () => {
    expect(matchNames(names, 'w')).toEqual(['Wren', 'wilf']);
    expect(matchNames(names, 'ANN l')).toEqual(['Ann Lee']);
    expect(matchNames(names, '')).toEqual(names);
    expect(matchNames(names, 'Wren and')).toEqual([]);
  });
});

describe('choosing a name', () => {
  it('replaces what was typed and leaves the cursor after it', () => {
    expect(insertMention('ask @Wr', 4, 7, 'Wren')).toEqual({ text: 'ask @Wren ', cursor: 10 });
  });

  it('keeps what follows the cursor, without doubling the space', () => {
    expect(insertMention('@W please', 0, 2, 'Wren')).toEqual({ text: '@Wren please', cursor: 6 });
  });
});

describe('a message addressed to an agent', () => {
  const names = ['Ann', 'Ann Lee', 'Wren'];

  it('names the agent and the rest of the message', () => {
    expect(leadingMention('@Wren check the board', names)).toEqual({ name: 'Wren', rest: 'check the board' });
    expect(leadingMention('@Ann Lee hi', names)).toEqual({ name: 'Ann Lee', rest: 'hi' });
    expect(leadingMention('@Ann hi', names)).toEqual({ name: 'Ann', rest: 'hi' });
  });

  it('is nothing when the message does not start with a known agent', () => {
    expect(leadingMention('ask @Wren', names)).toBeNull();
    expect(leadingMention('@Wrenfield hi', names)).toBeNull();
    expect(leadingMention('@nobody hi', names)).toBeNull();
  });
});
