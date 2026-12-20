"""Control a child via stdin, or connect to a running local desktop."""
import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "video"))
from generate_video import NATIVE, SAMPLE, voice


def main():
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--control-socket")
    mode.add_argument("--control-http", type=int, metavar="PORT")
    mode.add_argument("--control-stdin", action="store_true")
    parser.add_argument("--avatar", default=SAMPLE)
    args = parser.parse_args()
    with ExitStack() as stack:
        child = None
        if args.control_socket:
            conn = stack.enter_context(socket.socket(socket.AF_UNIX))
            conn.connect(args.control_socket)
            reader = writer = stack.enter_context(conn.makefile("rwb"))
        elif not args.control_http:
            child = stack.enter_context(subprocess.Popen(
                [NATIVE / "target/release/mesh-avatar-desktop", args.avatar, "--control-stdin"],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE))
            reader, writer = child.stdout, child.stdin

        def send(op, **fields):
            body = json.dumps(dict(op=op, **fields)).encode()
            if args.control_http:
                req = urllib.request.Request(f"http://127.0.0.1:{args.control_http}/command", body,
                                             {"Authorization": "Bearer " + os.environ["AVATAR_TOKEN"],
                                              "Content-Type": "application/json"})
                with urllib.request.urlopen(req, timeout=15) as response:
                    result = json.load(response)
            else:
                writer.write(body + b"\n")
                writer.flush()
                result = json.loads(reader.readline())
            if not result["ok"]:
                raise RuntimeError(result)
            return result

        try:
            state = send("getState")
            print(state["name"], [e["id"] for e in state["expressions"]], state["overlays"])
            send("setWindow", visible=True, clickThrough=False, zoom=1.1)
            send("setExpression", name="smile")
            send("playMotion", id="nod")
            send("setOverlays", names=state["overlays"][:1])
            send("speakKana", text="こんにちは")
            time.sleep(1)
            send("setExpression", name="neutral")
            send("setOverlays", names=[])
            with tempfile.TemporaryDirectory() as folder:
                path = Path(folder) / "demo.wav"
                voice(path)
                send("speakAudio", path=str(path), gain=0.7)
                vowels = set()
                peak = 0
                while (current := send("getState"))["audioPlaying"]:
                    if current["vowel"]:
                        vowels.add(current["vowel"])
                    peak = max(peak, current["mouthOpen"])
                    time.sleep(0.04)
                print("Detected vowels", sorted(vowels), "peak mouth opening", round(peak, 3))
                send("stopAudio")
            send("setWindow", **{k: state[k] for k in ("visible", "clickThrough", "zoom")})
            send("setExpression", name=state["expression"])
        finally:
            if child:
                send("quit")


if __name__ == "__main__":
    main()
