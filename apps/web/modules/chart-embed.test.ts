import { describe, it, expect } from 'vitest';
import { chartConfigForDashboard, isChartPath } from './chart-embed.js';

describe('chartConfigForDashboard', () => {
  it('makes the chart fill its box', () => {
    const c = chartConfigForDashboard('{"type":"bar","data":{},"options":{"plugins":{"title":{"text":"T"}}}}');
    expect(c.options).toEqual({ plugins: { title: { text: 'T' } }, responsive: true, maintainAspectRatio: false });
  });

  it('is null for something that is not a chart', () => {
    expect(chartConfigForDashboard('not json')).toBeNull();
    expect(chartConfigForDashboard('[1,2]')).toBeNull();
    expect(chartConfigForDashboard('{"data":{}}')).toBeNull();
  });
});

describe('isChartPath', () => {
  it('knows a saved chart by its name', () => {
    expect(isChartPath('outputs/charts/a.chart.json')).toBe(true);
    expect(isChartPath('outputs/a.json')).toBe(false);
  });
});
