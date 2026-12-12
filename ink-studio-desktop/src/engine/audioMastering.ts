/**
 * Pure TypeScript Broadcast Audio Mastering Engine:
 * - ITU-R BS.1770-4 K-weighted integrated LUFS measurement (-70 LUFS abs + -10 LU rel gates)
 * - Voiceover-triggered BGM auto-ducking curve (attack/release smoothing)
 * - Makeup gain to -14 LUFS target + lookahead/envelope peak ceiling limiter (-1.5 dBFS)
 *
 * Zero external binary dependencies — runs identically in browser, Electron, and Node tests.
 */

export interface LoudnessStats {
  integratedLufs: number;
  samplePeakDbfs: number;
}

export interface MasteringOptions {
  /** Target integrated loudness in LUFS (YouTube standard: -14). */
  targetLufs?: number;
  /** Peak ceiling in dBFS (default: -1.5 dBFS). */
  peakCeilingDbfs?: number;
  /** Maximum positive makeup gain in dB (default: 18 dB). */
  maxBoostDb?: number;
}

export interface MasteringReport {
  inputLufs: number;
  outputLufs: number;
  appliedGainDb: number;
  peakDbfs: number;
}

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function computeKWeightingStages(sampleRate: number): [BiquadCoeffs, BiquadCoeffs] {
  const sr = Math.max(8000, sampleRate);

  // Stage 1: +4 dB high-shelf pre-filter (ITU-R BS.1770-4)
  const f0Shelf = 1681.974450955533;
  const gDb = 3.999843853973347;
  const qShelf = 0.7071752369554196;
  const k1 = Math.tan((Math.PI * f0Shelf) / sr);
  const vh = Math.pow(10, gDb / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  const a0_1 = 1 + k1 / qShelf + k1 * k1;
  const stage1: BiquadCoeffs = {
    b0: (vh + (vb * k1) / qShelf + k1 * k1) / a0_1,
    b1: (2 * (k1 * k1 - vh)) / a0_1,
    b2: (vh - (vb * k1) / qShelf + k1 * k1) / a0_1,
    a1: (2 * (k1 * k1 - 1)) / a0_1,
    a2: (1 - k1 / qShelf + k1 * k1) / a0_1,
  };

  // Stage 2: RLB high-pass weighting filter (ITU-R BS.1770-4)
  const f0Hp = 38.13547087602444;
  const qHp = 0.5003270373238773;
  const k2 = Math.tan((Math.PI * f0Hp) / sr);
  const a0_2 = 1 + k2 / qHp + k2 * k2;
  const stage2: BiquadCoeffs = {
    b0: 1 / a0_2,
    b1: -2 / a0_2,
    b2: 1 / a0_2,
    a1: (2 * (k2 * k2 - 1)) / a0_2,
    a2: (1 - k2 / qHp + k2 * k2) / a0_2,
  };

  return [stage1, stage2];
}

function applyBiquadInPlace(samples: Float32Array, c: BiquadCoeffs): void {
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    samples[i] = y0;
  }
}

/** Measure ITU-R BS.1770-4 integrated LUFS and sample peak dBFS from channel arrays. */
export function measureIntegratedLufsFromChannels(
  channels: readonly Float32Array[],
  sampleRate: number,
): LoudnessStats {
  if (channels.length === 0 || channels[0].length === 0) {
    return { integratedLufs: -Infinity, samplePeakDbfs: -Infinity };
  }

  let peak = 0;
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i]);
      if (a > peak) peak = a;
    }
  }
  const samplePeakDbfs = peak > 1e-12 ? 20 * Math.log10(peak) : -Infinity;

  const [s1, s2] = computeKWeightingStages(sampleRate);
  const filtered: Float32Array[] = [];
  for (let c = 0; c < channels.length; c++) {
    const copy = new Float32Array(channels[c]);
    applyBiquadInPlace(copy, s1);
    applyBiquadInPlace(copy, s2);
    filtered.push(copy);
  }

  const len = filtered[0].length;
  const blockSamples = Math.max(1, Math.round(0.4 * sampleRate));
  const stepSamples = Math.max(1, Math.round(0.1 * sampleRate));

  const blockPowers: number[] = [];
  if (len < blockSamples) {
    let sumEnergy = 0;
    for (let c = 0; c < filtered.length; c++) {
      const ch = filtered[c];
      let chSum = 0;
      for (let i = 0; i < len; i++) chSum += ch[i] * ch[i];
      sumEnergy += chSum / len;
    }
    blockPowers.push(sumEnergy);
  } else {
    for (let start = 0; start + blockSamples <= len; start += stepSamples) {
      let sumEnergy = 0;
      for (let c = 0; c < filtered.length; c++) {
        const ch = filtered[c];
        let chSum = 0;
        for (let i = start; i < start + blockSamples; i++) {
          chSum += ch[i] * ch[i];
        }
        sumEnergy += chSum / blockSamples;
      }
      blockPowers.push(sumEnergy);
    }
  }

  // Absolute gate (-70 LUFS)
  const absGateThresh = Math.pow(10, (-70 + 0.691) / 10);
  let absSum = 0;
  let absCount = 0;
  for (let i = 0; i < blockPowers.length; i++) {
    if (blockPowers[i] > absGateThresh) {
      absSum += blockPowers[i];
      absCount++;
    }
  }
  if (absCount === 0) {
    return { integratedLufs: -Infinity, samplePeakDbfs };
  }

  const ungatedLufs = -0.691 + 10 * Math.log10(absSum / absCount);
  const relGateLufs = ungatedLufs - 10;
  const relGateThresh = Math.pow(10, (relGateLufs + 0.691) / 10);

  let relSum = 0;
  let relCount = 0;
  for (let i = 0; i < blockPowers.length; i++) {
    if (blockPowers[i] > relGateThresh) {
      relSum += blockPowers[i];
      relCount++;
    }
  }
  if (relCount === 0) {
    return { integratedLufs: -Infinity, samplePeakDbfs };
  }

  const integratedLufs = -0.691 + 10 * Math.log10(relSum / relCount);
  return { integratedLufs, samplePeakDbfs };
}

