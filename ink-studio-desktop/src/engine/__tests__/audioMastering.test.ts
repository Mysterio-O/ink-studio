import { describe, expect, it } from 'vitest';
import {
  computeBgmDuckingCurve,
  masterChannelsInPlace,
  measureIntegratedLufsFromChannels,
} from '../audioMastering';

function makeSine(freqHz: number, amp: number, durationSec: number, sampleRate = 48000): Float32Array {
  const len = Math.round(durationSec * sampleRate);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

describe('audioMastering (BS.1770-4 LUFS + ducking + limiter)', () => {
  it('normalizes a quiet signal to -14 LUFS within 0.2 LU', () => {
    const ch0 = makeSine(1000, 0.05, 2.0, 48000);
    const ch1 = makeSine(1000, 0.05, 2.0, 48000);

    const before = measureIntegratedLufsFromChannels([ch0, ch1], 48000);
    expect(before.integratedLufs).toBeLessThan(-20);

    const report = masterChannelsInPlace([ch0, ch1], 48000, {
      targetLufs: -14,
      peakCeilingDbfs: -1.5,
    });

    expect(report.appliedGainDb).toBeGreaterThan(5);
    expect(report.outputLufs).toBeCloseTo(-14, 1);
    expect(report.peakDbfs).toBeLessThanOrEqual(-1.45);
  });

  it('clamps spiky transients to the -1.5 dBFS peak ceiling without NaN', () => {
    const ch0 = makeSine(500, 0.2, 1.5, 48000);
    const ch1 = makeSine(500, 0.2, 1.5, 48000);
    // Inject a loud transient spike
    ch0[24000] = 0.99;
    ch1[24000] = -0.99;

    const report = masterChannelsInPlace([ch0, ch1], 48000, {
      targetLufs: -14,
      peakCeilingDbfs: -1.5,
    });

    expect(Number.isFinite(report.outputLufs)).toBe(true);
    expect(report.peakDbfs).toBeLessThanOrEqual(-1.45);
  });

  it('handles pure silence safely without NaN or infinite boost', () => {
    const ch0 = new Float32Array(48000);
    const ch1 = new Float32Array(48000);
    const report = masterChannelsInPlace([ch0, ch1], 48000, { targetLufs: -14 });
    expect(report.inputLufs).toBe(-Infinity);
    expect(report.appliedGainDb).toBe(0);
  });

  it('ducks BGM curve during active speech and recovers during silence', () => {
    const sr = 48000;
    const totalSec = 3.0;
    const vo = new Float32Array(sr * totalSec);
    // Active voice in [0.5s, 1.5s], silent elsewhere
    for (let i = Math.round(0.5 * sr); i < Math.round(1.5 * sr); i++) {
      vo[i] = 0.25 * Math.sin((2 * Math.PI * 220 * i) / sr);
    }

    const fakeVoBuffer = {
      sampleRate: sr,
      numberOfChannels: 1,
      getChannelData: () => vo,
    } as unknown as AudioBuffer;

    const curve = computeBgmDuckingCurve(fakeVoBuffer, 0.2, 10, totalSec, 0.02);
    // At t=0.2s (index 10, silent): full 0.2 base volume
    expect(curve[10]).toBeCloseTo(0.2, 2);
    // At t=1.1s (index 55, inside active voice): ducked by ~ -10 dB (~0.063)
    expect(curve[55]).toBeLessThan(0.09);
    // At t=2.8s (index 140, recovered silence): back near 0.2
    expect(curve[140]).toBeGreaterThan(0.18);
  });
});
