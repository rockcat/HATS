import { describe, it, expect } from 'vitest';
import { extOf, mimeFor, isInline, byteRange } from './project-file-types.js';

describe('serving project files', () => {
  it('knows the type of common files', () => {
    expect(mimeFor('mp4')).toBe('video/mp4');
    expect(mimeFor('mp3')).toBe('audio/mpeg');
    expect(mimeFor('xlsx')).toContain('spreadsheetml');
    expect(mimeFor('weird')).toBe('application/octet-stream');
  });

  it('takes the extension from a name', () => {
    expect(extOf('a/b/Report.DOCX')).toBe('docx');
    expect(extOf('Makefile')).toBe('');
  });

  it('never shows a page that could run scripts in place', () => {
    expect(isInline('svg')).toBe(false);
    expect(isInline('html')).toBe(false);
    expect(isInline('png')).toBe(true);
    expect(isInline('webm')).toBe(true);
  });
});

describe('byte ranges', () => {
  it('serves a range from a start, to an end or to the end of the file', () => {
    expect(byteRange('bytes=0-99', 1000)).toEqual([0, 99]);
    expect(byteRange('bytes=500-', 1000)).toEqual([500, 999]);
    expect(byteRange('bytes=900-5000', 1000)).toEqual([900, 999]);
  });

  it('serves the last N bytes', () => {
    expect(byteRange('bytes=-100', 1000)).toEqual([900, 999]);
  });

  it('serves the whole file for no range, several, or one past the end', () => {
    expect(byteRange(undefined, 1000)).toBeNull();
    expect(byteRange('bytes=0-1,5-6', 1000)).toBeNull();
    expect(byteRange('bytes=1000-', 1000)).toBeNull();
    expect(byteRange('bytes=-', 1000)).toBeNull();
  });
});
