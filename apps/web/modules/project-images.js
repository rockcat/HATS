// project-images.js — pictures of project files, shown where agents write.
//
// When a tool returns an image (a chart, say) the runner saves it under
// outputs/images/ and tells the agent to write ![...](outputs/images/x.png).
// The path is the project's, not the dashboard's, so every markdown renderer
// is taught to fetch it from the runner, and a click opens it in the viewer.

import { fileUrl } from './file-links.js';

const PROJECT_ROOTS = ['outputs/', 'sources/', 'tickets/'];
const FILE_PREFIX = '/api/project/file?path=';

/** The URL to show an image at: a project path becomes the runner's file URL; anything else is left alone. */
export function projectImageHref(href) {
  if (!href) return href;
  const p = String(href).replace(/^\.?\//, '');
  if (!PROJECT_ROOTS.some((r) => p.startsWith(r))) return href;
  if (p.split('/').includes('..')) return href;
  return fileUrl(decodeURIComponent(p));
}

/** The project path an image URL shows, or null if it is not a project file. */
export function projectPathOf(src) {
  const at = String(src ?? '').indexOf(FILE_PREFIX);
  return at < 0 ? null : decodeURIComponent(src.slice(at + FILE_PREFIX.length));
}

/** Rewrite project-path images in every markdown render, and open them on click. */
export function initProjectImages(marked, openFile) {
  marked?.use({
    walkTokens(token) {
      if (token.type === 'image') token.href = projectImageHref(token.href);
    },
  });
  document.addEventListener('click', (e) => {
    const img = e.target instanceof HTMLImageElement && !e.target.closest('.file-viewer-img-wrap') ? e.target : null;
    const p = img && projectPathOf(img.getAttribute('src'));
    if (!p) return;
    e.preventDefault();
    openFile(p.split('/').pop() || p, p);
  });
}
