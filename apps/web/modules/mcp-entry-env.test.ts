import { describe, it, expect } from 'vitest';
import { formatEnvLines, parseEnvLines } from './mcp-entry-env.js';

describe('an entry\'s environment in the MCP editor', () => {
  it('shows fixed values beside their names', () => {
    expect(formatEnvLines(['PRECIS_STAGE', 'AWS_PROFILE', 'BRAVE_API_KEY'], { PRECIS_STAGE: 'prod', AWS_PROFILE: 'pub', BRAVE_API_KEY: '' }))
      .toBe('PRECIS_STAGE=prod\nAWS_PROFILE=pub\nBRAVE_API_KEY');
  });

  it('reads NAME=value as a fixed value, and a bare NAME as none', () => {
    expect(parseEnvLines('PRECIS_STAGE=prod\nMY_URL\n')).toEqual({
      names: ['PRECIS_STAGE', 'MY_URL'], env: { PRECIS_STAGE: 'prod', MY_URL: '' }, problems: [],
    });
  });

  it('keeps the value an entry had when only its name is left', () => {
    expect(parseEnvLines('PRECIS_STAGE', { PRECIS_STAGE: 'prod' }).env).toEqual({ PRECIS_STAGE: 'prod' });
  });

  it('round-trips what it shows', () => {
    const env = { PRECIS_STAGE: 'prod', AWS_REGION: 'eu-west-1' };
    const text = formatEnvLines(Object.keys(env), env);
    expect(parseEnvLines(text).env).toEqual(env);
  });

  it('never stores a secret\'s value, and says so', () => {
    const parsed = parseEnvLines('DIARY_API_TOKEN=abc\nOTHER_KEY', { OTHER_KEY: 'old' });
    expect(parsed.env).toEqual({ DIARY_API_TOKEN: '', OTHER_KEY: '' });
    expect(parsed.problems[0]).toMatch(/DIARY_API_TOKEN is a secret/);
  });

  it('reports a line that is not a variable', () => {
    expect(parseEnvLines('NOT A NAME').problems).toHaveLength(1);
  });
});
