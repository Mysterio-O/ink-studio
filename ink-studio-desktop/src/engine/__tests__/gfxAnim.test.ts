import { describe, expect, it } from 'vitest';
import {
  GFX_CARD_ANIMS,
  GFX_INNER_ANIMS,
  OVERLAY_TYPES,
  type Overlay,
} from '../../types/project';
import {
  computeAnimPreviewSchedule,
  computeCardAnimTransform,
  computeEffectiveAnimWindows,
  computeInnerElementTransform,
  computeInnerElementsState,
  defaultAnimForOverlayType,
  formatCounterRollText,
  formatInnerAnimatedText,
  resolveOverlayAnim,
} from '../gfxAnim';
import { drawGfxOverlays, resolveOverlayPalette } from '../gfxDraw';

function makeMockCanvasCtx() {
  const filledTexts: string[] = [];
  const noop = () => {};
  const ctx = {
    save: noop,
    restore: noop,
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    fillText: (t: string) => filledTexts.push(String(t)),
    strokeText: noop,
    fill: noop,
    stroke: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    arcTo: noop,
    ellipse: noop,
    quadraticCurveTo: noop,
    translate: noop,
    scale: noop,
    rotate: noop,
    transform: noop,
    clip: noop,
    setLineDash: noop,
    measureText: (t: string) => ({ width: String(t).length * 8 }),
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetY: 0,
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'top',
    filter: 'none',
  } as unknown as CanvasRenderingContext2D;
  return { ctx, filledTexts };
}

function sampleOverlay(partial: Partial<Overlay> = {}): Overlay {
  return {
    id: 'GFX-001',
    type: 'stat',
    title: '$725M',
    subtitle: '4 Warehouses Sold',
    badge: '-90.4%',
    position: 'top-left',
    accent: 'gold',
    theme: 'dark',
    clipId: '',
    start: 1,
    duration: 3.5,
    offsetSec: 0,
    enabled: true,
    ...partial,
  };
}

describe('gfxAnim defaults & clamping', () => {
  it('provides smart animation profiles for every overlay card type', () => {
    for (const type of OVERLAY_TYPES) {
      const def = defaultAnimForOverlayType(type);
      expect(GFX_CARD_ANIMS).toContain(def.entry);
      expect(GFX_CARD_ANIMS).toContain(def.exit);
      expect(GFX_INNER_ANIMS).toContain(def.inner);
      expect(def.inDur).toBeGreaterThan(0);
      expect(def.outDur).toBeGreaterThan(0);
    }
    expect(defaultAnimForOverlayType('stat').inner).toBe('counter-roll');
    expect(defaultAnimForOverlayType('chapter').entry).toBe('wipe-left');
    expect(defaultAnimForOverlayType('source').inner).toBe('typewriter');
  });

  it('scales inDur + outDur proportionally on very short cards so phases never overlap', () => {
    const anim = resolveOverlayAnim({
      type: 'stat',
      anim: { entry: 'slide-up', exit: 'fade', inDur: 1.2, outDur: 1.2, stagger: 0.4 },
    });
    const win = computeEffectiveAnimWindows(1.0, anim);
    expect(win.inDur + win.outDur).toBeLessThanOrEqual(0.881);
    expect(win.stagger).toBeLessThan(0.4);
  });
});

describe('card entry & exit transforms across all 13 styles', () => {
  const box = { w: 460, h: 112 };

  it('computes valid entry, settled hold, and exit states for every card style', () => {
    for (const style of GFX_CARD_ANIMS) {
      const anim = resolveOverlayAnim({
        type: 'callout',
        anim: { entry: style, exit: style, inDur: 0.4, outDur: 0.4 },
      });

      const midEntry = computeCardAnimTransform(0.2, 3.0, anim, box);
      const midHold = computeCardAnimTransform(1.5, 3.0, anim, box);
      const midExit = computeCardAnimTransform(2.8, 3.0, anim, box);

      if (style === 'none') {
        expect(midEntry.phase).toBe('hold');
        expect(midExit.phase).toBe('hold');
      } else {
        expect(midEntry.phase).toBe('entry');
        expect(midExit.phase).toBe('exit');
      }

      expect(midHold.phase).toBe('hold');
      expect(midHold.alpha).toBe(1);
      expect(midHold.tx).toBe(0);
      expect(midHold.ty).toBe(0);
      expect(midHold.scaleX).toBe(1);
      expect(midHold.scaleY).toBe(1);
      expect(midHold.clipNorm).toBeNull();
    }
  });

  it('produces spring overshoot on pop-spring entry and clip bounds on wipe-left', () => {
    const popAnim = resolveOverlayAnim({
      type: 'stat',
      anim: { entry: 'pop-spring', inDur: 0.4 },
    });
    const overshoot = computeCardAnimTransform(0.28, 3.0, popAnim, box);
    expect(overshoot.scaleX).toBeGreaterThan(1.0);

    const wipeAnim = resolveOverlayAnim({
      type: 'chapter',
      anim: { entry: 'wipe-left', exit: 'wipe-left', inDur: 0.4, outDur: 0.4 },
    });
    const wipeIn = computeCardAnimTransform(0.2, 3.0, wipeAnim, box);
    expect(wipeIn.clipNorm).not.toBeNull();
    expect(wipeIn.clipNorm!.w).toBeGreaterThan(0);
    expect(wipeIn.clipNorm!.w).toBeLessThan(1);

    const wipeOut = computeCardAnimTransform(2.8, 3.0, wipeAnim, box);
    expect(wipeOut.clipNorm!.x).toBeGreaterThan(0);
  });

  it('is 100% deterministic for glitch-snap at identical timestamps', () => {
    const glitch = resolveOverlayAnim({
      type: 'stat',
      anim: { entry: 'glitch-snap', inDur: 0.4 },
    });
    const a = computeCardAnimTransform(0.15, 3.0, glitch, box);
    const b = computeCardAnimTransform(0.15, 3.0, glitch, box);
    expect(a).toEqual(b);
    expect(a.glitchSlices.length).toBeGreaterThan(0);
  });
});

