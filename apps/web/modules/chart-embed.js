// chart-embed.js — draw a saved chart: a Chart.js configuration in a
// *.chart.json project file.
//
// A chart tool's HTML is a script; the runner keeps only its configuration,
// as JSON, so the chart is drawn here with the dashboard's own Chart.js and
// nothing the agent wrote runs. JSON holds no functions, so a configuration
// can set how a chart looks but cannot carry code.

import { libraryGlobal } from './library-global.js';

export const CHART_SUFFIX = '.chart.json';

const CHART_JS = '/nm/chart.js/dist/chart.umd.min.js';

/** Whether a project path is a saved chart. */
export const isChartPath = (p) => typeof p === 'string' && p.toLowerCase().endsWith(CHART_SUFFIX);

/**
 * A saved configuration made ready to draw here: it fills the box it is put
 * in, whatever size the tool drew it at. Null if it is not a chart at all.
 */
export function chartConfigForDashboard(text) {
  let config;
  try { config = typeof text === 'string' ? JSON.parse(text) : text; } catch { return null; }
  if (!config || typeof config !== 'object' || Array.isArray(config) || typeof config.type !== 'string') return null;
  const options = config.options && typeof config.options === 'object' ? config.options : {};
  return { ...config, options: { ...options, responsive: true, maintainAspectRatio: false } };
}

/** Draw a chart into `el` from its saved JSON; says so in `el` if it cannot. */
export async function drawChart(el, text) {
  const config = chartConfigForDashboard(text);
  if (!config) { el.textContent = 'This chart could not be read.'; return; }
  try {
    const Chart = await libraryGlobal(CHART_JS, 'Chart');
    const canvas = document.createElement('canvas');
    el.replaceChildren(canvas);
    new Chart(canvas, config);
  } catch (err) {
    el.textContent = `This chart could not be drawn: ${err.message}`;
  }
}

/** Draw every chart placeholder under `root` that has not been drawn yet. */
export function drawPendingCharts(root = document) {
  for (const el of root.querySelectorAll('.md-chart[data-chart-src]:not([data-drawn])')) {
    el.dataset.drawn = '1';
    fetch(el.dataset.chartSrc)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((text) => drawChart(el, text))
      .catch((err) => { el.textContent = `This chart could not be loaded: ${err.message}`; });
  }
}
