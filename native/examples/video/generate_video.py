"""Run from anywhere after building the release renderer."""
import argparse
import math
from pathlib import Path
import struct
import subprocess
import tempfile
import wave

NATIVE = Path(__file__).resolve().parents[2]
SAMPLE = NATIVE.parent / "samples/miko-qipao"


def voice(path):
    """Five softly gated harmonic vowels followed by silence."""
    rate = 16000
    with wave.open(str(path), "wb") as out:
        out.setparams((1, 2, rate, 0, "NONE", "PCM"))
        for f1, f2 in [(770, 1310), (285, 2260), (340, 1370), (520, 1910), (510, 900)]:
            def amplitude(hz):
                return math.prod(f*f / math.hypot(f*f-hz*hz, bw*hz)
                                 for f, bw in [(f1, 90), (f2, 135)]) / math.sqrt(hz/125)

            harmonics = [(amplitude(h), 2*math.pi*h/rate) for h in range(125, 3400, 125)]
            data = [sum(a*math.sin(i*w) for a, w in harmonics) for i in range(6400)]
            gain = 13000 / max(map(abs, data))
            out.writeframes(b"".join(struct.pack("<h", int(x*gain*min(1, i/240, max(0, (5600-i)/500))))
                                     for i, x in enumerate(data)))
        out.writeframes(bytes(2*rate))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--avatar", type=Path, default=SAMPLE)
    parser.add_argument("--audio", type=Path)
    parser.add_argument("--out", type=Path, default=Path.cwd())
    parser.add_argument("--size", default="512x640")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as folder:
        audio = args.audio or Path(folder) / "demo.wav"
        if not args.audio:
            voice(audio)
        for ext, bg in [("webm", "transparent"), ("mp4", "#83BACC")]:
            subprocess.run([NATIVE / "target/release/mesh-avatar-render", args.avatar,
                            "--timeline", Path(__file__).with_name("timeline_demo.json"),
                            "--size", args.size, "--audio", audio, "--background", bg,
                            "-o", args.out / ("demo." + ext)], check=True)


if __name__ == "__main__":
    main()