describe('staggered inner-element animations & exit modes', () => {
  it('staggers Element 1 ahead of Element 2 on entry', () => {
    const anim = resolveOverlayAnim({
      type: 'callout',
      anim: { inner: 'stagger-slide', inDur: 0.4, stagger: 0.16 },
    });
    const st = computeInnerElementsState(0.22, 3.5, anim);
    expect(st.el1P).toBeGreaterThan(st.el2P);
    expect(st.el2P).toBeGreaterThanOrEqual(st.el3P);
  });

  it('honors both reverse-stagger and with-card inner exit modes', () => {
    const reverseAnim = resolveOverlayAnim({
      type: 'callout',
      anim: { inner: 'stagger-slide', innerExit: 'reverse-stagger', outDur: 0.4, stagger: 0.14 },
    });
    const withCardAnim = resolveOverlayAnim({
      type: 'callout',
      anim: { inner: 'stagger-slide', innerExit: 'with-card', outDur: 0.4, stagger: 0.14 },
    });

    const revExit = computeInnerElementsState(3.25, 3.5, reverseAnim);
    // Secondary element exits earlier (smaller progress remaining) than primary element
    expect(revExit.el2P).toBeLessThan(revExit.el1P);

    const cardExit = computeInnerElementsState(3.25, 3.5, withCardAnim);
    expect(cardExit.el1P).toBe(1);
    expect(cardExit.el2P).toBe(1);
  });

  it('formats counter-roll and typewriter text accurately', () => {
    expect(formatCounterRollText('$725M', 0)).toBe('$0M');
    expect(formatCounterRollText('$725M', 1)).toBe('$725M');
    expect(formatCounterRollText('-90.4%', 0)).toBe('-0.0%');
    expect(formatCounterRollText('-90.4%', 1)).toBe('-90.4%');
    expect(formatCounterRollText('1,000+ trees', 1)).toBe('1,000+ trees');

    const mid = formatCounterRollText('$800M', 0.5);
    expect(mid).toMatch(/^\$\d+M$/);
    expect(mid).not.toBe('$0M');
    expect(mid).not.toBe('$800M');

    expect(formatInnerAnimatedText('SOURCE · SEC 10-K', 0, 'typewriter')).toBe('');
    expect(formatInnerAnimatedText('SOURCE · SEC 10-K', 0.5, 'typewriter').length).toBeGreaterThan(0);
    expect(formatInnerAnimatedText('SOURCE · SEC 10-K', 1, 'typewriter')).toBe('SOURCE · SEC 10-K');
  });

  it('computes spatial transforms for each inner animation mode', () => {
    for (const mode of GFX_INNER_ANIMS) {
      const mid = computeInnerElementTransform(0.5, mode, 112, true);
      expect(mid.alpha).toBeGreaterThan(0);
      const settled = computeInnerElementTransform(1, mode, 112, true);
      expect(settled).toEqual({ alpha: 1, ty: 0, scale: 1, wipeRatio: null });
    }
  });
});

describe('drawGfxOverlays & palette integration', () => {
  it('draws settled 100% card while paused & selected even at t === start (elapsed = 0)', () => {
    const ov = sampleOverlay({ start: 5, duration: 3.5, title: '$725M' });
    const { ctx, filledTexts } = makeMockCanvasCtx();

    // Paused & selected right at t = 5.0 (where fade-in elapsed = 0 would previously be invisible)
    drawGfxOverlays(ctx, [ov], true, 5.0, 1920, 1080, {
      selectedId: 'GFX-001',
      isExport: false,
      isPlaying: false,
    });
    expect(filledTexts).toContain('$725M');
  });

  it('renders every overlay card type during playback, export, and animPreview without throwing', () => {
    for (const type of OVERLAY_TYPES) {
      const ov = sampleOverlay({
        id: `GFX-${type}`,
        type,
        anim: { entry: 'glitch-snap', exit: 'drop-zoom', inner: 'stagger-pop' },
      });
      const { ctx } = makeMockCanvasCtx();
      const schedule = computeAnimPreviewSchedule(resolveOverlayAnim(ov));

      drawGfxOverlays(ctx, [ov], true, 1.2, 1920, 1080, { isExport: true });
      drawGfxOverlays(ctx, [ov], true, 0, 1920, 1080, {
        selectedId: ov.id,
        animPreview: {
          overlayId: ov.id,
          elapsedSec: schedule.totalPreviewSec * 0.25,
          virtualDurSec: schedule.virtualCardDuration,
        },
      });
    }
  });

  it('resolveOverlayPalette reflects selected theme, legacy preset accent, and color overrides', () => {
    const neon = resolveOverlayPalette(sampleOverlay({ themeId: 'neon-cyber' }));
    expect(neon.accent).toBe('#22D3EE');
    expect(neon.text).toBe('#F0ABFC');

    const legacyRed = resolveOverlayPalette(sampleOverlay({ accent: 'red', themeId: undefined }));
    expect(legacyRed.accent).toBe('#E74C3C');

    const overridden = resolveOverlayPalette(
      sampleOverlay({ themeId: 'parchment', colors: { accent: '#112233' } }),
    );
    expect(overridden.accent).toBe('#112233');
    expect(overridden.text).toBe('#1E1E1E');
  });
});
