import { describe, it, expect } from 'vitest';
// @ts-expect-error plain JS module with no types
import { RequestDrafts } from './request-drafts.js';

describe('RequestDrafts', () => {
  it('keeps what was typed and whether the box was open', () => {
    const drafts = new RequestDrafts();
    drafts.setOpen('r1', true);
    drafts.setText('r1', 'Use the blue one');
    expect(drafts.get('r1')).toEqual({ text: 'Use the blue one', open: true });
  });

  it('keeps the text when the box is folded away', () => {
    const drafts = new RequestDrafts();
    drafts.setText('r1', 'half a thought');
    drafts.setOpen('r1', false);
    expect(drafts.get('r1').text).toBe('half a thought');
  });

  it('is empty for a request nobody has started replying to', () => {
    expect(new RequestDrafts().get('r9')).toEqual({ text: '', open: false });
  });

  it('forgets a reply once sent', () => {
    const drafts = new RequestDrafts();
    drafts.setText('r1', 'done');
    drafts.clear('r1');
    expect(drafts.get('r1').text).toBe('');
  });

  it('forgets replies to requests no longer pending, and keeps the rest', () => {
    const drafts = new RequestDrafts();
    drafts.setText('r1', 'keep me');
    drafts.setText('r2', 'answered elsewhere');
    drafts.keepOnly(['r1', 'r3']);
    expect(drafts.get('r1').text).toBe('keep me');
    expect(drafts.get('r2').text).toBe('');
  });
});
