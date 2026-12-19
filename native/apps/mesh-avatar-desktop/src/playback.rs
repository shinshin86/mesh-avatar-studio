use anyhow::Result;
use mesh_avatar_core::Avatar;
use mesh_avatar_media::{Audio, LipDriver};
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc,
};
pub struct Playback {
    #[cfg(target_os = "macos")]
    _stream: cpal::Stream,
    audio: Arc<Audio>,
    position: Arc<AtomicUsize>,
    driver: LipDriver,
}
#[cfg(any(target_os = "macos", test))]
fn render(
    audio: &Audio,
    rate: u32,
    channels: usize,
    cursor: &mut u64,
    out: &mut [f32],
    gain: f32,
) -> usize {
    for frame in out.chunks_mut(channels) {
        let index = (*cursor / rate as u64) as usize;
        let fraction = (*cursor % rate as u64) as f32 / rate as f32;
        let a = audio.samples.get(index).copied().unwrap_or(0.);
        let b = audio.samples.get(index + 1).copied().unwrap_or(a);
        frame.fill(((a + (b - a) * fraction) * gain).clamp(-1., 1.));
        *cursor += audio.rate as u64;
    }
    (*cursor / rate as u64) as usize
}
impl Playback {
    #[cfg(target_os = "macos")]
    pub fn start(audio: Audio, gain: f64) -> Result<Self> {
        use anyhow::Context;
        use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
        let driver = LipDriver::new(gain, true)?;
        let device = cpal::default_host()
            .default_output_device()
            .context("no audio output")?;
        let config = device.default_output_config()?.config();
        let audio = Arc::new(audio);
        let source = audio.clone();
        let position = Arc::new(AtomicUsize::new(0));
        let pos = position.clone();
        let failed = position.clone();
        let mut cursor = 0;
        let stream = device.build_output_stream(
            config,
            move |out: &mut [f32], _| {
                let i = render(
                    &source,
                    config.sample_rate,
                    config.channels as usize,
                    &mut cursor,
                    out,
                    gain as f32,
                );
                pos.store(i, Ordering::Release)
            },
            move |e| {
                eprintln!("audio output: {e}");
                failed.store(usize::MAX, Ordering::Release)
            },
            None,
        )?;
        stream.play()?;
        Ok(Self {
            _stream: stream,
            audio,
            position,
            driver,
        })
    }
    #[cfg(not(target_os = "macos"))]
    pub fn start(_: Audio, _: f64) -> Result<Self> {
        anyhow::bail!("speaker output requires macOS")
    }
    pub fn update(&mut self, avatar: &mut Avatar) -> bool {
        let i = self.position.load(Ordering::Acquire);
        self.driver.drive(avatar, &self.audio, i);
        i < self.audio.samples.len()
    }
}
#[test]
fn clock() {
    let a = Audio {
        samples: vec![0., 1.],
        rate: 24000,
    };
    let mut out = [0.; 8];
    let mut cursor = 0;
    assert_eq!(render(&a, 48000, 2, &mut cursor, &mut out, 1.), 2);
    assert_eq!(out, [0., 0., 0.5, 0.5, 1., 1., 1., 1.]);
    render(&a, 48000, 2, &mut cursor, &mut out, 1.);
    assert_eq!(out, [0.; 8])
}
