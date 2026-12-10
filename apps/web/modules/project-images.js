// project-images.js — pictures of project files, shown where agents write.
//
// When a tool returns an image the runner saves it under outputs/images/ and
// tells the agent to write ![...](outputs/images/x.png); a chart is saved as
// outputs/charts/x.chart.json and written the same way. The path is the
// project's, not the dashboard's, so every markdown renderer is taught to
// fetch it from the runner. An image opens in the viewer when clicked; a chart
// is drawn in place (see chart-embed.js), where clicks belong to the chart.

import { fileUrl } from './file-links.js';
import { esc } from './utils.js';
import { isChartPath, drawPendingCharts } from './chart-embed.js';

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

/** The placeholder a chart image becomes, drawn once it is on the page; null for anything else. */
export function chartPlaceholder(href, alt) {
  const p = projectPathOf(href);
  if (!p || !isChartPath(p)) return null;
  return `<div class="md-chart" role="img" aria-label="${esc(alt || 'Chart')}" data-chart-src="${esc(href)}"></div>`;
}

/** Rewrite project-path images in every markdown render, draw charts, and open images on click. */
export function initProjectImages(marked, openFile) {
  marked?.use({
    walkTokens(token) {
      if (token.type === 'image') token.href = projectImageHref(token.href);
    },
    renderer: {
      // marked 12 passes (href, title, text); later versions pass one token.
      image(hrefOrToken, _title, text) {
        const t = typeof hrefOrToken === 'object' && hrefOrToken ? hrefOrToken : { href: hrefOrToken, text };
        return chartPlaceholder(t.href, t.text) ?? false;
      },
    },
  });
  drawPendingCharts();
  // Messages are rendered to strings and put on the page later, so watch for
  // charts arriving — but only look when something added could hold one.
  const holdsChart = (n) => n.nodeType === 1 && (n.matches('.md-chart') || n.querySelector('.md-chart'));
  new MutationObserver((changes) => {
    if (changes.some((c) => [...c.addedNodes].some(holdsChart))) drawPendingCharts();
  }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('click', (e) => {
    const img = e.target instanceof HTMLImageElement && !e.target.closest('.file-viewer-img-wrap') ? e.target : null;
    const p = img && projectPathOf(img.getAttribute('src'));
    if (!p) return;
    e.preventDefault();
    openFile(p.split('/').pop() || p, p);
  });
}
