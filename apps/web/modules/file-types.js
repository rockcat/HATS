// ── What kind of viewer a file gets ──────────────────────────────────────────
//
// By extension, or by name for files like Dockerfile. A file this doesn't
// know, and that isn't a known binary, is looked at: if its first bytes are
// text, it is shown as text. No imports and no DOM, so it is directly testable.

const KINDS = {
  image:    ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp', 'ico'],
  pdf:      ['pdf'],
  audio:    ['mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac'],
  video:    ['mp4', 'm4v', 'webm', 'ogv', 'mov'],
  markdown: ['md', 'markdown', 'mdx'],
  csv:      ['csv'],
  tsv:      ['tsv', 'tab'],
  json:     ['json', 'geojson', 'webmanifest'],
  jsonl:    ['jsonl', 'ndjson'],
  html:     ['html', 'htm'],
  docx:     ['docx'],
  xlsx:     ['xlsx'],
  text: [
    // Plain text and logs
    'txt', 'text', 'log', 'out', 'err', 'diff', 'patch', 'rst', 'adoc', 'tex', 'bib', 'srt', 'vtt',
    // Config
    'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'properties', 'editorconfig', 'gitignore',
    'gitattributes', 'dockerignore', 'npmrc', 'xml', 'plist', 'lock',
    // Code
    'js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'vue', 'svelte', 'css', 'scss', 'sass', 'less',
    'py', 'rb', 'php', 'pl', 'lua', 'r', 'go', 'rs', 'java', 'kt', 'kts', 'scala', 'groovy', 'gradle',
    'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'fs', 'swift', 'm', 'dart', 'ex', 'exs', 'erl', 'hs', 'clj',
    'sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd', 'sql', 'graphql', 'gql', 'proto',
    'tf', 'hcl', 'nix', 'mk', 'cmake', 'ipynb',
  ],
};

/** Files known by their whole name, not an extension. */
const TEXT_NAMES = ['dockerfile', 'makefile', 'procfile', 'gemfile', 'rakefile', 'vagrantfile',
  'readme', 'license', 'licence', 'changelog', 'authors', 'notice', 'todo'];

/** Never worth looking inside: they are not text, and nothing here can draw them. */
const BINARY = ['zip', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'tar', 'exe', 'dll', 'so', 'dylib',
  'bin', 'dmg', 'iso', 'class', 'jar', 'war', 'pyc', 'o', 'a', 'wasm', 'db', 'sqlite', 'sqlite3',
  'doc', 'xls', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'key', 'numbers', 'pages', 'psd', 'ai', 'sketch',
  'fig', 'ttf', 'otf', 'woff', 'woff2', 'eot', 'heic', 'tif', 'tiff', 'raw', 'cr2', 'nef',
  'avi', 'mkv', 'wmv', 'flv', 'mpg', 'mpeg', 'wma', 'aiff', 'mid', 'midi', 'glb', 'gltf', 'vrm',
  'fbx', 'obj', 'stl', 'blend', 'parquet', 'avro', 'pkl', 'npy', 'npz', 'h5', 'onnx', 'pt'];

const BY_EXT = new Map(Object.entries(KINDS).flatMap(([kind, exts]) => exts.map(e => [e, kind])));

function parts(name) {
  const base = String(name).split(/[\\/]/).pop().toLowerCase();
  const dot = base.lastIndexOf('.');
  return { base, ext: dot > 0 ? base.slice(dot + 1) : dot === 0 ? base.slice(1) : '' };
}

/**
 * The viewer for a file: one of the KINDS keys, 'maybe-text' to look inside
 * first, or null when it can only be downloaded.
 */
export function viewerKind(name) {
  const { base, ext } = parts(name);
  // A chart saved from a chart tool: drawn, not shown as JSON.
  if (base.endsWith('.chart.json')) return 'chart';
  if (BY_EXT.has(ext)) return BY_EXT.get(ext);
  if (TEXT_NAMES.includes(base.replace(/\.[^.]*$/, '')) || TEXT_NAMES.includes(base)) return 'text';
  if (BINARY.includes(ext)) return null;
  return 'maybe-text';
}

/** Whether the first bytes of a file look like text (UTF-8 with no NULs or stray control codes). */
export function looksLikeText(bytes) {
  const sample = bytes.subarray(0, 8192);
  let odd = 0;
  for (const b of sample) {
    if (b === 0) return false;
    if (b < 9 || (b > 13 && b < 32)) odd++;
  }
  if (odd > sample.length / 100) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(sample.subarray(0, lastWholeChar(sample))); return true; }
  catch { return false; }
}

/** The sample may end in the middle of a character; stop before it. */
function lastWholeChar(bytes) {
  let end = bytes.length;
  for (let i = 1; i <= 3 && end - i >= 0; i++) {
    const b = bytes[end - i];
    if ((b & 0xc0) === 0x80) continue;      // continuation byte
    if (b >= 0xc0) {                        // a lead byte: is its character whole?
      const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : 2;
      return i >= need ? end : end - i;
    }
    break;
  }
  return end;
}
