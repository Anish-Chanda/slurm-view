import os from 'node:os';

const MY_JOBS_WARNING_PREFIX = '[My Jobs]';

function resolveMyJobsUsername(enabled: boolean): string | null {
  if (!enabled) {
    return null;
  }

  try {
    const username = os.userInfo().username;
    if (username.trim() === '') {
      console.warn(`${MY_JOBS_WARNING_PREFIX} The operating system username is empty; My Jobs is unavailable.`);
      return null;
    }
    return username;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.warn(`${MY_JOBS_WARNING_PREFIX} Unable to resolve the operating system username; My Jobs is unavailable: ${detail}`);
    return null;
  }
}

export { resolveMyJobsUsername };
