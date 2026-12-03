import { describe, it, expect } from 'vitest';
import { addedSetting, envFieldHtml, isSecretName, mcpSettingFields } from './settings-env.js';

const catalogue = [
  {
    id: 'google-analytics', name: 'Google Analytics', users: ['human'],
    envVars: [
      { name: 'GOOGLE_APPLICATION_CREDENTIALS', placeholder: 'Path to the credentials' },
      { name: 'GOOGLE_CLOUD_PROJECT', placeholder: 'Project ID' },
    ],
  },
  {
    id: 'google-ads', name: 'Google Ads', users: ['human'],
    envVars: [{ name: 'GOOGLE_APPLICATION_CREDENTIALS' }, { name: 'GOOGLE_CLOUD_PROJECT' }],
  },
  { id: 'brave-search', name: 'Brave Search', users: ['human'], envVars: ['BRAVE_API_KEY'] },
  { id: 'diary', name: 'Secret Diary', users: ['human', 'agent'], envVars: [{ name: 'DIARY_API_URL' }, { name: 'DIARY_API_TOKEN', type: 'password' }] },
  { id: 'email-pop3', name: 'Email', users: ['agent'], envVars: ['EMAIL_PASS'] },
  { id: 'workspace', name: 'Workspace', users: ['human'], envVars: [{ name: 'FEATURES', type: 'features' }] },
];

describe('the MCP servers\' settings', () => {
  const fields = mcpSettingFields(catalogue, new Set(['BRAVE_API_KEY']));
  const byKey = Object.fromEntries(fields.map(f => [f.key, f]));

  it('lists a key once, with every server that reads it', () => {
    expect(byKey['GOOGLE_CLOUD_PROJECT']?.servers).toEqual(['Google Analytics', 'Google Ads']);
    expect(fields.filter(f => f.key === 'GOOGLE_CLOUD_PROJECT')).toHaveLength(1);
  });

  it('keeps the catalogue\'s hint', () => {
    expect(byKey['GOOGLE_CLOUD_PROJECT']?.hint).toBe('Project ID');
  });

  it('marks secrets by name or by their declared type', () => {
    expect(byKey['DIARY_API_TOKEN']?.secret).toBe(true);
    expect(byKey['DIARY_API_URL']?.secret).toBe(false);
  });

  it('leaves out keys shown elsewhere, per-agent servers and feature switches', () => {
    expect(byKey['BRAVE_API_KEY']).toBeUndefined();
    expect(byKey['EMAIL_PASS']).toBeUndefined();
    expect(byKey['FEATURES']).toBeUndefined();
  });
});

describe('a setting\'s field', () => {
  it('hides a secret\'s value behind a password input', () => {
    expect(envFieldHtml({ key: 'X_TOKEN', value: 't', secret: true })).toContain('type="password"');
  });

  it('is disabled for someone who may not change it', () => {
    expect(envFieldHtml({ key: 'A' }, true)).toContain(' disabled');
  });

  it('escapes what it shows', () => {
    expect(envFieldHtml({ key: 'A', value: '"><script>' })).not.toContain('<script>');
  });
});

describe('adding a setting', () => {
  it('is nothing when no name is given', () => {
    expect(addedSetting('', 'x')).toBeNull();
  });

  it('takes a valid name, trimmed', () => {
    expect(addedSetting(' MY_KEY ', 'v')).toEqual({ update: { MY_KEY: 'v' } });
  });

  it('refuses a name a .env line could not hold', () => {
    expect(addedSetting('MY KEY', 'v')).toHaveProperty('error');
    expect(addedSetting('A=B', 'v')).toHaveProperty('error');
  });

  it('uses the runner\'s rule for what is secret', () => {
    expect(isSecretName('EMAIL_PASS')).toBe(true);
    expect(isSecretName('SMTP_SERVER')).toBe(false);
  });
});
