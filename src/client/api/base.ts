// Derive API URLs from the app mount point, including any Open OnDemand prefix.

function appDirFromPageUrl(pageUrl: string | URL): URL {
  const url = new URL(pageUrl.toString());
  // Job deep links are relative to the mount point.
  const deepLink = url.pathname.match(/^(.*)\/jobs\/[^/]+\/?$/);
  if (deepLink) {
    url.pathname = `${deepLink[1]}/`;
    url.search = '';
    url.hash = '';
  }
  return new URL('.', url);
}

export function appBaseFromPageUrl(pageUrl: string | URL): URL {
  return appDirFromPageUrl(pageUrl);
}

// The dashboard-wide historical instant (an ISO timestamp), or null for
// live. Kept per tab in sessionStorage so a job deep link opened from a
// snapshot shows that same recording. Every snapshot-aware fetch reads it
// through apiUrl(); components re-render through useSelectedSnapshot().
function snapshotStorageKey(): string {
  return 'slurm-view:snapshot:' + appBaseFromPageUrl(document.baseURI).pathname;
}

const snapshotListeners = new Set<() => void>();

export function selectedSnapshot(): string | null {
  try {
    return sessionStorage.getItem(snapshotStorageKey());
  } catch {
    return null;
  }
}

export function selectSnapshot(at: string | null): void {
  try {
    if (at) sessionStorage.setItem(snapshotStorageKey(), at);
    else sessionStorage.removeItem(snapshotStorageKey());
  } catch {
    // Storage unavailable: the selection cannot stick, so stay live.
  }
  snapshotListeners.forEach((listener) => listener());
}

export function subscribeSnapshot(listener: () => void): () => void {
  snapshotListeners.add(listener);
  return () => snapshotListeners.delete(listener);
}

export function apiUrl(path: string, at = selectedSnapshot()): string {
  if (at && /^(jobs|stats|partitions|topology)(?:[/?]|$)/.test(path)) {
    path = `history/${Date.parse(at)}/${path}`;
  }
  return new URL(`api/v1/${path}`, appBaseFromPageUrl(document.baseURI)).toString();
}

// Keep router and API mount points aligned. Internal routes omit the
// deployment prefix, which is supplied through basepath.
export function routerBasepathFromPageUrl(pageUrl: string | URL): string {
  const mountPath = appDirFromPageUrl(pageUrl).pathname;
  if (mountPath === '/') {
    return '/';
  }
  return mountPath.replace(/\/$/, '');
}
