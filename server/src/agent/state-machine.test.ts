import { describe, it, expect } from 'vitest';
import { AgentState } from './types.js';
import { transition } from './state-machine.js';

describe('State Machine', () => {
  describe('legal transitions', () => {
    it('Idle → Working on task_assigned', () => {
      expect(transition(AgentState.Idle, 'task_assigned')).toBe(AgentState.Working);
    });

    it('Working → Waiting on task_complete', () => {
      // Done with work means quiet until woken, not idle and ready for more.
      expect(transition(AgentState.Working, 'task_complete')).toBe(AgentState.Waiting);
    });

    it('Working → WaitingForHelp on blocked', () => {
      expect(transition(AgentState.Working, 'blocked')).toBe(AgentState.WaitingForHelp);
    });

    it('Working → InDiscussion on discussion_invited', () => {
      expect(transition(AgentState.Working, 'discussion_invited')).toBe(AgentState.InDiscussion);
    });

    it('WaitingForHelp → Working on help_received', () => {
      expect(transition(AgentState.WaitingForHelp, 'help_received')).toBe(AgentState.Working);
    });

    it('WaitingForHelp → InDiscussion on discussion_invited', () => {
      expect(transition(AgentState.WaitingForHelp, 'discussion_invited')).toBe(AgentState.InDiscussion);
    });

    it('InDiscussion → Working on discussion_ended', () => {
      expect(transition(AgentState.InDiscussion, 'discussion_ended')).toBe(AgentState.Working);
    });

    it('InDiscussion → Waiting on task_complete', () => {
      // A meeting that ended with no new task leaves the agent waiting.
      expect(transition(AgentState.InDiscussion, 'task_complete')).toBe(AgentState.Waiting);
    });

    it('Idle → Waiting on task_complete', () => {
      // An agent working from messages, never given a task, can still step back.
      expect(transition(AgentState.Idle, 'task_complete')).toBe(AgentState.Waiting);
    });

    it('Idle → WaitingForHelp on blocked', () => {
      expect(transition(AgentState.Idle, 'blocked')).toBe(AgentState.WaitingForHelp);
    });

    it('WaitingForHelp → Waiting on task_complete', () => {
      expect(transition(AgentState.WaitingForHelp, 'task_complete')).toBe(AgentState.Waiting);
    });

    it('Waiting → Working on human_contact', () => {
      expect(transition(AgentState.Waiting, 'human_contact')).toBe(AgentState.Working);
    });
  });

  describe('illegal transitions', () => {
    it('throws on Idle + help_received', () => {
      expect(() => transition(AgentState.Idle, 'help_received')).toThrow();
    });

    it('throws on Working + help_received', () => {
      expect(() => transition(AgentState.Working, 'help_received')).toThrow();
    });

    it('throws on Working + human_contact', () => {
      expect(() => transition(AgentState.Working, 'human_contact')).toThrow();
    });
  });
});
