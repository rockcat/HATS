import { describe, expect, it } from 'vitest';
// @ts-expect-error plain browser JavaScript, no type declarations
import { rowActions, statusText } from './launcher-model.js';

const admin = { admin: true, canLaunch: true };
const viewer = { admin: false, canLaunch: false };

describe('a project\'s row in the launcher', () => {
  it('opens a running runner, and lets an admin stop it', () => {
    const runner = { status: 'running', port: 3102, container: 'c', managed: true };
    expect(rowActions(runner, admin)).toEqual(['open', 'stop']);
    expect(rowActions(runner, viewer)).toEqual(['open']);
    expect(statusText(runner)).toBe('Running on port 3102');
  });

  it('starts a project with no runner, or a stopped one, and exports it', () => {
    expect(rowActions(null, admin)).toEqual(['start', 'export']);
    expect(rowActions({ status: 'stopped', managed: true, port: 3101 }, admin)).toEqual(['start', 'export']);
    expect(statusText(null)).toBe('Not started');
  });

  it('leaves alone a runner that is not answering, so a project never gets two', () => {
    expect(rowActions({ status: 'unreachable', port: 3101 }, admin)).toEqual([]);
    // Stopped somewhere this installation cannot reach.
    expect(rowActions({ status: 'stopped', managed: false, port: 3001 }, admin)).toEqual(['export']);
  });

  it('offers nothing to start without Docker, or to someone who is not an admin', () => {
    expect(rowActions(null, { admin: true, canLaunch: false })).toEqual(['export']);
    expect(rowActions(null, viewer)).toEqual([]);
  });
});
