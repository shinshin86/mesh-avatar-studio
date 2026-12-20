"""Drive an avatar at 30 fps and check complete, changing straight RGBA frames."""
import json
from pathlib import Path
import subprocess
import sys

native = Path(__file__).resolve().parents[2]
avatar = sys.argv[1] if len(sys.argv) > 1 else native.parent / "samples/miko-qipao"
with subprocess.Popen([native / "target/release/mesh-avatar-render", avatar, "--stream",
                       "--size", "256x320", "--fps", "30", "-o", "-"],
                      stdin=subprocess.PIPE, stdout=subprocess.PIPE) as process:
    commands = {0: dict(op="ping"), 1: dict(op="speakKana", text="こんにちは", loop=True),
                18: dict(op="setExpression", name="smile"), 32: dict(op="playMotion", id="nod"),
                45: dict(op="setExpression", name="neutral"), 57: dict(op="stopLipSync")}
    frames = set()
    try:
        for i in range(60):
            if i in commands:
                process.stdin.write((json.dumps(commands[i]) + "\n").encode())
                process.stdin.flush()
            data = process.stdout.read(256 * 320 * 4)
            if len(data) != 256 * 320 * 4 or not any(data[3::4]):
                raise RuntimeError("Incomplete or empty RGBA frame")
            frames.add(hash(data))
    finally:
        process.stdin.write(b'{"op":"quit"}\n')
        process.communicate(timeout=15)
    if process.returncode or len(frames) < 2:
        raise RuntimeError("Stream failed or frozen")
    print(f"60 frames checked, {len(frames)} distinct")
