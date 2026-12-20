// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../App';
import { __clearHistory, useEditorStore } from '../../state/store';

afterEach(() => {
  cleanup();
});

beforeAll(() => {
  // jsdom has no canvas implementation — stub a full 2d context for PreviewEngine + render.ts
  HTMLCanvasElement.prototype.getContext = function getContext() {
    const noop = () => {};
    return {
      save: noop,
      restore: noop,
      clearRect: noop,
      fillRect: noop,
      strokeRect: noop,
      fillText: noop,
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
      clip: noop,
      setLineDash: noop,
      drawImage: noop,
      measureText: (t: string) => ({ width: String(t).length * 8 }),
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
      roundRect: noop,
      shadowColor: '',
      shadowBlur: 0,
      shadowOffsetY: 0,
      globalAlpha: 1,
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      miterLimit: 10,
      lineDashOffset: 0,
      font: '',
      textAlign: 'left',
      textBaseline: 'top',
    } as unknown as CanvasRenderingContext2D;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

describe('App shell', () => {
  beforeEach(() => {
    __clearHistory();
    useEditorStore.setState({
      clips: [],
      sfxCues: [],
      overlays: [],
      episodeId: '',
      episodeTitle: '',
      totalDuration: 0,
      currentTime: 0,
      isPlaying: false,
      clipSearch: '',
      clipFilter: 'all',
      activeTab: 'clips',
    });
  });

  it('seeds the IE0002 preset and shows clip rows virtually', () => {
    render(<App />);
    // preset has 110 clips; virtualization should not render all of them
    const rows = screen.getAllByTestId('clip-row');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThan(110);
    expect(useEditorStore.getState().clips).toHaveLength(110);
    // first clip from the documentary preset
    expect(rows[0].getAttribute('data-clip-id')).toBe('VID-001');
  });

  it('switches tabs and shows panel chrome', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /SFX/i }));
    expect(screen.getByRole('heading', { name: /SFX cues/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add at playhead/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /GFX/i }));
    expect(screen.getByRole('heading', { name: /Motion graphics/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Effects/i }));
    expect(screen.getByRole('heading', { name: /Motion & Transitions/i })).toBeInTheDocument();
  });

  it('filters the virtualized clip list', async () => {
    const user = userEvent.setup();
    render(<App />);

    const search = screen.getByLabelText('Search clips');
    await user.type(search, 'WAKE UP');
    // matching label text on VID-001
    const rows = screen.getAllByTestId('clip-row');
    expect(rows.length).toBeLessThan(20);
    expect(rows[0].getAttribute('data-clip-id')).toBe('VID-001');

    await user.clear(search);
    await user.selectOptions(screen.getByLabelText('Filter clip type'), 'vid');
    const vidRows = screen.getAllByTestId('clip-row');
    expect(vidRows.every((r) => r.getAttribute('data-clip-id')?.startsWith('VID-'))).toBe(true);
  });

  it('toggles aspect ratio from the header', async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(useEditorStore.getState().aspectRatio).toBe('16:9');
    await user.click(screen.getByRole('button', { name: '9:16' }));
    expect(useEditorStore.getState().aspectRatio).toBe('9:16');
  });

  it('undo/redo buttons reflect history after a clip edit', async () => {
    const user = userEvent.setup();
    render(<App />);

    // loadProject itself is undoable — reset so we can assert the empty-history affordance
    act(() => {
      __clearHistory();
      useEditorStore.setState({ undoCount: 0, redoCount: 0 });
    });

    const undoBtn = screen.getByRole('button', { name: /Undo/i });
    expect(undoBtn).toBeDisabled();

    const rows = screen.getAllByTestId('clip-row');
    const firstMotion = within(rows[0]).getByLabelText(/Motion for/);
    await user.selectOptions(firstMotion, 'pan-left');
    expect(useEditorStore.getState().clips[0].motion).toBe('pan-left');

    expect(undoBtn).toBeEnabled();
    await user.click(undoBtn);
    expect(useEditorStore.getState().clips[0].motion).toBe('zoom-in');

    const redoBtn = screen.getByRole('button', { name: /Redo/i });
    await user.click(redoBtn);
    expect(useEditorStore.getState().clips[0].motion).toBe('pan-left');
  });

  it('adds an SFX cue at the playhead', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /SFX/i }));
    await user.click(screen.getByRole('button', { name: /Add at playhead/i }));
    expect(screen.getByTestId('sfx-row')).toBeInTheDocument();
    expect(useEditorStore.getState().sfxCues).toHaveLength(1);
  });

  it('changes GFX card type, syncs theme colors to color pickers, and configures entry/exit/inner animations', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /GFX/i }));
    await user.click(screen.getByRole('button', { name: /Add at playhead/i }));

    // Inspector exposes Card Type & Shape directly while list row stays rendered
    const typeSelect = screen.getByLabelText('Overlay card type') as HTMLSelectElement;
    expect(typeSelect.value).toBe('stat');
    await user.selectOptions(typeSelect, 'chapter');
    expect(useEditorStore.getState().overlays[0].type).toBe('chapter');
    expect(useEditorStore.getState().overlays[0].position).toBe('center');

    // Selecting a theme updates the Accent, Text, and Background color inputs to that theme's palette
    const themeSelect = screen.getByLabelText('Overlay theme');
    await user.selectOptions(themeSelect, 'neon-cyber');

    const accentInput = screen.getByLabelText('Overlay accent color') as HTMLInputElement;
    const textInput = screen.getByLabelText('Overlay text color') as HTMLInputElement;
    const bgInput = screen.getByLabelText('Overlay background color') as HTMLInputElement;
    expect(accentInput.value.toLowerCase()).toBe('#22d3ee');
    expect(textInput.value.toLowerCase()).toBe('#f0abfc');
    expect(bgInput.value.toLowerCase()).toBe('#140a28');

    // Switching to Parchment updates all three color inputs immediately
    await user.selectOptions(themeSelect, 'parchment');
    expect(accentInput.value.toLowerCase()).toBe('#b45309');
    expect(textInput.value.toLowerCase()).toBe('#1e1e1e');
    expect(bgInput.value.toLowerCase()).toBe('#f5eedb');

    // Configuring entry, exit, inner animation, and inner exit behavior
    await user.selectOptions(screen.getByLabelText('Overlay entry animation'), 'drop-zoom');
    await user.selectOptions(screen.getByLabelText('Overlay exit animation'), 'glitch-snap');
    await user.selectOptions(screen.getByLabelText('Overlay inner animation'), 'typewriter');
    await user.selectOptions(screen.getByLabelText('Overlay inner exit mode'), 'with-card');

    const anim = useEditorStore.getState().overlays[0].anim;
    expect(anim).toMatchObject({
      entry: 'drop-zoom',
      exit: 'glitch-snap',
      inner: 'typewriter',
      innerExit: 'with-card',
    });
  });
});
