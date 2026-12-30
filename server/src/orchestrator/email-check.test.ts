import { describe, expect, it } from 'vitest';
import { blockedEmails, extractEmailsFromArgs, listedReadOnly, needsEmailCheck } from './email-check.js';

const approved = new Set(['ann@example.test']);
const isApproved = (e: string) => approved.has(e);
const sendable = { readOnly: false };

describe('extractEmailsFromArgs', () => {
  it('finds addresses as whole values, in lists, and nested', () => {
    expect(extractEmailsFromArgs({
      to: 'Bob@Example.test', cc: 'ann@example.test; cat@example.test',
      contact: { emails: ['dan@example.test'] }, body: 'write to eve@example.test',
    }).sort()).toEqual(['ann@example.test', 'bob@example.test', 'cat@example.test', 'dan@example.test']);
  });
});

describe('needsEmailCheck', () => {
  it('checks anything that might send', () => {
    expect(needsEmailCheck({ readOnly: false })).toBe(true);
    expect(needsEmailCheck({ readOnly: false, sendsMessages: true })).toBe(true);
  });
  it('skips a tool labelled read-only, and a server that sends nothing', () => {
    expect(needsEmailCheck({ readOnly: true })).toBe(false);
    expect(needsEmailCheck({ readOnly: false, sendsMessages: false })).toBe(false);
  });
});

describe('listedReadOnly', () => {
  const imap = { id: 'email-imap', readOnlyTools: ['search_emails', 'get_email'] };
  it('is true for a read tool the entry lists', () => {
    expect(listedReadOnly(imap, 'mcp__email-imap__search_emails')).toBe(true);
  });
  it('is false for anything else', () => {
    expect(listedReadOnly(imap, 'mcp__email-imap__send_email')).toBe(false);
    expect(listedReadOnly(imap, 'mcp__other__search_emails')).toBe(false);
    expect(listedReadOnly({ id: 'email-imap' }, 'mcp__email-imap__search_emails')).toBe(false);
    expect(listedReadOnly(undefined, 'mcp__email-imap__search_emails')).toBe(false);
  });
});

describe('blockedEmails', () => {
  it('stops sending to an address no one approved', () => {
    expect(blockedEmails({ to: 'bob@example.test' }, sendable, isApproved)).toEqual(['bob@example.test']);
  });
  it('lets sending to an approved address through', () => {
    expect(blockedEmails({ to: 'ann@example.test' }, sendable, isApproved)).toEqual([]);
  });
  it('lets the CRM save any address', () => {
    expect(blockedEmails({ name: 'Bob', email: 'bob@example.test' }, { readOnly: false, sendsMessages: false }, isApproved)).toEqual([]);
  });
  it('lets a read-only tool search by any address', () => {
    expect(blockedEmails({ from: 'bob@example.test' }, { readOnly: true }, isApproved)).toEqual([]);
  });
});
