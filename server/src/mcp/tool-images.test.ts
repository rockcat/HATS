import { describe, it, expect } from 'vitest';
import { mkdtemp, readFile, rm } from 'fs/promises';
import os from 'os';
import path from 'path';
import { contentToText, chartConfigFromHtml, outputFileName, projectOutputSaver } from './tool-images.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');

// What @ax-crew/chartjs-mcp-server returns for outputFormat 'html', trimmed.
const CHART_HTML = `<div id="chart-container-x" style="width: 800px; height: 400px;">
  <canvas id="chart-x"></canvas>
  <script>
    (function() {
      function createChart() {
        const ctx = document.getElementById('chart-x').getContext('2d');
        const config = {
  "type": "bar",
  "data": { "labels": ["Jan", "Feb"], "datasets": [{ "label": "Sales", "data": [12, 19] }] }
};
        new Chart(ctx, config);
      }
    })();
  </script>
</div>`;

describe('contentToText', () => {
  it('joins text blocks', async () => {
    expect(await contentToText([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }])).toBe('a\nb');
  });

  it('saves an image and tells the agent where, instead of handing it base64', async () => {
    const saved: Array<[Buffer, string, string]> = [];
    const text = await contentToText(
      [{ type: 'image', data: PNG, mimeType: 'image/png' }],
      async (bytes, ext, folder) => { saved.push([bytes, ext, folder]); return 'outputs/images/chart.png'; },
    );
    expect(saved[0][0][0]).toBe(0x89);
    expect(saved[0].slice(1)).toEqual(['png', 'images']);
    expect(text).toContain('![description](outputs/images/chart.png)');
    expect(text).not.toContain(PNG);
  });

  it('keeps only the configuration of an HTML chart, for the dashboard to draw', async () => {
    const saved: Array<[string, string, string]> = [];
    const text = await contentToText(
      [{ type: 'text', text: CHART_HTML }],
      async (bytes, ext, folder) => { saved.push([bytes.toString(), ext, folder]); return 'outputs/charts/c.chart.json'; },
    );
    expect(JSON.parse(saved[0][0]).type).toBe('bar');
    expect(saved[0].slice(1)).toEqual(['chart.json', 'charts']);
    expect(text).toContain('![description](outputs/charts/c.chart.json)');
    expect(text).not.toContain('<script>');
  });

  it('says so when there is nowhere to save it', async () => {
    const text = await contentToText([{ type: 'image', data: PNG, mimeType: 'image/png' }]);
    expect(text).toMatch(/no project to save it in/);
    expect(text).not.toContain(PNG);
  });
});

describe('chartConfigFromHtml', () => {
  it('reads the configuration', () => {
    expect(chartConfigFromHtml(CHART_HTML)?.data).toEqual({ labels: ['Jan', 'Feb'], datasets: [{ label: 'Sales', data: [12, 19] }] });
  });

  it('ignores other HTML', () => {
    expect(chartConfigFromHtml('<p>hello</p>')).toBeNull();
  });

  it('refuses a configuration that is not plain JSON', () => {
    expect(chartConfigFromHtml('const config = { type: "bar", x: () => 1 }; new Chart(ctx, config)')).toBeNull();
  });
});

describe('outputFileName', () => {
  it('names the file after the server and the time', () => {
    const name = outputFileName('mcp__chartjs__generateChart', 'png', new Date('2026-12-10T15:30:12Z'), 0);
    expect(name).toBe('chartjs-20261210-153012-0000.png');
  });
});

describe('projectOutputSaver', () => {
  it('writes into the folder under outputs/', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'imgs-'));
    try {
      const rel = await projectOutputSaver(() => dir, 'mcp__chartjs__generateChart')(Buffer.from('x'), 'chart.json', 'charts');
      expect(rel).toMatch(/^outputs\/charts\/chartjs-.*\.chart\.json$/);
      expect(await readFile(path.join(dir, rel!), 'utf8')).toBe('x');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('returns null with no project', async () => {
    expect(await projectOutputSaver(() => null, 'mcp__a__b')(Buffer.from('x'), 'png', 'images')).toBeNull();
  });
});
