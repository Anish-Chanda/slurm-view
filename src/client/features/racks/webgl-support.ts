// WebGL availability check for the 3-D rack view's fallback
// (milestone-3d-view.md: "WebGL detection: fall back to 2-D with a notice.
// OOD users include thin clients and remote desktops."). A separate, pure
// module so it's trivially mockable in RacksGrid's tests without pulling
// in `three`.
function isWebGLAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return !!(canvas.getContext('webgl2') ?? canvas.getContext('webgl') ?? canvas.getContext('experimental-webgl'));
  } catch {
    return false;
  }
}

export { isWebGLAvailable };
