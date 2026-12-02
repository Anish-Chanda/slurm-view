// The viewer's rack look (GET /api/v1/ui-settings `rackTheme`, set on the
// Settings page), as the handful of style tokens the 2-D view needs. The
// 3-D scene is always a dark room; it only reads `details` (LED strips and
// vents) and `matte` (no metallic sheen).
import type { RackTheme } from '../../../shared/api/v1/ui-settings.ts';

interface RackThemeTokens {
  // Node faces drawn as hardware (vents, handles, LED) or as plain blocks.
  details: boolean;
  // 3-D node material: matte (flat) rather than slightly metallic.
  matte: boolean;
  // Whether the 2-D canvas is dark (text and controls flip to match).
  dark: boolean;
  canvas: string;
  dots: string;
  headerBorder: string;
  title: string;
  muted: string;
  control: string;
  pill: string;
  // The rack itself.
  cabinet: 'hardware' | 'flat' | 'classic';
}

const DEFAULT_RACK_THEME: RackTheme = 'hardware';

const DARK_CHROME = {
  dark: true,
  canvas: 'bg-slate-900',
  dots: 'rgba(148,163,184,0.16)',
  headerBorder: 'border-slate-700',
  title: 'text-slate-100',
  muted: 'text-slate-400',
  control: 'border-slate-600 bg-slate-800/80 text-slate-100 hover:bg-slate-700',
  pill: 'bg-sky-500/20 text-sky-200',
};

const RACK_THEMES: Record<RackTheme, RackThemeTokens> = {
  hardware: { ...DARK_CHROME, details: true, matte: false, cabinet: 'hardware' },
  flat: { ...DARK_CHROME, details: false, matte: true, cabinet: 'flat' },
  light: {
    details: false,
    matte: true,
    dark: false,
    canvas: 'bg-slate-50',
    dots: 'rgba(100,116,139,0.4)',
    headerBorder: 'border-gray-200',
    title: 'text-gray-700',
    muted: 'text-gray-500',
    control: 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50',
    pill: 'bg-sky-50 text-sky-700',
    cabinet: 'classic',
  },
};

const RACK_THEME_LABELS: Record<RackTheme, { label: string; description: string }> = {
  hardware: { label: 'Hardware', description: 'Server faces with vents, handles and a status LED, in a dark room.' },
  flat: { label: 'Flat', description: 'Plain solid blocks in a dark room. The least visual noise.' },
  light: { label: 'Light', description: 'Plain blocks on a light background.' },
};

function rackThemeTokens(theme: RackTheme | undefined): RackThemeTokens {
  return RACK_THEMES[theme ?? DEFAULT_RACK_THEME] ?? RACK_THEMES[DEFAULT_RACK_THEME];
}

export { DEFAULT_RACK_THEME, RACK_THEME_LABELS, RACK_THEMES, rackThemeTokens };
export type { RackThemeTokens };
