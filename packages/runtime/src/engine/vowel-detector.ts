export type VoiceVowel = 'a' | 'i' | 'u' | 'e' | 'o';

export interface VowelDetectorOptions { gain?: number }
export interface VowelAnalysis { level: number; vowel: VoiceVowel | null; confidence: number }
export interface VowelDetector {
  analyze(samples: Float32Array, sampleRate: number): VowelAnalysis;
  reset(): void;
}

const clamp = (x: number, min = 0, max = 1) => Math.min(max, Math.max(min, x));
const WINDOW = 512, ORDER = 10, FIRST_BIN = 125, BIN_HZ = 25, BINS = 135;
const noVowel = (level: number): VowelAnalysis => ({ level, vowel: null, confidence: 0 });

/** Loudness with the same noise gate and gain scale as the microphone controls. */
export function audioLevel(samples: Float32Array, gain = 1): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (const value of samples) sum += value * value;
  const level = (Math.sqrt(sum / samples.length) - 0.008) * clamp(Number.isFinite(gain) ? gain : 0, 0, 10) * 5;
  return Number.isFinite(level) ? clamp(level) : 0;
}

/** Estimates vocal-tract shape from a short, voiced mono frame. */
export function createVowelDetector({ gain = 1 }: VowelDetectorOptions = {}): VowelDetector {
  const signal = new Float64Array(WINDOW);
  const hann = new Float64Array(WINDOW), raw = new Float64Array(WINDOW), emphasized = new Float64Array(WINDOW);
  const autocorrelation = new Float64Array(ORDER + 1), lpc = new Float64Array(ORDER + 1);
  const real = new Float64Array(BINS * ORDER), imaginary = new Float64Array(BINS * ORDER);
  const goertzel = new Float64Array(BINS), envelope = new Float64Array(BINS);
  const power = new Float64Array(BINS + 1);
  let fir = new Float64Array(0), stride = 1, rate = 0, inputRate = 0, windowLength = 0;
  let speakerScale = 0, periodicity = 0, clearPitch = false;

  function prepare(sampleRate: number) {
    inputRate = sampleRate;
    stride = Math.max(1, Math.min(Math.round(sampleRate / 8000), Math.floor(sampleRate / 7200)));
    rate = sampleRate / stride;

    // A Hann-windowed sinc removes frequencies above the decimated Nyquist limit.
    const half = 6 * stride;
    fir = new Float64Array(2 * half + 1);
    const cutoff = 0.43 / stride;
    let weight = 0;
    for (let offset = -half; offset <= half; offset++) {
      const sinc = offset === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * offset) / (Math.PI * offset);
      const tap = sinc * (0.5 + 0.5 * Math.cos(Math.PI * offset / half));
      fir[offset + half] = tap;
      weight += tap;
    }
    for (let i = 0; i < fir.length; i++) fir[i] /= weight;

    for (let bin = 0; bin < BINS; bin++) {
      const angle = 2 * Math.PI * (FIRST_BIN + bin * BIN_HZ) / rate;
      goertzel[bin] = 2 * Math.cos(angle);
      for (let i = 0; i < ORDER; i++) {
        real[bin * ORDER + i] = Math.cos(angle * (i + 1));
        imaginary[bin * ORDER + i] = Math.sin(angle * (i + 1));
      }
    }
  }

  function decimate(samples: Float32Array) {
    const length = Math.min(WINDOW, Math.floor((samples.length - fir.length) / stride) + 1);
    if (length < 105) return 0;
    let mean = 0;
    const start = samples.length - fir.length - (length - 1) * stride;
    for (let i = 0; i < length; i++) {
      let value = 0;
      const offset = start + i * stride;
      for (let tap = 0; tap < fir.length; tap++) value += samples[offset + tap] * fir[tap];
      signal[i] = value;
      mean += value;
    }
    mean /= length;
    for (let i = 0; i < length; i++) signal[i] -= mean;
    return length;
  }

  function estimatePitch(samples: Float64Array, length: number) {
    const minLag = Math.max(2, Math.floor(rate / 425));
    const maxLag = Math.min(Math.floor(rate / 55), Math.floor(length * 0.52));
    let previous = 0, previousPrevious = 0, strongest = 0, lagAtPeak = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let sum = 0, left = 0, right = 0;
      for (let i = lag; i < length; i++) {
        const x = samples[i], y = samples[i - lag];
        sum += x * y; left += x * x; right += y * y;
      }
      const correlation = sum / (Math.sqrt(left * right) || 1);
      if (previous > previousPrevious && previous >= correlation && previous > strongest) {
        strongest = previous;
        const fraction = 0.5 * (previousPrevious - correlation) / (previousPrevious - 2 * previous + correlation);
        lagAtPeak = lag - 1 + fraction;
        if (strongest >= 0.84) break;
      }
      previousPrevious = previous;
      previous = correlation;
    }
    periodicity = strongest;
    return lagAtPeak;
  }

  function voicedPitch(length: number) {
    const lag = estimatePitch(signal, length);
    if (periodicity >= 0.48) return rate / lag;
    // High-frequency microphone noise can dilute periodicity in the full
    // frame. Also check the lower band, where the excitation has most energy.
    let lower = signal[0];
    const mix = 1 - Math.exp(-2 * Math.PI * 680 / rate);
    for (let i = 0; i < length; i++) {
      lower += mix * (signal[i] - lower);
      raw[i] = lower;
    }
    const lowLag = estimatePitch(raw, length);
    if (periodicity < 0.66) return 0;
    return correlationAt(lowLag, length) >= 0.32 ? rate / lowLag : 0;
  }

  function correlationAt(lag: number, length: number) {
    let cross = 0, left = 0, right = 0;
    const offset = Math.ceil(lag), fraction = offset - lag;
    for (let i = offset; i < length; i++) {
      const a = signal[i - offset], b = signal[i - offset + 1];
      const x = signal[i], y = a + (b - a) * fraction;
      cross += x * y; left += x * x; right += y * y;
    }
    return cross / (Math.sqrt(left * right) || 1);
  }

  function estimateEnvelope(length: number) {
    if (windowLength !== length) {
      windowLength = length;
      for (let i = 0; i < length; i++) hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (length - 1));
    }
    let prior = signal[0];
    for (let i = 0; i < length; i++) {
      const value = signal[i];
      raw[i] = value * hann[i];
      emphasized[i] = (value - 0.7 * prior) * hann[i];
      prior = value;
    }
    for (let lag = 0; lag <= ORDER; lag++) {
      let sum = 0;
      for (let i = lag; i < length; i++) sum += emphasized[i] * emphasized[i - lag];
      autocorrelation[lag] = sum;
    }
    lpc.fill(0);
    let residual = autocorrelation[0] * 1.0001;
    if (residual < 1e-9) return false;
    // Levinson-Durbin recursion gives a smooth envelope above the pitch harmonics.
    for (let order = 1; order <= ORDER; order++) {
      let cross = autocorrelation[order];
      for (let i = 1; i < order; i++) cross += lpc[i] * autocorrelation[order - i];
      const reflection = clamp(-cross / residual, -0.999, 0.999);
      for (let i = 1; i * 2 <= order; i++) {
        const j = order - i, left = lpc[i], right = lpc[j];
        lpc[i] = left + reflection * right;
        lpc[j] = right + reflection * left;
      }
      lpc[order] = reflection;
      residual *= 1 - reflection * reflection;
      if (order === 2 && residual < 0.001 * autocorrelation[0]) return false;
    }
    for (let bin = 0; bin < BINS; bin++) {
      let x = 1, y = 0;
      for (let i = 0; i < ORDER; i++) {
        x += lpc[i + 1] * real[bin * ORDER + i];
        y += lpc[i + 1] * imaginary[bin * ORDER + i];
      }
      envelope[bin] = -Math.log(x * x + y * y + 1e-12);
    }
    return true;
  }

  function windowPower(multiplier: number, length: number) {
    let previous = 0, earlier = 0;
    for (let i = 0; i < length; i++) {
      const value = raw[i] + multiplier * previous - earlier;
      earlier = previous;
      previous = value;
    }
    return Math.max(0, previous * previous + earlier * earlier - multiplier * previous * earlier);
  }

  function hasVoicedHarmonics(pitch: number, length: number) {
    const lag = rate / pitch;
    const repeat = correlationAt(lag, length);
    const repeatTwice = correlationAt(2 * lag, length);
    const angle = 2 * Math.PI * pitch / rate;
    let onTotal = 0, offTotal = 0, strongest = 0, runnerUp = 0;
    let below = windowPower(2 * Math.cos(angle * 0.5), length);
    for (let multiple = 1; multiple * pitch < 2900; multiple++) {
      const on = windowPower(2 * Math.cos(angle * multiple), length);
      const above = windowPower(2 * Math.cos(angle * (multiple + 0.5)), length);
      onTotal += on;
      offTotal += 0.5 * (below + above);
      const supported = on - Math.max(below, above);
      if (supported > strongest) { runnerUp = strongest; strongest = supported; }
      else runnerUp = Math.max(runnerUp, supported);
      below = above;
    }
    // A single tone has at most one supported partial. Broadband noise can
    // have peaks, but their energy does not regularly follow the pitch.
    const repeats = repeat >= 0.65 ? repeat >= 0.82 || repeatTwice >= 0.33 : repeat >= 0.52 && repeatTwice >= 0.75;
    clearPitch = onTotal > 2.55 * offTotal && repeats;
    return repeat >= 0.44 && onTotal > 1.35 * offTotal && runnerUp > 0.004 * strongest;
  }

  function measureBands(length: number) {
    for (let bin = 0; bin < BINS; bin++) {
      // Goertzel evaluates the DFT on the un-emphasized window. Averaging the
      // power per bin compares densities without favoring the wider bands.
      power[bin + 1] = power[bin] + windowPower(goertzel[bin], length);
    }
  }

  function density(lo: number, hi: number) {
    const start = Math.max(0, Math.ceil((lo * speakerScale - FIRST_BIN) / BIN_HZ));
    const end = Math.min(BINS, Math.ceil((hi * speakerScale - FIRST_BIN) / BIN_HZ));
    return 10 * Math.log10(Math.max(0, power[end] - power[start]) / Math.max(1, end - start) + 1e-15);
  }

  function resonancePower(lo: number, hi: number) {
    let peak = -Infinity;
    for (let hz = lo + 60; hz <= hi - 60; hz += 30) peak = Math.max(peak, density(hz - 60, hz + 60));
    return peak;
  }

  function classify(level: number): VowelAnalysis {
    let first = 0, secondLow = 0, hasFrontPeak = false;
    for (let bin = 1; bin < BINS - 1; bin++) {
      const left = envelope[bin - 1], center = envelope[bin], right = envelope[bin + 1];
      if (center <= left || center < right) continue;
      const fraction = 0.5 * (left - right) / (left - 2 * center + right);
      const hz = (FIRST_BIN + (bin + fraction) * BIN_HZ) / speakerScale;
      if (!first && hz >= 155 && hz <= 1080) first = hz;
      else if (!secondLow && hz >= Math.max(680, first + 180) && hz <= 1810) secondLow = hz;
      if (hz >= 1700 && hz <= 3300) hasFrontPeak = true;
    }
    const low = density(0, 430);
    const shoulder = density(430, 700) - low;
    const lowMid = density(700, 1050) - low;
    const middle = density(1050, 1550) - low;
    const upper = density(1550, 2150) - low;
    const high = density(2150, 3300) - low;
    const front = resonancePower(1850, 3130) - low;
    const back = resonancePower(730, 1550) - low;
    const frontRise = front - (density(1480, 1800) - low);
    const backLead = back - front;

    // Rough or noisy voiced frames can have a weaker repetition pattern.
    // In those frames require independent evidence of a vocal-tract pair.
    const openPair = first >= 650 && first <= 1050 && secondLow > 1130 && secondLow < 1665 && lowMid > -12;
    const roundedPair = first >= 390 && first < 630 && secondLow >= 690 && secondLow <= 1140 && backLead > 7;
    const midPair = first >= 180 && first < 445 && secondLow >= 1050 &&
      (secondLow < 1670 && middle > lowMid - 1 || secondLow >= 1600 && upper > lowMid + 3 && upper > high + 3);
    const frontPair = hasFrontPeak && first <= 620 && frontRise > 8 && backLead < 0;
    if (!clearPitch && !openPair && !roundedPair && !midPair && !frontPair) return noVowel(level);

    // An open vowel has a high F1 or a broad, strong low-mid resonance.
    if (first >= 645 && lowMid > -15 && (secondLow > 1075 || lowMid > 2 || backLead > 8 && lowMid > shoulder + 3) ||
      lowMid > -12 && backLead > 13 && lowMid > shoulder + 1.5 && (first >= 540 || secondLow > 680 && secondLow < 885 || !first)) {
      return { level, vowel: 'a', confidence: 0.85 };
    }

    // A real second resonance in the mid band takes precedence over a high F3.
    const centralPeak = secondLow >= 1050 && secondLow < 1665 &&
      (middle > Math.max(shoulder - 4, upper + 2) && backLead > -1 || middle > lowMid - 3 && backLead > 2 && frontRise < 7);
    const raisedMid = secondLow >= 1590 && first <= 407 && lowMid < -20 && upper > lowMid + 2 && upper > high + 2 && frontRise < 7;
    const hasMidFormant = centralPeak || raisedMid;
    if (hasMidFormant && first > 0 && first < 445) return { level, vowel: 'u', confidence: 0.82 };

    // A high LPC peak must be backed by a rise in the actual, un-emphasized
    // spectrum above the preceding valley. F3 alone cannot identify "i".
    const risingFront = frontRise >= 5.2 && (front > -28.4 || frontRise > 7.5);
    const closeFront = front > -26.5 && frontRise >= 2.8 && backLead < 2.4 && first > 0 && first <= 300;
    if (hasFrontPeak && (risingFront || closeFront) && backLead < 5 &&
      (first > 0 && first <= 333 && (shoulder < -8.5 || backLead < -13 && frontRise > 16) ||
        first <= 385 && backLead < -15 && frontRise > 13 && lowMid < -11)) {
      return { level, vowel: 'i', confidence: closeFront && !risingFront ? 0.68 : 0.84 };
    }

    if (first >= 350 && first < 650 && secondLow > 0 && secondLow < 1150 && backLead > 4.7 &&
      (shoulder > -10 || lowMid - middle > 5)) return { level, vowel: 'o', confidence: 0.82 };
    const darkMid = first >= 315 && first <= 395 && lowMid < -22 && shoulder < -9 && front < -20 &&
      frontRise < 9.5 && backLead > -7.5;
    if (darkMid) return { level, vowel: 'u', confidence: 0.74 };
    if (hasFrontPeak && first >= 325 && first < 640 && shoulder > -13 && lowMid < shoulder - 3 && backLead < 10.5 &&
      (frontRise > 5 || shoulder - lowMid > 11 && front > -24 || backLead < -1 && front > -10)) {
      return { level, vowel: 'e', confidence: 0.78 };
    }

    // A pair of merged low formants still has a low shoulder and a steep drop
    // after it, even when the next visible LPC peak is far above that shoulder.
    const roundedLow = first >= 340 && (!secondLow || secondLow < 1060 || shoulder > -6) ||
      !first && shoulder > -15 || secondLow > 0 && secondLow < 845 ||
      shoulder > -12 && lowMid - middle > 6.5 && lowMid > -23 && first >= 307;
    if (backLead > 5 && (shoulder > -17 || lowMid > -18) && lowMid - middle > 3.7 && roundedLow) {
      return { level, vowel: 'o', confidence: 0.74 };
    }
    if (first > 0 && first < 451 && shoulder > -17 && (backLead > 4.9 && (back > -26 || secondLow > 0) || secondLow >= 1050 && frontRise < 6)) {
      return { level, vowel: 'u', confidence: 0.7 };
    }
    return noVowel(level);
  }

  return {
    reset() { speakerScale = 0; },
    analyze(samples, sampleRate) {
      const level = audioLevel(samples, gain);
      if (!(level > 0.025) || !Number.isFinite(sampleRate) || sampleRate < 8000) return noVowel(level);
      if (inputRate !== sampleRate) prepare(sampleRate);
      const length = decimate(samples);
      if (!length) return noVowel(level);
      const pitch = voicedPitch(length);
      if (!pitch || !estimateEnvelope(length) || !hasVoicedHarmonics(pitch, length)) return noVowel(level);
      const scale = clamp(1 + (pitch - 145) * 0.00085, 0.93, 1.12);
      speakerScale = speakerScale ? speakerScale + 0.06 * (scale - speakerScale) : scale;
      measureBands(length);
      return classify(level);
    },
  };
}
