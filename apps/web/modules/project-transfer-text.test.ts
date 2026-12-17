import { describe, it, expect } from 'vitest';
import { downloadName, importSummary, needsNewId } from './project-transfer-text.js';

describe('exporting a project', () => {
  it('saves under the name the runner gave the file', () => {
    expect(downloadName('attachment; filename="paige.hats.zip"', 'x.zip')).toBe('paige.hats.zip');
    expect(downloadName(null, 'paige.hats.zip')).toBe('paige.hats.zip');
  });
});

describe('importing a project', () => {
  it('asks for another name only when the project is here already', () => {
    expect(needsNewId(409, 'A project "paige" already exists here — import it under another id')).toBe(true);
    expect(needsNewId(409, 'This runner holds only its own project. Import on the main runner, the one on port 3001.')).toBe(false);
    expect(needsNewId(400, 'already exists')).toBe(false);
  });

  it('says what came with it, and what is still needed', () => {
    const text = importSummary({
      projectId: 'paige',
      templates: { created: ['a'], kept: ['b'] },
      scheduledActions: { added: 1, kept: 0 },
      missingVoices: ['en_GB-alba-medium'],
      warnings: ['Template t is not in the library.'],
    });
    expect(text).toContain('"paige" with 2 agents and 1 scheduled action');
    expect(text).toContain('en_GB-alba-medium');
    expect(text).toContain('1 warning: Template t');
  });
});
