import os from 'node:os';
import { resolveMyJobsUsername } from '../../src/server/my-jobs';

function userInfo(username: string) {
  return {
    username,
    uid: 1000,
    gid: 1000,
    shell: '/bin/bash',
    homedir: '/home/alice',
  };
}

describe('resolveMyJobsUsername', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('resolves the operating system username when My Jobs is enabled', () => {
    const userInfoSpy = jest.spyOn(os, 'userInfo').mockReturnValue(userInfo('alice'));

    expect(resolveMyJobsUsername(true)).toBe('alice');
    expect(userInfoSpy).toHaveBeenCalledTimes(1);
  });

  test('does not look up a username when My Jobs is disabled', () => {
    const userInfoSpy = jest.spyOn(os, 'userInfo');

    expect(resolveMyJobsUsername(false)).toBeNull();
    expect(userInfoSpy).not.toHaveBeenCalled();
  });

  test('warns and leaves My Jobs unavailable for an empty username', () => {
    jest.spyOn(os, 'userInfo').mockReturnValue(userInfo(''));
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

    expect(resolveMyJobsUsername(true)).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('username is empty'));
  });

  test('treats a whitespace-only username as unavailable', () => {
    jest.spyOn(os, 'userInfo').mockReturnValue(userInfo('   '));
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

    expect(resolveMyJobsUsername(true)).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('username is empty'));
  });

  test('warns and leaves My Jobs unavailable when username resolution fails', () => {
    jest.spyOn(os, 'userInfo').mockImplementation(() => {
      throw new Error('no passwd entry');
    });
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

    expect(resolveMyJobsUsername(true)).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('no passwd entry'));
  });
});
