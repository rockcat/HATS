import { describe, it, expect } from 'vitest';
// @ts-expect-error — a browser module, free of imports so it can be tested here.
import { NO_EPIC, matchesEpic, progressText, epicOptionLabel, epicOf } from './epic-view.js';

describe('the board\'s epic filter', () => {
  const inLaunch = { id: 'TKT-1', epicId: 'EPIC-001' };
  const loose = { id: 'TKT-2' };

  it('shows every ticket when no epic is picked', () => {
    expect(matchesEpic(inLaunch, '')).toBe(true);
    expect(matchesEpic(loose, '')).toBe(true);
  });

  it('shows only that epic\'s tickets when one is picked', () => {
    expect(matchesEpic(inLaunch, 'EPIC-001')).toBe(true);
    expect(matchesEpic(inLaunch, 'EPIC-002')).toBe(false);
    expect(matchesEpic(loose, 'EPIC-001')).toBe(false);
  });

  it('can show only the tickets in no epic', () => {
    expect(matchesEpic(loose, NO_EPIC)).toBe(true);
    expect(matchesEpic(inLaunch, NO_EPIC)).toBe(false);
  });
});

describe('how an epic\'s progress reads', () => {
  it('says done out of those that count, and what else is going on', () => {
    expect(progressText({ total: 6, done: 2, cancelled: 1, inProgress: 2, percent: 40 }))
      .toBe('2 of 5 done · 2 in progress · 1 cancelled');
    expect(progressText({ total: 3, done: 3, cancelled: 0, inProgress: 0, percent: 100 })).toBe('3 of 3 done');
  });

  it('says so when it has no tickets', () => {
    expect(progressText({ total: 0, done: 0, cancelled: 0, inProgress: 0, percent: 0 })).toBe('No tickets yet');
    expect(progressText(undefined)).toBe('No tickets yet');
  });

  it('labels it in a menu with its percentage, and says when it is closed', () => {
    expect(epicOptionLabel({ title: 'Launch', progress: { total: 4, percent: 50 } })).toBe('Launch — 50%');
    expect(epicOptionLabel({ title: 'Empty', progress: { total: 0, percent: 0 } })).toBe('Empty');
    expect(epicOptionLabel({ title: 'Old', closed: true, progress: { total: 1, percent: 100 } })).toBe('Old — 100% (closed)');
  });

  it('finds the epic a ticket is in', () => {
    const epics = [{ id: 'EPIC-001', title: 'Launch' }];
    expect(epicOf({ epicId: 'EPIC-001' }, epics)?.title).toBe('Launch');
    expect(epicOf({ epicId: 'EPIC-009' }, epics)).toBeNull();
    expect(epicOf({}, epics)).toBeNull();
  });
});
