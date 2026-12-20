//! Mono speech analysis matching the web runtime's LPC and harmonic classifier.
use serde::{Deserialize, Serialize};
use std::f64::consts::{PI, TAU};
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VoiceVowel {
    A,
    I,
    U,
    E,
    O,
}
impl VoiceVowel {
    pub(super) fn kana(self) -> super::kana::Vowel {
        use super::kana::Vowel;
        [Vowel::A, Vowel::I, Vowel::U, Vowel::E, Vowel::O][self as usize]
    }
}
#[derive(Debug, Deserialize, Serialize)]
pub struct VowelAnalysis {
    pub level: f64,
    pub vowel: Option<VoiceVowel>,
    pub confidence: f64,
}
pub fn audio_level(samples: &[f32], gain: f64) -> f64 {
    let rms =
        (samples.iter().map(|&x| f64::from(x).powi(2)).sum::<f64>() / samples.len() as f64).sqrt();
    if rms.is_finite() && gain.is_finite() {
        ((rms - 0.008) * gain.clamp(0., 10.) * 5.).clamp(0., 1.)
    } else {
        0.
    }
}
pub struct VowelDetector {
    gain: f64,
    scale: f64,
}
impl Default for VowelDetector {
    fn default() -> Self {
        Self::new(1.)
    }
}
fn correlation(pairs: impl Iterator<Item = (f64, f64)>) -> f64 {
    let (mut xy, mut xx, mut yy) = (0., 0., 0.);
    for (x, y) in pairs {
        xy += x * y;
        xx += x * x;
        yy += y * y
    }
    if xx * yy == 0. {
        0.
    } else {
        xy / (xx * yy).sqrt()
    }
}
fn lag_at_peak(x: &[f64], rate: f64) -> (f64, f64) {
    let (mut a, mut b, mut best, mut peak) = (0., 0., 0., 0.);
    for lag in ((rate / 425.) as usize).max(2)..=((rate / 55.) as usize).min(x.len() * 52 / 100) {
        let c = correlation(x[lag..].iter().zip(x).map(|(&i, &j)| (i, j)));
        if b > a && b >= c && b > best {
            best = b;
            peak = (lag - 1) as f64 + 0.5 * (a - c) / (a - 2. * b + c);
            if best >= 0.84 {
                break;
            }
        }
        a = b;
        b = c;
    }
    (peak, best)
}
fn envelope(x: &[f64], rate: f64) -> Option<[f64; 135]> {
    let ac: [f64; 11] = std::array::from_fn(|lag| x[lag..].iter().zip(x).map(|(a, b)| a * b).sum());
    let mut residual = ac[0] * 1.0001;
    if residual < 1e-9 {
        return None;
    }
    let mut lpc = [0.; 11];
    for n in 1..=10 {
        let mut cross = ac[n];
        for i in 1..n {
            cross += lpc[i] * ac[n - i]
        }
        let r = (-cross / residual).clamp(-0.999, 0.999);
        let old = lpc;
        for i in 1..n {
            lpc[i] += r * old[n - i]
        }
        lpc[n] = r;
        residual *= 1. - r * r;
        if n == 2 && residual < 0.001 * ac[0] {
            return None;
        }
    }
    Some(std::array::from_fn(|bin| {
        let angle = TAU * (125 + 25 * bin) as f64 / rate;
        let (mut x, mut y) = (1., 0.);
        for (i, c) in lpc.iter().enumerate().skip(1) {
            let (s, t) = (angle * i as f64).sin_cos();
            x += c * t;
            y += c * s
        }
        -(x * x + y * y + 1e-12).ln()
    }))
}
impl VowelDetector {
    pub fn new(gain: f64) -> Self {
        Self { gain, scale: 0. }
    }
    pub fn reset(&mut self) {
        self.scale = 0.
    }
    pub fn analyze(&mut self, samples: &[f32], sample_rate: u32) -> VowelAnalysis {
        let level = audio_level(samples, self.gain);
        let none = VowelAnalysis {
            level,
            vowel: None,
            confidence: 0.,
        };
        if level <= 0.025 || sample_rate < 8000 {
            return none;
        }
        let stride =
            ((sample_rate as f64 / 8000.).round() as usize).min(sample_rate as usize / 7200);
        let rate = sample_rate as f64 / stride as f64;
        // One output per stride with a 12-stride FIR history.
        let n = samples.len().div_ceil(stride).saturating_sub(12).min(512);
        if n < 105 {
            return none;
        }
        let half = 6 * stride as i32;
        let cutoff = 0.43 / stride as f64;
        let mut fir: Vec<_> = (-half..=half)
            .map(|i| {
                let t = PI * i as f64;
                let sinc = if i == 0 {
                    2. * cutoff
                } else {
                    (2. * cutoff * t).sin() / t
                };
                sinc * (0.5 + 0.5 * (t / half as f64).cos())
            })
            .collect();
        let sum: f64 = fir.iter().sum();
        for v in &mut fir {
            *v /= sum
        }
        let start = samples.len() - fir.len() - (n - 1) * stride;
        let mut x: Vec<f64> = samples[start..]
            .windows(fir.len())
            .step_by(stride)
            .map(|w| w.iter().zip(&fir).map(|(&s, t)| s as f64 * t).sum())
            .collect();
        let mean = x.iter().sum::<f64>() / n as f64;
        for v in &mut x {
            *v -= mean
        }
        let repeat = |lag: f64| {
            let off = lag.ceil() as usize;
            correlation((off..n).map(|i| {
                let j = i - off;
                (x[i], x[j] + (x[j + 1] - x[j]) * (off as f64 - lag))
            }))
        };
        let (lag, strength) = lag_at_peak(&x, rate);
        let lag = if strength >= 0.48 {
            lag
        } else {
            let mut lower = x[0];
            let mix = 1. - (-TAU * 680. / rate).exp();
            let low: Vec<_> = x
                .iter()
                .map(|v| {
                    lower += mix * (v - lower);
                    lower
                })
                .collect();
            let (l, s) = lag_at_peak(&low, rate);
            if s < 0.66 || repeat(l) < 0.32 {
                return none;
            }
            l
        };
        let pitch = rate / lag;
        let mut raw = vec![0.; n];
        let mut emph = vec![0.; n];
        for i in 0..n {
            let h = 0.5 - 0.5 * (TAU * i as f64 / (n - 1) as f64).cos();
            raw[i] = h * x[i];
            emph[i] = h * (x[i] - 0.7 * x[i.saturating_sub(1)])
        }
        let Some(env) = envelope(&emph, rate) else {
            return none;
        };
        let power = |hz: f64| {
            let k = 2. * (TAU * hz / rate).cos();
            let (mut a, mut b) = (0., 0.);
            for v in &raw {
                (a, b) = (b, v + k * b - a)
            }
            (b * b + a * a - k * b * a).max(0.)
        };
        let (mut on, mut off, mut first, mut second) = (0., 0., 0., 0_f64);
        let mut below = power(pitch * 0.5);
        for i in 1.. {
            let hz = i as f64 * pitch;
            if hz >= 2900. {
                break;
            }
            let p = power(hz);
            let above = power(hz + pitch * 0.5);
            on += p;
            off += 0.5 * (below + above);
            let diff = p - below.max(above);
            if diff > first {
                second = first;
                first = diff
            } else {
                second = second.max(diff)
            }
            below = above;
        }
        let r = repeat(lag);
        let twice = repeat(2. * lag);
        if r < 0.44 || on <= 1.35 * off || second <= 0.004 * first {
            return none;
        }
        let clear = on > 2.55 * off
            && if r >= 0.65 {
                r >= 0.82 || twice >= 0.33
            } else {
                r >= 0.52 && twice >= 0.75
            };
        let scale = (1. + (pitch - 145.) * 0.00085).clamp(0.93, 1.12);
        self.scale = if self.scale == 0. {
            scale
        } else {
            self.scale + 0.06 * (scale - self.scale)
        };
        let mut sums = [0.; 136];
        for i in 0..135 {
            sums[i + 1] = sums[i] + power((125 + 25 * i) as f64)
        }
        classify(level, self.scale, clear, env, sums)
    }
}
#[allow(clippy::manual_range_contains)]
fn classify(
    level: f64,
    scale: f64,
    clear_pitch: bool,
    envelope: [f64; 135],
    sums: [f64; 136],
) -> VowelAnalysis {
    let no_vowel = |level| VowelAnalysis {
        level,
        vowel: None,
        confidence: 0.,
    };
    let density = |lo: i32, hi: i32| {
        let index = |v: i32| (((v as f64 * scale - 125.) / 25.).ceil() as usize).min(135);
        let (a, b) = (index(lo), index(hi));
        10. * ((sums[b] - sums[a]) / (b - a).max(1) as f64 + 1e-15).log10()
    };
    let resonance_power = |lo: i32, hi: i32| {
        (lo + 60..=hi - 60)
            .step_by(30)
            .map(|hz| density(hz - 60, hz + 60))
            .fold(f64::NEG_INFINITY, f64::max)
    };
    let (mut first, mut second_low, mut has_front_peak) = (0., 0., false);
    for bin in 1..134 {
        let [left, center, right] = [envelope[bin - 1], envelope[bin], envelope[bin + 1]];
        if center <= left || center < right {
            continue;
        }
        let hz = (125. + (bin as f64 + 0.5 * (left - right) / (left - 2. * center + right)) * 25.)
            / scale;
        if first == 0. && hz >= 155. && hz <= 1080. {
            first = hz
        } else if second_low == 0. && hz >= 680_f64.max(first + 180.) && hz <= 1810. {
            second_low = hz
        }
        has_front_peak |= hz >= 1700. && hz <= 3300.;
    }
    let low = density(0, 430);
    let shoulder = density(430, 700) - low;
    let low_mid = density(700, 1050) - low;
    let middle = density(1050, 1550) - low;
    let upper = density(1550, 2150) - low;
    let high = density(2150, 3300) - low;
    let front = resonance_power(1850, 3130) - low;
    let back = resonance_power(730, 1550) - low;
    let front_rise = front - (density(1480, 1800) - low);
    let back_lead = back - front;

    // _rough or noisy voiced frames can have a weaker repetition pattern.
    // _in those frames require independent evidence of a vocal-tract pair.
    let open_pair = first >= 650.0
        && first <= 1050.0
        && second_low > 1130.0
        && second_low < 1665.0
        && low_mid > -12.0;
    let rounded_pair = first >= 390.0
        && first < 630.0
        && second_low >= 690.0
        && second_low <= 1140.0
        && back_lead > 7.0;
    let mid_pair = first >= 180.0
        && first < 445.0
        && second_low >= 1050.0
        && (second_low < 1670.0 && middle > low_mid - 1.0
            || second_low >= 1600.0 && upper > low_mid + 3.0 && upper > high + 3.0);
    let front_pair = has_front_peak && first <= 620.0 && front_rise > 8.0 && back_lead < 0.0;
    if !clear_pitch && !open_pair && !rounded_pair && !mid_pair && !front_pair {
        return no_vowel(level);
    }

    // _an open vowel has a high _f1 or a broad, strong low-mid resonance.
    if first >= 645.0
        && low_mid > -15.0
        && (second_low > 1075.0 || low_mid > 2.0 || back_lead > 8.0 && low_mid > shoulder + 3.0)
        || low_mid > -12.0
            && back_lead > 13.0
            && low_mid > shoulder + 1.5
            && (first >= 540.0 || second_low > 680.0 && second_low < 885.0 || first == 0.0)
    {
        return VowelAnalysis {
            level,
            vowel: Some(VoiceVowel::A),
            confidence: 0.85,
        };
    }

    // _a real second resonance in the mid band takes precedence over a high _f3.
    let central_peak = second_low >= 1050.0
        && second_low < 1665.0
        && (middle > (shoulder - 4.0).max(upper + 2.0) && back_lead > -1.0
            || middle > low_mid - 3.0 && back_lead > 2.0 && front_rise < 7.0);
    let raised_mid = second_low >= 1590.0
        && first <= 407.0
        && low_mid < -20.0
        && upper > low_mid + 2.0
        && upper > high + 2.0
        && front_rise < 7.0;
    let has_mid_formant = central_peak || raised_mid;
    if has_mid_formant && first > 0.0 && first < 445.0 {
        return VowelAnalysis {
            level,
            vowel: Some(VoiceVowel::U),
            confidence: 0.82,
        };
    }

    // _a high _l_p_c peak must be backed by a rise in the actual, un-emphasized
    // spectrum above the preceding valley. _f3 alone cannot identify "i".
    let rising_front = front_rise >= 5.2 && (front > -28.4 || front_rise > 7.5);
    let close_front =
        front > -26.5 && front_rise >= 2.8 && back_lead < 2.4 && first > 0.0 && first <= 300.0;
    if has_front_peak
        && (rising_front || close_front)
        && back_lead < 5.0
        && (first > 0.0
            && first <= 333.0
            && (shoulder < -8.5 || back_lead < -13.0 && front_rise > 16.0)
            || first <= 385.0 && back_lead < -15.0 && front_rise > 13.0 && low_mid < -11.0)
    {
        return VowelAnalysis {
            level,
            vowel: Some(VoiceVowel::I),
            confidence: if close_front && !rising_front {
                0.68
            } else {
                0.84
            },
        };
    }

    if first >= 350.0
        && first < 650.0
        && second_low > 0.0
        && second_low < 1150.0
        && back_lead > 4.7
        && (shoulder > -10.0 || low_mid - middle > 5.0)
    {
        return VowelAnalysis {
            level,
            vowel: Some(VoiceVowel::O),
            confidence: 0.82,
        };
    }
    let dark_mid = first >= 315.0
        && first <= 395.0
        && low_mid < -22.0
        && shoulder < -9.0
        && front < -20.0
        && front_rise < 9.5
        && back_lead > -7.5;
    if dark_mid {
        return VowelAnalysis {
            level,
            vowel: Some(VoiceVowel::U),
            confidence: 0.74,
        };
    }
    if has_front_peak
        && first >= 325.0
        && first < 640.0
        && shoulder > -13.0
        && low_mid < shoulder - 3.0
        && back_lead < 10.5
        && (front_rise > 5.0
            || shoulder - low_mid > 11.0 && front > -24.0
            || back_lead < -1.0 && front > -10.0)
    {
        return VowelAnalysis {
            level,
            vowel: Some(VoiceVowel::E),
            confidence: 0.78,
        };
    }

    // _a pair of merged low formants still has a low shoulder and a steep drop
    // after it, even when the next visible _l_p_c peak is far above that shoulder.
    let rounded_low = first >= 340.0
        && (second_low == 0.0 || second_low < 1060.0 || shoulder > -6.0)
        || first == 0.0 && shoulder > -15.0
        || second_low > 0.0 && second_low < 845.0
        || shoulder > -12.0 && low_mid - middle > 6.5 && low_mid > -23.0 && first >= 307.0;
    if back_lead > 5.0
        && (shoulder > -17.0 || low_mid > -18.0)
        && low_mid - middle > 3.7
        && rounded_low
    {
        return VowelAnalysis {
            level,
            vowel: Some(VoiceVowel::O),
            confidence: 0.74,
        };
    }
    if first > 0.0
        && first < 451.0
        && shoulder > -17.0
        && (back_lead > 4.9 && (back > -26.0 || second_low > 0.0)
            || second_low >= 1050.0 && front_rise < 6.0)
    {
        return VowelAnalysis {
            level,
            vowel: Some(VoiceVowel::U),
            confidence: 0.7,
        };
    }
    no_vowel(level)
}
#[test]
fn web_signals() {
    let mut detector = VowelDetector::default();
    assert_eq!(detector.analyze(&[0.; 512], 8000).vowel, None);
    if !std::path::Path::new("../../target/conformance/vowels.json").exists()
        && std::env::var_os("CI").is_none()
    {
        eprintln!("Generate conformance data to compare vowel signals");
        return;
    }
    let cases: Vec<(u32, Vec<f32>, VowelAnalysis)> = serde_json::from_str(
        &std::fs::read_to_string("../../target/conformance/vowels.json").unwrap(),
    )
    .unwrap();
    for (rate, x, expected) in cases {
        let result = detector.analyze(&x, rate);
        assert_eq!(result.vowel, expected.vowel);
        assert_eq!(result.confidence, expected.confidence);
        assert!((result.level - expected.level).abs() < 1e-7);
    }
}
