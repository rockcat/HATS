// ── How project files are served ──────────────────────────────────────────────
//
// The type each file is sent as, whether a browser may show it in place, and
// the byte range asked for, so audio and video can seek. Pure, so testable.

const MIME: Record<string, string> = {
  // Documents and data
  pdf: 'application/pdf', json: 'application/json', csv: 'text/csv', tsv: 'text/tab-separated-values',
  txt: 'text/plain', md: 'text/plain', log: 'text/plain',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  // Images
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
  // Audio
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
  m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
  // Video
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime',
};

/**
 * Shown in place when opened directly. Not SVG or HTML: opened at the
 * dashboard's address, their scripts would run as the signed-in user.
 */
const INLINE = new Set([
  'pdf', 'txt', 'md', 'log', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico',
  'mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac', 'mp4', 'm4v', 'webm', 'ogv', 'mov',
]);

/** Extension without the dot, lower case. */
export const extOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
};

export const mimeFor = (ext: string): string => MIME[ext] ?? 'application/octet-stream';

export const isInline = (ext: string): boolean => INLINE.has(ext);

/**
 * The bytes a Range header asks for, as [start, end] inclusive. Null for no
 * header or one that can't be served (several ranges, or outside the file),
 * which means the whole file.
 */
export function byteRange(header: string | undefined, size: number): [number, number] | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!m || (!m[1] && !m[2]) || size === 0) return null;
  let start: number, end: number;
  if (!m[1]) { // the last N bytes
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  return start <= end && start < size ? [start, end] : null;
}
