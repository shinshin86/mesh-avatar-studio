use anyhow::{bail, ensure, Context, Result};
use mesh_avatar_core::{
    engine::{random::SeededRandom, rig::PARAMS},
    format::AvatarPackage,
    Avatar, AvatarOptions,
};
use mesh_avatar_wgpu::{headless_device, wgpu, Fit, Renderer, ViewOptions};
use std::{
    collections::BTreeMap,
    env, fs,
    io::{self, Write},
    path::PathBuf,
};

use mesh_avatar_core::control::{ControlCommand, Timeline, TimelinePlayer};
use mesh_avatar_media::{Audio, LipDriver, INSTALL};
use std::process::{Child, Command, Stdio};
struct Args {
    stream: bool,
    realtime: bool,
    format: String,
    audio: Option<PathBuf>,
    timeline: Option<Timeline>,
    gain: f64,
    detect: bool,
    overlays: Option<Vec<String>>,
    background: Option<[u8; 3]>,
    avatar: PathBuf,
    output: PathBuf,
    pose: Option<PathBuf>,
    seconds: f64,
    size: [u32; 2],
    fit: Fit,
    pad_top: Option<f64>,
    pad_side: Option<f64>,
    samples: u32,
    seed: u32,
    no_sprites: bool,
    expression: Option<String>,
    frames: usize,
    fps: f64,
    raw: bool,
}
fn usage() -> &'static str {
    "Usage: mesh-avatar-render <avatar> [--pose params.json] [--seconds N] [--size WxH] -o out.png\nOptions: --fit contain|cover --pad-top N --pad-side N --samples 1|4 --seed N --no-sprites --expression NAME\nLive: --stream [--control-stdin] [--pace realtime|asap] -o -\nVideo: --timeline FILE --audio FILE --audio-gain N --no-vowel-detect --overlays a,b --background transparent|#RRGGBB --format png|raw|mov|webm|mp4\n--raw --frames N --fps N -o - streams straight RGBA8 frames to stdout; pipe to a video encoder."
}
fn parse() -> Result<Option<Args>> {
    let mut args = env::args().skip(1);
    let Some(first) = args.next() else {
        bail!("{}", usage());
    };
    if matches!(first.as_str(), "--help" | "-h") {
        println!("{}", usage());
        return Ok(None);
    }
    let (mut fps, mut seed, mut frames) = (false, false, false);
    let mut out = Args {
        stream: false,
        realtime: true,
        format: String::new(),
        audio: None,
        timeline: None,
        gain: 1.,
        detect: true,
        overlays: None,
        background: None,
        avatar: first.into(),
        output: PathBuf::new(),
        pose: None,
        seconds: 0.0,
        size: [512, 640],
        fit: Fit::Contain,
        pad_top: None,
        pad_side: None,
        samples: 4,
        seed: 0,
        no_sprites: false,
        expression: None,
        frames: 1,
        fps: 30.0,
        raw: false,
    };
    while let Some(flag) = args.next() {
        if flag == "--stream" || flag == "--control-stdin" {
            out.stream = true;
            continue;
        }
        if flag == "--no-vowel-detect" {
            out.detect = false;
            continue;
        }
        if flag == "--raw" {
            out.raw = true;
            continue;
        }
        if flag == "--no-sprites" {
            out.no_sprites = true;
            continue;
        }
        let value = args
            .next()
            .with_context(|| format!("{flag}: missing value"))?;
        match flag.as_str() {
            "--pace" => {
                out.realtime = match value.as_str() {
                    "asap" => false,
                    "realtime" => true,
                    _ => bail!("expected realtime or asap"),
                }
            }
            "--audio" => out.audio = Some(value.into()),
            "--audio-gain" => out.gain = value.parse()?,
            "--timeline" => {
                let path = PathBuf::from(value);
                let mut timeline =
                    Timeline::parse(&fs::read(&path)?).context("invalid timeline")?;
                if let Some(audio) = &mut timeline.audio {
                    *audio = path.with_file_name(&*audio).to_string_lossy().into_owned()
                }
                out.timeline = Some(timeline)
            }
            "--format" => out.format = value,
            "--overlays" => out.overlays = Some(value.split(',').map(str::to_owned).collect()),
            "--background" => {
                if value != "transparent" {
                    ensure!(
                        value.len() == 7 && value.starts_with('#') && value.is_ascii(),
                        "expected #RRGGBB"
                    );
                    out.background = Some([
                        u8::from_str_radix(&value[1..3], 16)?,
                        u8::from_str_radix(&value[3..5], 16)?,
                        u8::from_str_radix(&value[5..], 16)?,
                    ])
                }
            }
            "-o" | "--output" => out.output = value.into(),
            "--pose" => out.pose = Some(value.into()),
            "--seconds" => out.seconds = value.parse()?,
            "--size" => {
                let (w, h) = value.split_once('x').context("size must be WxH")?;
                out.size = [w.parse()?, h.parse()?];
            }
            "--fit" => {
                out.fit = match value.as_str() {
                    "contain" => Fit::Contain,
                    "cover" => Fit::Cover,
                    _ => bail!("fit must be contain or cover"),
                }
            }
            "--pad-top" => out.pad_top = Some(value.parse()?),
            "--pad-side" => out.pad_side = Some(value.parse()?),
            "--samples" => out.samples = value.parse()?,
            "--seed" => {
                seed = true;
                out.seed = value.parse()?
            }
            "--expression" => out.expression = Some(value),
            "--frames" => {
                frames = true;
                out.frames = value.parse()?
            }
            "--fps" => {
                fps = true;
                out.fps = value.parse()?
            }
            _ => bail!("unknown option: {flag}\n{}", usage()),
        }
    }
    if let Some(t) = &out.timeline {
        if !fps {
            out.fps = t.fps.unwrap_or(out.fps)
        }
        if !seed {
            out.seed = t.seed.unwrap_or(out.seed)
        }
        if out.audio.is_none() {
            out.audio = t.audio.as_ref().map(PathBuf::from)
        }
    }
    if out.raw {
        out.format = "raw".into()
    }
    if out.format.is_empty() {
        out.format = out
            .output
            .extension()
            .and_then(|s| s.to_str())
            .filter(|s| matches!(*s, "webm" | "mov" | "mp4"))
            .unwrap_or("png")
            .into()
    }
    ensure!(
        matches!(out.format.as_str(), "raw" | "webm" | "mp4" | "mov" | "png"),
        "unknown format"
    );
    if out.stream && out.format == "png" {
        out.format = "raw".into()
    }
    out.raw = out.format != "png";
    if out.format == "mp4" && out.background.is_none() {
        out.background = Some([0; 3])
    }
    ensure!(!out.output.as_os_str().is_empty(), "-o is required");
    ensure!(
        out.seconds.is_finite() && out.seconds >= 0.0,
        "seconds must be finite and non-negative"
    );
    ensure!(
        out.frames > 0 && out.fps.is_finite() && out.fps > 0.0,
        "frames and fps must be positive"
    );
    ensure!(out.frames == 1 || out.raw, "multiple frames require --raw");
    if !frames && out.raw {
        out.frames = if out.stream { usize::MAX } else { 0 }
    }
    Ok(Some(out))
}
fn encoder(args: &Args) -> Result<Child> {
    let [w, h] = args.size;
    let mut c = Command::new("ffmpeg");
    c.args([
        "-nostdin",
        "-v",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        &format!("{w}x{h}"),
        "-r",
        &args.fps.to_string(),
        "-i",
        "pipe:0",
    ]);
    if let Some(path) = &args.audio {
        c.args([
            "-protocol_whitelist",
            "file,pipe",
            "-ss",
            &args.seconds.to_string(),
            "-i",
        ])
        .arg(path.canonicalize()?)
        .args(["-map", "0:v", "-map", "1:a:0", "-af", "apad"]);
        if args.stream {
            c.arg("-shortest");
        } else {
            c.args(["-t", &(args.frames as f64 / args.fps).to_string()]);
        }
    }
    match args.format.as_str() {
        "webm" => c.args([
            "-c:v",
            "libvpx-vp9",
            "-pix_fmt",
            "yuva420p",
            "-auto-alt-ref",
            "0",
            "-cpu-used",
            "4",
            "-c:a",
            "libopus",
        ]),
        "mov" => c.args([
            "-c:v",
            "prores_ks",
            "-profile:v",
            "4444",
            "-pix_fmt",
            "yuva444p10le",
            "-c:a",
            "pcm_s16le",
        ]),
        _ => c.args(["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"]),
    };
    if args.output.as_os_str() == "-" && args.format != "webm" {
        c.args(["-movflags", "frag_keyframe+empty_moov"]);
    }
    c.args(["-f", &args.format])
        .arg(if args.output.as_os_str() == "-" {
            args.output.clone()
        } else {
            std::env::current_dir()?.join(&args.output)
        })
        .stdin(Stdio::piped())
        .spawn()
        .context(INSTALL)
}
fn composite(mut rgba: Vec<u8>, background: Option<[u8; 3]>) -> Vec<u8> {
    if let Some(bg) = background {
        for p in rgba.as_chunks_mut::<4>().0 {
            let a = p[3] as u32;
            for i in 0..3 {
                p[i] = ((p[i] as u32 * a + bg[i] as u32 * (255 - a) + 127) / 255) as u8
            }
            p[3] = 255
        }
    }
    rgba
}
fn live_input() -> std::sync::mpsc::Receiver<String> {
    use std::io::BufRead;
    let (tx, rx) = std::sync::mpsc::sync_channel(128);
    std::thread::spawn(move || {
        for line in io::stdin().lock().lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    rx
}
fn live_command(a: &mut Avatar, line: &str) -> Result<bool> {
    let v: serde_json::Value = serde_json::from_str(line)?;
    match v["op"].as_str() {
        Some("quit") => return Ok(true),
        Some("ping") => eprintln!("{}", serde_json::json!({"op":"pong"})),
        _ => a.apply_command(&serde_json::from_value(v)?)?,
    }
    Ok(false)
}
fn run(mut args: Args) -> Result<()> {
    if let (Ok(output), Some(audio)) = (args.output.canonicalize(), args.audio.as_ref()) {
        ensure!(
            output != audio.canonicalize()?,
            "audio and output must be different files"
        )
    }
    let mut driver = LipDriver::new(args.gain, args.detect)?;
    let audio = args.audio.as_deref().map(Audio::open).transpose()?;
    if args.frames == 0 {
        args.frames = args
            .timeline
            .as_ref()
            .and_then(|t| t.duration)
            .or_else(|| audio.as_ref().map(Audio::duration))
            .map_or(1, |d| {
                ((d - args.seconds) * args.fps).ceil().max(1.) as usize
            })
    }
    let mut timeline = args.timeline.take().map(TimelinePlayer::new).transpose()?;
    let mut advance = |a: &mut Avatar, tick: usize| -> Result<_> {
        if let Some(audio) = &audio {
            driver.drive(
                a,
                audio,
                (tick as f64 * audio.rate as f64 / 60.).round() as usize,
            )
        }
        if let Some(player) = &mut timeline {
            player.step(a)?
        }
        Ok(a.tick(if tick == 0 { 0. } else { 1. / 60. }))
    };
    let mut package = AvatarPackage::open(&args.avatar)?;
    if args.no_sprites {
        package.sprites = None;
    }
    let view = ViewOptions {
        image_size: [package.rig.image.width, package.rig.image.height],
        pad_top: args.pad_top.unwrap_or(package.rig.view.pad_top),
        pad_side: args.pad_side.unwrap_or(package.rig.view.pad_side),
        fit: args.fit,
    };
    view.transform(args.size)?;
    let mut avatar = Avatar::with_rng(
        package,
        AvatarOptions::default(),
        Box::new(SeededRandom::new(args.seed)),
    )?;
    if let Some(path) = &args.pose {
        let values: BTreeMap<String, f64> =
            serde_json::from_slice(&fs::read(path)?).context("invalid pose parameter object")?;
        let mut parameters: BTreeMap<String, f64> = PARAMS
            .iter()
            .map(|p| (p.id.to_owned(), p.default))
            .collect();
        parameters.extend(values);
        avatar.set_parameters(parameters);
        avatar.set_auto_idle(false);
        avatar.set_auto_motion(false);
    }
    if let Some(expression) = &args.expression {
        avatar.set_expression(expression);
    }
    if let Some(names) = args.overlays.take() {
        avatar.apply_command(&ControlCommand::SetOverlays { names })?
    }
    let mut frame = advance(&mut avatar, 0)?;
    // Mirror advance(seconds, 60): a whole number of fixed simulation steps.
    let offset = (args.seconds * 60.).round() as usize;
    for tick in 1..=offset {
        frame = advance(&mut avatar, tick)?;
    }
    let (device, queue, info) = pollster::block_on(headless_device())?;
    eprintln!(
        "GPU: {} ({:?}), {}x{}, {} samples",
        info.name, info.backend, args.size[0], args.size[1], args.samples
    );
    let mut renderer = Renderer::new(
        &device,
        &queue,
        wgpu::TextureFormat::Rgba8Unorm,
        args.samples,
        avatar.textures(),
    )?;
    if let Some(p) = args.output.parent().filter(|p| !p.as_os_str().is_empty()) {
        fs::create_dir_all(p)?
    }
    if args.raw {
        let mut child = (args.format != "raw").then(|| encoder(&args)).transpose()?;
        let mut writer: Box<dyn Write> = if let Some(c) = &mut child {
            Box::new(c.stdin.take().context("ffmpeg stdin")?)
        } else if args.output.as_os_str() == "-" {
            Box::new(io::stdout().lock())
        } else {
            Box::new(fs::File::create(&args.output)?)
        };
        let result = (|| -> Result<()> {
            let input = args.stream.then(live_input);
            let start = std::time::Instant::now();
            let mut simulated = 0;
            for index in 0..args.frames {
                if let Some(rx) = &input {
                    if args.realtime {
                        let delay =
                            std::time::Duration::try_from_secs_f64(index as f64 / args.fps)?
                                .saturating_sub(start.elapsed());
                        std::thread::sleep(delay);
                    }
                    for line in rx.try_iter().take(128) {
                        match live_command(&mut avatar, &line) {
                            Ok(true) => return Ok(()),
                            Err(e) => eprintln!("control: {e:#}"),
                            _ => {}
                        }
                    }
                }
                // Keep simulation at 60 Hz, independent of the output frame rate.
                let target = (index as f64 * 60.0 / args.fps).round() as usize;
                while simulated < target {
                    frame = advance(&mut avatar, offset + simulated + 1)?;
                    simulated += 1;
                }
                writer.write_all(&composite(
                    renderer.render_rgba(&frame, args.size, &view)?,
                    args.background,
                ))?;
            }
            writer.flush()?;
            Ok(())
        })();
        drop(writer);
        if let Some(mut c) = child {
            let status = c.wait()?;
            result?;
            ensure!(status.success(), "FFmpeg encoding failed");
            return Ok(());
        }
        return result;
    }
    let rgba = composite(
        renderer.render_rgba(&frame, args.size, &view)?,
        args.background,
    );
    let mut encoder =
        png::Encoder::new(fs::File::create(&args.output)?, args.size[0], args.size[1]);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.write_header()?.write_image_data(&rgba)?;
    Ok(())
}
fn main() {
    if let Err(error) = parse().and_then(|args| args.map(run).transpose()) {
        eprintln!("mesh-avatar-render: {error:#}");
        std::process::exit(1);
    }
}
