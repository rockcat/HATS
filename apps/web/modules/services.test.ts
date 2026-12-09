import { describe, it, expect } from 'vitest';
// @ts-expect-error — a browser module; browserUrl takes the page location as an argument.
import { browserUrl, isInternalHost } from './services.js';

const page = { hostname: 'my-pc' };

describe('a service URL the browser can open', () => {
  it('swaps Docker\'s name for the host for the dashboard\'s own host', () => {
    expect(browserUrl('http://host.docker.internal:3010', page)).toBe('http://my-pc:3010/');
  });

  it('swaps a container name on the Docker network, keeping the port', () => {
    expect(browserUrl('http://agent-library:3010', page)).toBe('http://my-pc:3010/');
    expect(browserUrl('http://project-server:3030/', { hostname: 'localhost' })).toBe('http://localhost:3030/');
  });

  it('swaps localhost, which is the runner\'s machine, not the browser\'s', () => {
    expect(browserUrl('http://localhost:3010', page)).toBe('http://my-pc:3010/');
  });

  it('leaves real host names and addresses alone', () => {
    expect(browserUrl('https://lib.example/agents', page)).toBe('https://lib.example/agents');
    expect(browserUrl('http://192.168.1.20:3010/', page)).toBe('http://192.168.1.20:3010/');
    expect(browserUrl('http://[::1]:3010/', page)).toBe('http://[::1]:3010/');
  });

  it('is nothing for something that is not a URL', () => {
    expect(browserUrl('not a url', page)).toBeNull();
  });
});

describe('internal host names', () => {
  it('knows Docker and local names from real ones', () => {
    expect(isInternalHost('agent-library')).toBe(true);
    expect(isInternalHost('host.docker.internal')).toBe(true);
    expect(isInternalHost('lib.example')).toBe(false);
  });
});