export function measureAudioBufferLoudness(buffer: AudioBuffer): LoudnessStats {
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }
  return measureIntegratedLufsFromChannels(channels, buffer.sampleRate);
}

/**
 * Compute a smooth BGM gain automation curve that ducks BGM whenever voiceover is active.
 */
export function computeBgmDuckingCurve(
  voiceover: AudioBuffer,
  baseVolume: number,
  duckDb: number,
  stopTimeSec: number,
  stepSec = 0.02,
): Float32Array {
  const steps = Math.max(2, Math.ceil(stopTimeSec / stepSec));
  const curve = new Float32Array(steps);
  const sr = voiceover.sampleRate;
  const ch0 = voiceover.getChannelData(0);
  const ch1 = voiceover.numberOfChannels > 1 ? voiceover.getChannelData(1) : null;
  const winSamples = Math.max(1, Math.floor(sr * stepSec));

  const duckLinear = Math.pow(10, -Math.abs(duckDb) / 20);
  const speechThresh = 0.012; // ~ -38.4 dBFS
  const attackCoeff = Math.exp(-stepSec / 0.06);  // ~60ms fast duck down
  const releaseCoeff = Math.exp(-stepSec / 0.32); // ~320ms smooth recovery

  let duckEnvelope = 1.0;
  for (let s = 0; s < steps; s++) {
    const start = s * winSamples;
    const end = Math.min(ch0.length, start + winSamples);
    let sumSq = 0;
    let count = 0;
    if (start < ch0.length) {
      for (let i = start; i < end; i++) {
        const v = ch1 ? 0.5 * (ch0[i] + ch1[i]) : ch0[i];
        sumSq += v * v;
        count++;
      }
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    const targetFactor = rms >= speechThresh ? duckLinear : 1.0;
    const coeff = targetFactor < duckEnvelope ? attackCoeff : releaseCoeff;
    duckEnvelope = targetFactor + coeff * (duckEnvelope - targetFactor);
    curve[s] = baseVolume * duckEnvelope;
  }
  return curve;
}

/**
 * Apply integrated LUFS makeup gain + smooth peak ceiling limiter directly on channel arrays.
 */
export function masterChannelsInPlace(
  channels: Float32Array[],
  sampleRate: number,
  options: MasteringOptions = {},
): MasteringReport {
  const targetLufs = options.targetLufs ?? -14;
  const peakCeilingDbfs = options.peakCeilingDbfs ?? -1.5;
  const maxBoostDb = options.maxBoostDb ?? 18;

  const before = measureIntegratedLufsFromChannels(channels, sampleRate);
  if (!Number.isFinite(before.integratedLufs) || before.integratedLufs <= -70) {
    return {
      inputLufs: before.integratedLufs,
      outputLufs: before.integratedLufs,
      appliedGainDb: 0,
      peakDbfs: before.samplePeakDbfs,
    };
  }

  const rawGainDb = targetLufs - before.integratedLufs;
  const appliedGainDb = Math.max(-24, Math.min(maxBoostDb, rawGainDb));
  const linearGain = Math.pow(10, appliedGainDb / 20);
  const ceiling = Math.pow(10, peakCeilingDbfs / 20);

  // Smooth envelope-following brickwall limiter (prevents digital clipping on transients)
  const attackCoeff = Math.exp(-1 / Math.max(1, sampleRate * 0.001));
  const releaseCoeff = Math.exp(-1 / Math.max(1, sampleRate * 0.06));
  const len = channels[0].length;
  let env = 1.0;

  for (let i = 0; i < len; i++) {
    let maxSample = 0;
    for (let c = 0; c < channels.length; c++) {
      const gained = channels[c][i] * linearGain;
      channels[c][i] = gained;
      const a = Math.abs(gained);
      if (a > maxSample) maxSample = a;
    }

    const neededGain = maxSample > ceiling ? ceiling / maxSample : 1.0;
    const coeff = neededGain < env ? attackCoeff : releaseCoeff;
    env = neededGain + coeff * (env - neededGain);

    if (env < 0.9999 || maxSample > ceiling) {
      const finalScale = Math.min(env, maxSample > ceiling ? ceiling / maxSample : 1.0);
      for (let c = 0; c < channels.length; c++) {
        channels[c][i] *= finalScale;
      }
    }
  }

  const after = measureIntegratedLufsFromChannels(channels, sampleRate);
  return {
    inputLufs: before.integratedLufs,
    outputLufs: after.integratedLufs,
    appliedGainDb,
    peakDbfs: after.samplePeakDbfs,
  };
}

export function masterAudioBufferInPlace(
  buffer: AudioBuffer,
  options: MasteringOptions = {},
): MasteringReport {
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }
  return masterChannelsInPlace(channels, buffer.sampleRate, options);
}
