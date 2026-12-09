/**
 * GFX theme system — prebuilt packs + custom themes.
 * Custom themes can be stored in the project (portable) and/or localStorage (workspace).
 */

export const GFX_SHAPES = [
  'rounded-rect',
  'pill',
  'circle',
  'banner',
  'notched',
  'glass',
  'outline',
  'stamp',
] as const;
export type GfxShape = (typeof GFX_SHAPES)[number];

export interface ThemePalette {
  bg: string;
  text: string;
  accent: string;
  border: string;
  muted: string;
  font: string;
  radius: number;
}

export interface GfxTheme {
  id: string;
  name: string;
  builtIn: boolean;
  palette: ThemePalette;
}

function p(
  bg: string,
  text: string,
  accent: string,
  border: string,
  muted: string,
  font = 'Inter',
  radius = 10,
): ThemePalette {
  return { bg, text, accent, border, muted, font, radius };
}

export const BUILT_IN_THEMES: GfxTheme[] = [
  {
    id: 'ink-dark',
    name: 'Ink Dark',
    builtIn: true,
    palette: p('rgba(20, 23, 26, 0.90)', '#F5F3EE', '#E8B949', 'rgba(255,255,255,0.14)', '#A1A8B3', 'Inter', 10),
  },
  {
    id: 'parchment',
    name: 'Parchment',
    builtIn: true,
    palette: p('rgba(245, 238, 219, 0.95)', '#1E1E1E', '#B45309', 'rgba(30,30,30,0.22)', '#57534E', 'Georgia', 6),
  },
  {
    id: 'amber-legacy',
    name: 'Amber Legacy',
    builtIn: true,
    palette: p('rgba(28, 18, 8, 0.92)', '#FEF3C7', '#F59E0B', 'rgba(245,158,11,0.4)', '#FCD34D', 'Inter', 12),
  },
  {
    id: 'corporate-blue',
    name: 'Corporate Blue',
    builtIn: true,
    palette: p('rgba(15, 23, 42, 0.92)', '#F8FAFC', '#38BDF8', 'rgba(56,189,248,0.35)', '#94A3B8', 'Inter', 8),
  },
  {
    id: 'neon-cyber',
    name: 'Neon Cyber',
    builtIn: true,
    palette: p('rgba(20, 10, 40, 0.90)', '#F0ABFC', '#22D3EE', 'rgba(34,211,238,0.45)', '#C4B5FD', 'Orbitron', 4),
  },
  {
    id: 'mono-press',
    name: 'Mono Press',
    builtIn: true,
    palette: p('rgba(10, 10, 10, 0.92)', '#FAFAFA', '#FFFFFF', 'rgba(255,255,255,0.35)', '#A3A3A3', 'Georgia', 0),
  },
  {
    id: 'sunset',
    name: 'Sunset',
    builtIn: true,
    palette: p('rgba(40, 12, 20, 0.90)', '#FFE4E6', '#FB7185', 'rgba(251,113,133,0.4)', '#FDA4AF', 'Inter', 14),
  },
  {
    id: 'forest',
    name: 'Forest',
    builtIn: true,
    palette: p('rgba(12, 28, 18, 0.92)', '#ECFDF5', '#34D399', 'rgba(52,211,153,0.35)', '#A7F3D0', 'Inter', 10),
  },
];

export function getTheme(id: string, customThemes: GfxTheme[] = []): GfxTheme {
  return (
    customThemes.find((t) => t.id === id) ||
    BUILT_IN_THEMES.find((t) => t.id === id) ||
    BUILT_IN_THEMES[0]
  );
}

export function listThemes(customThemes: GfxTheme[] = []): GfxTheme[] {
  return [...BUILT_IN_THEMES, ...customThemes];
}

/** Create a custom theme with a unique id. */
export function createCustomTheme(
  name: string,
  palette: Partial<ThemePalette>,
  idFactory: () => string = () => `theme-${Math.random().toString(36).slice(2, 9)}`,
): GfxTheme {
  const base = BUILT_IN_THEMES[0].palette;
  return {
    id: idFactory(),
    name: name.trim() || 'Custom theme',
    builtIn: false,
    palette: {
      bg: palette.bg ?? base.bg,
      text: palette.text ?? base.text,
      accent: palette.accent ?? base.accent,
      border: palette.border ?? base.border,
      muted: palette.muted ?? base.muted,
      font: palette.font ?? base.font,
      radius: palette.radius ?? base.radius,
    },
  };
}

// ---------------------------------------------------------------------------
// localStorage library (workspace-wide custom themes)
// ---------------------------------------------------------------------------

const THEMES_STORAGE = 'ink-studio:custom-themes';

export function saveCustomThemesToStorage(themes: GfxTheme[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(THEMES_STORAGE, JSON.stringify(themes.filter((t) => !t.builtIn)));
  } catch {
    /* quota */
  }
}

export function loadCustomThemesFromStorage(): GfxTheme[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(THEMES_STORAGE);
    if (!raw) return [];
    const arr = JSON.parse(raw) as GfxTheme[];
    return Array.isArray(arr) ? arr.filter((t) => t && t.id && t.palette) : [];
  } catch {
    return [];
  }
}

export function clearCustomThemesFromStorage(): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(THEMES_STORAGE);
}

/** Merge project-embedded themes with localStorage library (project wins on id clash). */
export function mergeThemeLibraries(projectThemes: GfxTheme[], storageThemes: GfxTheme[]): GfxTheme[] {
  const byId = new Map<string, GfxTheme>();
  for (const t of storageThemes) byId.set(t.id, t);
  for (const t of projectThemes) byId.set(t.id, t);
  return [...byId.values()];
}
