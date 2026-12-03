// An agent put to sleep stays on the team, takes no part, and its teammates
// are told it is unavailable until it is woken.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import * as path from 'path';
import { TeamOrchestrator } from './orchestrator.js';
import { MockProvider } from '../providers/mock.js';
import { HatType } from '../../../packages/core/src/hats/types.js';
import { closeAllProjectDbs } from '../store/project-db.js';

let dir = '';
let orch: TeamOrchestrator;
let provider: MockProvider;
const settle = () => new Promise((r) => setTimeout(r, 80));

const member = (name: string) => ({
  identity: { name, visualDescription: 'An assistant.' },
  hatType: [HatType.Blue], provider, model: 'mock-model',
});

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'hats-sleep-'));
  provider = new MockProvider({ content: 'ok' });
  orch = new TeamOrchestrator({ storePath: path.join(dir, 'events.jsonl'), projectsRoot: dir });
  await orch.init();
  orch.registerAgent(member('Poppy'));
  orch.registerAgent(member('Wren'));
});

afterEach(async () => {
  for (const a of orch.listAgents()) a.stop();
  closeAllProjectDbs();
  await rm(dir, { recursive: true, force: true });
});

const wren = () => orch.listAgents().find(a => a.name === 'Wren')!;
const poppy = () => orch.listAgents().find(a => a.name === 'Poppy')!;

describe('putting an agent to sleep', () => {
  it('keeps it on the team, and tells the others it is unavailable', async () => {
    await orch.setAgentSleeping('Wren', true);
    await settle();
    expect(orch.listAgents().map(a => a.name)).toContain('Wren');
    expect(orch.isSleeping('Wren')).toBe(true);
    expect(poppy().config.teamContext).toMatch(/Wren .*ASLEEP/);
    expect(poppy().config.teamContext).not.toMatch(/Poppy .*ASLEEP/);
  });

  it('leaves it out of a message to everyone', async () => {
    await orch.setAgentSleeping('Wren', true);
    await orch.broadcastHumanMessage('Stand-up in five');
    await settle();
    expect(provider.calls).toHaveLength(1); // Poppy only

    await orch.setAgentSleeping('Wren', false);
    await settle();
    expect(provider.calls).toHaveLength(1); // nothing was waiting for Wren
  });

  it('holds work given to it until it is woken', async () => {
    await orch.setAgentSleeping('Wren', true);
    await orch.humanAssignTask('Wren', 'Tidy the board');
    await settle();
    expect(provider.calls).toHaveLength(0);

    await orch.setAgentSleeping('Wren', false);
    await settle();
    expect(provider.calls).toHaveLength(1);
    expect(wren().isSleeping()).toBe(false);
    expect(poppy().config.teamContext).not.toMatch(/ASLEEP/);
  });

  it('will not let it facilitate a meeting while asleep', async () => {
    await orch.setAgentSleeping('Wren', true);
    await expect(orch.launchImpromptuMeeting('Wren', ['Poppy'], 'Plans')).rejects.toThrow(/asleep/);
  });
});
