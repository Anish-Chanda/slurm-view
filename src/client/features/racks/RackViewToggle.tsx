// Standalone 2-D/3-D switch. Deliberately not part of `RacksGrid` (the
// 2-D elevation's own shell) or `RackScene3D` (the 3-D scene's shell) —
// it's the thing the caller (`PodView.tsx`) uses to decide which of those
// two sibling shells to render, so it needs to exist independently of
// both.
import { useState } from 'react';
import { isWebGLAvailable } from './webgl-support.ts';

type ViewMode = 'elevation' | 'scene3d';

interface RackViewToggleProps {
  viewMode: ViewMode;
  onChange: (mode: ViewMode) => void;
  // Styled for a dark surface (the 3-D scene, dark 2-D themes).
  dark?: boolean;
}

function RackViewToggle({ viewMode, onChange, dark = true }: RackViewToggleProps) {
  const frame = dark ? 'border-slate-600 bg-slate-800/80' : 'border-gray-300 bg-white';
  const idle = dark ? 'text-slate-200 hover:bg-slate-700' : 'text-gray-700 hover:bg-gray-50';
  const divider = dark ? 'border-slate-600' : 'border-gray-300';
  // Computed once per mount, not on every render: the browser's WebGL
  // support doesn't change mid-session, and re-running the check (which
  // creates a throwaway canvas) on every render would be pointless work.
  const [webglAvailable] = useState(isWebGLAvailable);

  return (
    <div role="radiogroup" aria-label="View mode" className={`inline-flex overflow-hidden rounded-md border text-xs font-medium ${frame}`}>
      <button
        type="button"
        role="radio"
        aria-checked={viewMode === 'elevation'}
        onClick={() => onChange('elevation')}
        className={`px-2.5 py-1 ${viewMode === 'elevation' ? 'bg-sky-600 text-white' : idle}`}
      >
        2-D
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={viewMode === 'scene3d'}
        disabled={!webglAvailable}
        title={webglAvailable ? undefined : 'WebGL is not available in this browser'}
        onClick={() => onChange('scene3d')}
        className={`border-l px-2.5 py-1 ${divider} ${
          viewMode === 'scene3d' ? 'bg-sky-600 text-white' : idle
        } ${webglAvailable ? '' : 'cursor-not-allowed opacity-40'}`}
      >
        3-D
      </button>
    </div>
  );
}

export { RackViewToggle };
export type { RackViewToggleProps, ViewMode };
