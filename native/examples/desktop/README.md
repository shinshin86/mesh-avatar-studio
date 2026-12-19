# Local desktop control

Run from the repository root. Build with
`cargo build --release --manifest-path native/Cargo.toml`. The Python 3 examples
use the standard library. The desktop demo plays synthetic vowels on macOS.
It switches expressions, clears manual overlays, runs a motion and kana,
changes window settings, then restores zoom, visibility, click-through and expression.

## Child process

```sh
python3 native/examples/desktop/control_desktop.py --control-stdin
```

This starts a desktop process with the sample avatar and quits it after the demo.
Add --avatar /path/to/avatar.mavatar to use another local avatar.

## Existing desktop

Start a listener in one terminal. Keep the generated token private.

```sh
mkdir -p -m 700 "$HOME/.mesh-avatar-sockets"
native/target/release/mesh-avatar-desktop --control-socket "$HOME/.mesh-avatar-sockets/demo.sock" --control-http 127.0.0.1:8777
```

Run either client in another terminal. For HTTP, set AVATAR_TOKEN to the
token shown on the server's stderr.

```sh
python3 native/examples/desktop/control_desktop.py --control-socket "$HOME/.mesh-avatar-sockets/demo.sock"
python3 native/examples/desktop/control_desktop.py --control-http 8777
curl -H "Authorization: Bearer $AVATAR_TOKEN" http://127.0.0.1:8777/state
curl -H "Authorization: Bearer $AVATAR_TOKEN" -H 'Content-Type: application/json' \
  -d '{"op":"playMotion","id":"nod"}' http://127.0.0.1:8777/command
```

## Offline video and live frames

```sh
python3 native/examples/video/generate_video.py --out /tmp/avatar-demo
python3 native/examples/stream/realtime_demo.py
```

Video generation requires FFmpeg. Add --audio /path/to/voice.mp3 to use your
own file. The [timeline](../video/timeline_demo.json) fixes the clip at three
seconds and plays kana at the end. Edit duration and events for longer narration.
The stream demo reads 60 frames and checks that the image changes.
See the [protocol](../../docs/control-protocol.md) for all commands.
