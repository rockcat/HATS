import { describe, it, expect } from 'vitest';
// @ts-expect-error — a browser module, free of imports so it can be tested here.
import { viewerKind, looksLikeText } from './file-types.js';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('which viewer a file gets', () => {
  it('knows common documents, data and media', () => {
    expect(viewerKind('outputs/master-contacts.csv')).toBe('csv');
    expect(viewerKind('data.TSV')).toBe('tsv');
    expect(viewerKind('Report.docx')).toBe('docx');
    expect(viewerKind('budget.xlsx')).toBe('xlsx');
    expect(viewerKind('song.mp3')).toBe('audio');
    expect(viewerKind('demo.webm')).toBe('video');
    expect(viewerKind('logo.svg')).toBe('image');
    expect(viewerKind('events.jsonl')).toBe('jsonl');
    expect(viewerKind('notes.markdown')).toBe('markdown');
  });

  it('shows code and config as text', () => {
    for (const n of ['main.go', 'App.tsx', 'lib.rs', 'run.ps1', 'schema.graphql', 'compose.yaml']) {
      expect(viewerKind(n)).toBe('text');
    }
  });

  it('knows files by name as well as by extension', () => {
    expect(viewerKind('Dockerfile')).toBe('text');
    expect(viewerKind('src/Makefile')).toBe('text');
    expect(viewerKind('README')).toBe('text');
    expect(viewerKind('.gitignore')).toBe('text');
  });

  it('only offers a download for archives, binaries and formats it cannot draw', () => {
    expect(viewerKind('bundle.zip')).toBeNull();
    expect(viewerKind('deck.pptx')).toBeNull();
    expect(viewerKind('old.doc')).toBeNull();
  });

  it('looks inside anything else', () => {
    expect(viewerKind('notes.weird')).toBe('maybe-text');
    expect(viewerKind('NOEXTENSION')).toBe('maybe-text');
  });
});

describe('telling text from binary', () => {
  it('takes plain and UTF-8 text', () => {
    expect(looksLikeText(bytes('name,email\nAda,ada@example.com\n'))).toBe(true);
    expect(looksLikeText(bytes('café — naïve 日本語'))).toBe(true);
    expect(looksLikeText(new Uint8Array(0))).toBe(true);
  });

  it('refuses bytes with NULs or that are not UTF-8', () => {
    expect(looksLikeText(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]))).toBe(false);
    expect(looksLikeText(new Uint8Array([0xff, 0xfe, 0xfd, 0x41]))).toBe(false);
  });

  it('does not mind a character cut in half at the end of the sample', () => {
    const long = bytes('a'.repeat(8191) + '日');
    expect(looksLikeText(long)).toBe(true);
  });
});

describe('charts', () => {
  it('draws a saved chart rather than showing its JSON', () => {
    expect(viewerKind('outputs/charts/sales.chart.json')).toBe('chart');
    expect(viewerKind('outputs/sales.json')).toBe('json');
  });
});
