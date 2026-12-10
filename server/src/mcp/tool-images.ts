// Images an MCP tool returns — a chart, a screenshot — saved as project files.
//
// The model is handed text. Left as it was, an image block became its base64
// in the tool result: tens of thousands of tokens of noise the agent could do
// nothing with. Saved to outputs/images/ instead, it is a file the human can
// open in Files, and a path the agent can put in a message to show it.

import path from 'path';
import { mkdir, writeFile } from 'fs/promises';

export interface McpContentBlock {
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
}

/** Saves one image's bytes; returns its project-relative path, or null if there is nowhere to put it. */
export type ImageSaver = (bytes: Buffer, mimeType: string) => Promise<string | null>;

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif',
  'image/webp': 'webp', 'image/svg+xml': 'svg',
};

export const imageExtension = (mimeType: string): string => EXTENSIONS[mimeType] ?? 'png';

/** What the agent is told about an image it has been given a file for. */
export function savedImageNote(relPath: string): string {
  return `Image saved to ${relPath}. The human can open it in Files. `
    + `To show it in a message, include: ![description](${relPath})`;
}

/** An MCP result's content as text, with every image saved through `save`. */
export async function contentToText(blocks: McpContentBlock[], save?: ImageSaver): Promise<string> {
  const parts: string[] = [];
  for (const b of blocks) {
    if (b.type === 'text') { parts.push(b.text ?? ''); continue; }
    if (b.type === 'image' && b.data) {
      const mime = b.mimeType ?? 'image/png';
      const bytes = Buffer.from(b.data, 'base64');
      const saved = save ? await save(bytes, mime) : null;
      parts.push(saved
        ? savedImageNote(saved)
        : `[The tool returned a ${mime} image of ${Math.ceil(bytes.length / 1024)} KB, but there is no project to save it in.]`);
      continue;
    }
    parts.push(JSON.stringify(b));
  }
  return parts.join('\n');
}

/** A file name for an image from this tool: chartjs-20261210-153012-ab12.png. */
export function imageFileName(toolName: string, mimeType: string, now = new Date(), rand = Math.random()): string {
  const server = toolName.match(/^mcp__(.+?)__/)?.[1] ?? 'image';
  const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const tag = Math.floor(rand * 0xffff).toString(16).padStart(4, '0');
  return `${server.replace(/[^\w-]/g, '_')}-${stamp}-${tag}.${imageExtension(mimeType)}`;
}

/** Saves images into <projectDir>/outputs/images/, naming them after the tool. */
export function projectImageSaver(getProjectDir: () => string | null, toolName: string): ImageSaver {
  return async (bytes, mimeType) => {
    const dir = getProjectDir();
    if (!dir) return null;
    const rel = `outputs/images/${imageFileName(toolName, mimeType)}`;
    await mkdir(path.join(dir, 'outputs', 'images'), { recursive: true });
    await writeFile(path.join(dir, rel), bytes);
    return rel;
  };
}
