import { describe, it, expect } from 'vitest';
import { projectImageHref, projectPathOf } from './project-images.js';

describe('projectImageHref', () => {
  it('serves a project path from the runner', () => {
    expect(projectImageHref('outputs/images/chart.png'))
      .toBe('/api/project/file?path=outputs%2Fimages%2Fchart.png');
  });

  it('accepts ./ and / in front', () => {
    expect(projectImageHref('./outputs/a.png')).toBe('/api/project/file?path=outputs%2Fa.png');
    expect(projectImageHref('/sources/a.png')).toBe('/api/project/file?path=sources%2Fa.png');
  });

  it('leaves other images alone', () => {
    expect(projectImageHref('https://example.com/a.png')).toBe('https://example.com/a.png');
    expect(projectImageHref('/assets/logo.png')).toBe('/assets/logo.png');
  });

  it('refuses to climb out of the project', () => {
    expect(projectImageHref('outputs/../../etc/passwd')).toBe('outputs/../../etc/passwd');
  });
});

describe('projectPathOf', () => {
  it('reads the path back from the URL', () => {
    expect(projectPathOf('/api/project/file?path=outputs%2Fimages%2Fchart.png')).toBe('outputs/images/chart.png');
  });

  it('is null for anything else', () => {
    expect(projectPathOf('/assets/logo.png')).toBeNull();
  });
});
