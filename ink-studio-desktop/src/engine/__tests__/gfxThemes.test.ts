// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BUILT_IN_THEMES,
  clearCustomThemesFromStorage,
  createCustomTheme,
  getTheme,
  listThemes,
  loadCustomThemesFromStorage,
  mergeThemeLibraries,
  saveCustomThemesToStorage,
} from '../gfxThemes';
import { traceGfxShape } from '../gfxDraw';

function mockCtx() {
  const calls: string[] = [];
  const ctx = {
    beginPath: () => calls.push('beginPath'),
    moveTo: () => calls.push('moveTo'),
    lineTo: () => calls.push('lineTo'),
    closePath: () => calls.push('closePath'),
    ellipse: () => calls.push('ellipse'),
    arcTo: () => calls.push('arcTo'),
    arc: () => calls.push('arc'),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

describe('built-in themes', () => {
  it('includes the approved packs', () => {
    const ids = BUILT_IN_THEMES.map((t) => t.id);
    expect(ids).toEqual([
      'ink-dark',
      'parchment',
      'amber-legacy',
      'corporate-blue',
      'neon-cyber',
      'mono-press',
      'sunset',
      'forest',
    ]);
  });

  it('getTheme falls back to ink-dark', () => {
    expect(getTheme('nope').id).toBe('ink-dark');
    expect(getTheme('parchment').name).toBe('Parchment');
  });

  it('listThemes puts built-ins first then custom', () => {
    const custom = createCustomTheme('Mine', { accent: '#FF0000' }, () => 'c1');
    const all = listThemes([custom]);
    expect(all[0].builtIn).toBe(true);
    expect(all[all.length - 1].id).toBe('c1');
  });
});

describe('createCustomTheme', () => {
  it('fills palette defaults from ink-dark', () => {
    const t = createCustomTheme('  ', { accent: '#123456' }, () => 'x');
    expect(t.name).toBe('Custom theme');
    expect(t.builtIn).toBe(false);
    expect(t.palette.accent).toBe('#123456');
    expect(t.palette.radius).toBe(10);
  });
});

describe('custom theme storage', () => {
  beforeEach(() => {
    clearCustomThemesFromStorage();
  });

  it('saves and loads from localStorage', () => {
    const t = createCustomTheme('Persisted', {}, () => 'p1');
    saveCustomThemesToStorage([t, { ...t, id: 'built', builtIn: true }]);
    const loaded = loadCustomThemesFromStorage();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe('p1');
  });

  it('mergeThemeLibraries prefers project themes on id clash', () => {
    const a = createCustomTheme('From storage', { accent: '#111' }, () => 'same');
    const b = createCustomTheme('From project', { accent: '#222' }, () => 'same');
    const merged = mergeThemeLibraries([b], [a]);
    expect(merged).toHaveLength(1);
    expect(merged[0].name).toBe('From project');
  });
});

describe('traceGfxShape', () => {
  const box = { x: 10, y: 20, w: 100, h: 50 };

  it('draws every declared shape without throwing', () => {
    for (const shape of ['rounded-rect', 'pill', 'circle', 'banner', 'notched', 'glass', 'outline', 'stamp'] as const) {
      const { ctx, calls } = mockCtx();
      traceGfxShape(ctx, box, shape, 10);
      expect(calls.length).toBeGreaterThan(0);
      expect(calls[0]).toBe('beginPath');
    }
  });

  it('circle uses ellipse, banner uses polyline', () => {
    const circle = mockCtx();
    traceGfxShape(circle.ctx, box, 'circle', 10);
    expect(circle.calls).toContain('ellipse');

    const banner = mockCtx();
    traceGfxShape(banner.ctx, box, 'banner', 10);
    expect(banner.calls).toContain('lineTo');
    expect(banner.calls).toContain('closePath');
  });
});
