import { describe, it, expect } from 'vitest';
import { mkdtemp, readFile, rm } from 'fs/promises';
import os from 'os';
import path from 'path';
import { contentToText, imageFileName, projectImageSaver } from './tool-images.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');

describe('contentToText', () => {
  it('joins text blocks', async () => {
    expect(await contentToText([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }])).toBe('a\nb');
  });

  it('saves an image and tells the agent where, instead of handing it base64', async () => {
    const saved: Buffer[] = [];
    const text = await contentToText(
      [{ type: 'image', data: PNG, mimeType: 'image/png' }],
      async (bytes) => { saved.push(bytes); return 'outputs/images/chart.png'; },
    );
    expect(saved[0][0]).toBe(0x89);
    expect(text).toContain('outputs/images/chart.png');
    expect(text).toContain('![description](outputs/images/chart.png)');
    expect(text).not.toContain(PNG);
  });

  it('says so when there is nowhere to save it', async () => {
    const text = await contentToText([{ type: 'image', data: PNG, mimeType: 'image/png' }]);
    expect(text).toMatch(/no project to save it in/);
    expect(text).not.toContain(PNG);
  });
});

describe('imageFileName', () => {
  it('names the file after the server and the time', () => {
    const name = imageFileName('mcp__chartjs__generateChart', 'image/png', new Date('2026-12-10T15:30:12Z'), 0);
    expect(name).toBe('chartjs-20261210-153012-0000.png');
  });

  it('uses the extension for the type', () => {
    expect(imageFileName('mcp__x__y', 'image/jpeg')).toMatch(/\.jpg$/);
  });
});

describe('projectImageSaver', () => {
  it('writes into outputs/images of the project', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'imgs-'));
    try {
      const rel = await projectImageSaver(() => dir, 'mcp__chartjs__generateChart')(Buffer.from('x'), 'image/png');
      expect(rel).toMatch(/^outputs\/images\/chartjs-.*\.png$/);
      expect(await readFile(path.join(dir, rel!), 'utf8')).toBe('x');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('returns null with no project', async () => {
    expect(await projectImageSaver(() => null, 'mcp__a__b')(Buffer.from('x'), 'image/png')).toBeNull();
  });
});
