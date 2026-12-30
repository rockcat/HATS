import { describe, expect, it } from 'vitest';
import { crmIsOn } from './crm-link.js';

describe('crmIsOn', () => {
  it('is true only while the CRM is turned on', () => {
    expect(crmIsOn([{ id: 'memory', enabled: true }, { id: 'crm', enabled: true }])).toBe(true);
    expect(crmIsOn([{ id: 'crm', enabled: false }])).toBe(false);
    expect(crmIsOn([{ id: 'memory', enabled: true }])).toBe(false);
  });
  it('is false for an answer that is not a catalogue', () => {
    expect(crmIsOn({ error: 'Not authenticated' })).toBe(false);
  });
});
