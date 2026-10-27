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
}

function RackViewToggle({ viewMode, onChange }: RackViewToggleProps) {
  // Computed once per mount, not on every render: the browser's WebGL
  // support doesn't change mid-session, and re-running the check (which
  // creates a throwaway canvas) on every render would be pointless work.
  const [webglAvailable] = useState(isWebGLAvailable);

  return (
    <div role="radiogroup" aria-label="View mode" className="inline-flex rounded border border-gray-300 bg-white text-xs font-medium">
      <button
        type="button"
        role="radio"
        aria-checked={viewMode === 'elevation'}
        onClick={() => onChange('elevation')}
        className={`rounded-l px-2 py-1 ${viewMode === 'elevation' ? 'bg-sky-600 text-white' : 'text-gray-700 hover:bg-gray-50'}`}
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
        className={`rounded-r px-2 py-1 ${
          viewMode === 'scene3d' ? 'bg-sky-600 text-white' : 'text-gray-700 hover:bg-gray-50'
        } ${webglAvailable ? '' : 'cursor-not-allowed opacity-40'}`}
      >
        3-D
      </button>
    </div>
  );
}

export { RackViewToggle };
export type { RackViewToggleProps, ViewMode };
