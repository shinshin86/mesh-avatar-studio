//! Shared local audio decoding and sample-clock lip sync.
use anyhow::{bail, ensure, Context, Result};
use mesh_avatar_core::{
    engine::vowel_detector::{audio_level, VowelDetector},
    Avatar,
};
use std::{path::Path, process::Command};

pub struct Audio {
    pub samples: Vec<f32>,
    pub rate: u32,
}
pub const INSTALL: &str =
    "Install FFmpeg and add it to PATH, or use WAV input and --raw -o - with an external encoder";
impl Audio {
    pub fn open(path: &Path) -> Result<Self> {
        let path = path
            .canonicalize()
            .with_context(|| format!("cannot open {}", path.display()))?;
        ensure!(path.is_file(), "expected local audio file");
        if path
            .extension()
            .is_some_and(|x| x.eq_ignore_ascii_case("wav"))
        {
            return Self::wav(&std::fs::read(path)?);
        }
        let output = Command::new("ffmpeg")
            .args([
                "-nostdin",
                "-v",
                "error",
                "-protocol_whitelist",
                "file,pipe",
                "-i",
            ])
            .arg(path)
            .args(["-vn", "-ac", "1", "-ar", "48000", "-f", "f32le", "pipe:1"])
            .output()
            .context(INSTALL)?;
        ensure!(
            output.status.success(),
            "FFmpeg decode: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        let samples = output
            .stdout
            .as_chunks::<4>()
            .0
            .iter()
            .map(|v| f32::from_le_bytes(*v))
            .collect();
        Self::new(samples, 48000)
    }
    fn new(samples: Vec<f32>, rate: u32) -> Result<Self> {
        ensure!(
            !samples.is_empty() && samples.iter().all(|s| s.is_finite()),
            "empty or invalid audio"
        );
        Ok(Self { samples, rate })
    }
    fn wav(bytes: &[u8]) -> Result<Self> {
        ensure!(
            bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WAVE"),
            "invalid WAV"
        );
        let u16le = |v: &[u8]| u16::from_le_bytes(v[..2].try_into().unwrap());
        let u32le = |v: &[u8]| u32::from_le_bytes(v[..4].try_into().unwrap());
        let (mut fmt, mut data) = (None, None);
        let mut rest = &bytes[12..];
        while rest.len() >= 8 {
            let size = u32le(&rest[4..]) as usize;
            let chunk = rest[8..].get(..size).context("truncated WAV chunk")?;
            match &rest[..4] {
                b"fmt " => fmt = Some(chunk),
                b"data" => data = Some(chunk),
                _ => {}
            }
            rest = rest[8..].get(size + (size % 2)..).unwrap_or_default();
        }
        let fmt = fmt.filter(|v| v.len() >= 16).context("missing WAV fmt")?;
        let data = data.context("missing WAV data")?;
        let channels = u16le(&fmt[2..]) as usize;
        let rate = u32le(&fmt[4..]);
        let mut tag = u16le(fmt);
        if tag == 65534 && fmt.len() >= 40 {
            tag = u16le(&fmt[24..])
        }
        let bits = u16le(&fmt[14..]);
        ensure!(
            channels > 0 && rate > 0 && matches!((tag, bits), (1, 8 | 16 | 24 | 32) | (3, 32)),
            "unsupported WAV format {tag}/{bits}"
        );
        let width = (bits / 8) as usize;
        ensure!(
            data.len().is_multiple_of(width * channels),
            "partial WAV frame"
        );
        let samples = data
            .chunks_exact(width * channels)
            .map(|frame| {
                frame
                    .chunks_exact(width)
                    .map(|s| match (tag, bits) {
                        (3, _) => f32::from_bits(u32le(s)),
                        (_, 8) => (s[0] as f32 - 128.) / 128.,
                        (_, 16) => u16le(s) as i16 as f32 / 32768.,
                        (_, 24) => i32::from_le_bytes([0, s[0], s[1], s[2]]) as f32 / 2147483648.,
                        _ => u32le(s) as i32 as f32 / 2147483648.,
                    })
                    .sum::<f32>()
                    / channels as f32
            })
            .collect();
        Self::new(samples, rate)
    }
    pub fn duration(&self) -> f64 {
        self.samples.len() as f64 / self.rate as f64
    }
}
pub struct LipDriver {
    detector: VowelDetector,
    gain: f64,
    detect: bool,
    finished: bool,
}
impl LipDriver {
    pub fn new(gain: f64, detect: bool) -> Result<Self> {
        if !(0.0..=10.).contains(&gain) {
            bail!("audio gain must be 0..10")
        }
        Ok(Self {
            detector: VowelDetector::new(gain),
            gain,
            detect,
            finished: false,
        })
    }
    pub fn drive(&mut self, a: &mut Avatar, audio: &Audio, index: usize) {
        if self.finished {
            return;
        }
        if index >= audio.samples.len() {
            self.finished = true;
            a.set_speaking(false);
            a.set_voice_vowel(None, 0.);
            return;
        }
        let half = (audio.rate as usize / 46).max(1);
        let frame =
            &audio.samples[index.saturating_sub(half)..(index + half).min(audio.samples.len())];
        a.set_speaking(true);
        if self.detect {
            let x = self.detector.analyze(frame, audio.rate);
            a.set_voice_level(x.level);
            if x.vowel.is_some() {
                a.set_voice_vowel(x.vowel, x.confidence)
            }
        } else {
            a.set_voice_level(audio_level(frame, self.gain))
        }
    }
}
#[test]
fn wave_formats() {
    for (tag, bits) in [(1u16, 8u16), (1, 16), (1, 24), (1, 32), (3, 32)] {
        let mut b = b"RIFF....WAVEfmt \x10\0\0\0".to_vec();
        b.extend(tag.to_le_bytes());
        b.extend(2u16.to_le_bytes());
        b.extend(16000u32.to_le_bytes());
        b.extend([0; 6]);
        b.extend(bits.to_le_bytes());
        b.extend(b"data");
        b.extend((bits as u32 / 4).to_le_bytes());
        for _ in 0..2 {
            let mut v = vec![0; bits as usize / 8];
            *v.last_mut().unwrap() = if bits == 8 {
                192
            } else if tag == 3 {
                63
            } else {
                64
            };
            b.extend(v)
        }
        let a = Audio::wav(&b).unwrap();
        assert_eq!(a.samples, [0.5]);
        assert_eq!(a.rate, 16000);
        b.pop();
        assert!(Audio::wav(&b).is_err())
    }
}
