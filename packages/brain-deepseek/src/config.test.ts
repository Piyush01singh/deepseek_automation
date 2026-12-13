import { describe, expect, it } from 'vitest';
import { resolveLoginProfileDir } from './config.js';

describe('resolveLoginProfileDir', () => {
  it('maps the chrome shorthand to the installed Chrome user-data dir', () => {
    const dir = resolveLoginProfileDir('chrome');
    expect(dir.toLowerCase()).toContain('google');
    expect(dir.toLowerCase()).toContain('user data');
  });

  it('maps the edge shorthand to the installed Edge user-data dir', () => {
    const dir = resolveLoginProfileDir('edge');
    expect(dir.toLowerCase()).toContain('microsoft');
  });

  it('treats any other value as a path', () => {
    expect(resolveLoginProfileDir('D:/custom-profile')).toBe('D:\\custom-profile');
  });
});
