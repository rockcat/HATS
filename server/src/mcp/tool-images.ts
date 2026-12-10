// Pictures an MCP tool returns — an image, or a chart — saved as project files.
//
// The model is handed text. Left as it was, an image block became its base64
// in the tool result: tens of thousands of tokens of noise the agent could do
// nothing with. Saved under outputs/ instead, it is a file the human can open
// in Files, and a path the agent can put in a message to show it.
//
// A Chart.js chart in HTML form is a <script> written by the tool. The
// dashboard does not run agent-supplied scripts, so only the chart's
// configuration is kept, as outputs/charts/*.chart.json, and the dashboard
// draws it with its own copy of Chart.js.

import path from 'path';
import { mkdir, writeFile } from 'fs/promises';

export interface McpContentBlock {
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
}

/** Where under outputs/ a kind of picture goes. */
export type OutputFolder = 'images' | 'charts';

/** Saves one file; returns its project-relative path, or null if there is nowhere to put it. */
export type OutputSaver = (bytes: Buffer, ext: string, folder: OutputFolder) => Promise<string | null>;

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif',
  'image/webp': 'webp', 'image/svg+xml': 'svg',
};

export const imageExtension = (mimeType: string): string => EXTENSIONS[mimeType] ?? 'png';

/** The extension a saved chart configuration has; the dashboard draws files ending in it. */
export const CHART_EXTENSION = 'chart.json';

/** What the agent is told about a picture it has been given a file for. */
export function savedNote(what: 'Image' | 'Chart', relPath: string): string {
  return `${what} saved to ${relPath}. The human can open it in Files. `
    + `To show it in a message, include: ![description](${relPath})`;
}

/**
 * The configuration in a Chart.js HTML snippet, as the chart server writes it
 * (`const config = {...}; new Chart(ctx, config)`), or null if it is not one.
 * Parsed as JSON, so nothing in it can be code.
 */
export function chartConfigFromHtml(html: string): Record<string, unknown> | null {
  const m = html.match(/const config = (\{[\s\S]*?\});\s*new Chart\(/);
  if (!m) return null;
  try {
    const config = JSON.parse(m[1]) as unknown;
    return config && typeof config === 'object' && !Array.isArray(config)
      ? config as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

const nowhere = (what: string) => `[The tool returned ${what}, but there is no project to save it in.]`;

/** An MCP result's content as text, with images and charts saved through `save`. */
export async function contentToText(blocks: McpContentBlock[], save?: OutputSaver): Promise<string> {
  const parts: string[] = [];
  for (const b of blocks) {
    if (b.type === 'text') {
      const chart = b.text ? chartConfigFromHtml(b.text) : null;
      if (!chart) { parts.push(b.text ?? ''); continue; }
      const bytes = Buffer.from(JSON.stringify(chart, null, 2));
      const saved = save ? await save(bytes, CHART_EXTENSION, 'charts') : null;
      parts.push(saved ? savedNote('Chart', saved) : nowhere('an interactive chart'));
      continue;
    }
    if (b.type === 'image' && b.data) {
      const mime = b.mimeType ?? 'image/png';
      const bytes = Buffer.from(b.data, 'base64');
      const saved = save ? await save(bytes, imageExtension(mime), 'images') : null;
      parts.push(saved ? savedNote('Image', saved) : nowhere(`a ${mime} image of ${Math.ceil(bytes.length / 1024)} KB`));
      continue;
    }
    parts.push(JSON.stringify(b));
  }
  return parts.join('\n');
}

/** A file name for output from this tool: chartjs-20261210-153012-ab12.png. */
export function outputFileName(toolName: string, ext: string, now = new Date(), rand = Math.random()): string {
  const server = toolName.match(/^mcp__(.+?)__/)?.[1] ?? 'output';
  const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const tag = Math.floor(rand * 0xffff).toString(16).padStart(4, '0');
  return `${server.replace(/[^\w-]/g, '_')}-${stamp}-${tag}.${ext}`;
}

/** Saves into <projectDir>/outputs/<folder>/, naming files after the tool. */
export function projectOutputSaver(getProjectDir: () => string | null, toolName: string): OutputSaver {
  return async (bytes, ext, folder) => {
    const dir = getProjectDir();
    if (!dir) return null;
    const rel = `outputs/${folder}/${outputFileName(toolName, ext)}`;
    await mkdir(path.join(dir, 'outputs', folder), { recursive: true });
    await writeFile(path.join(dir, rel), bytes);
    return rel;
  };
}
