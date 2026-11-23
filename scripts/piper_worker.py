#!/usr/bin/env python3
"""Piper helper for APEX Studio.

The Studio server (src/tts.js) starts this script once and keeps it running, so each
voice model is loaded a single time and every answer is spoken quickly.

Protocol (one JSON object per line):
  Studio -> worker : {"id": "...", "text": "...", "voice": "en_US-lessac-medium", "out": "C:\\...\\speech.wav"}
  worker -> Studio : {"ready": true}                      once, after Piper has been imported
                     {"id": "...", "ok": true}            the WAV file was written
                     {"id": "...", "ok": false, "error": "..."}
                     {"fatal": "..."}                     Piper cannot run at all

Usage: python piper_worker.py <models_dir> [length_scale]
"""
import json
import os
import sys
import wave
from pathlib import Path


def main() -> int:
    # Keep the real stdout for the protocol; anything a library prints goes to stderr.
    proto = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
    sys.stdout = sys.stderr
    try:
        sys.stdin.reconfigure(encoding="utf-8")  # Hindi text arrives as UTF-8
    except Exception:
        pass

    def send(message: dict) -> None:
        proto.write(json.dumps(message, ensure_ascii=True) + "\n")
        proto.flush()

    if len(sys.argv) < 2:
        send({"fatal": "piper_worker.py needs the models folder as its first argument."})
        return 2
    models_dir = Path(sys.argv[1])
    try:
        length_scale = float(sys.argv[2]) if len(sys.argv) > 2 else 1.0
    except ValueError:
        length_scale = 1.0

    try:
        from piper import PiperVoice, SynthesisConfig
    except ImportError:
        send({"fatal": "Piper's Python package is missing. Run: python -m pip install piper-tts"})
        return 1
    try:
        import onnxruntime

        onnxruntime.set_default_logger_severity(3)  # errors only
    except Exception:
        pass

    voices: dict = {}
    send({"ready": True})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        request_id = None
        try:
            request = json.loads(line)
            request_id = request.get("id")
            name = str(request["voice"])
            text = str(request["text"]).strip()
            out_path = Path(request["out"])
            if not text:
                raise ValueError("Nothing to say: the text is empty.")

            if name not in voices:
                model = models_dir / f"{name}.onnx"
                if not model.is_file() or not Path(f"{model}.json").is_file():
                    raise FileNotFoundError(f"Voice files for '{name}' were not found in {models_dir}")
                voices[name] = PiperVoice.load(str(model))

            out_path.parent.mkdir(parents=True, exist_ok=True)
            syn_config = SynthesisConfig(length_scale=length_scale)
            with wave.open(str(out_path), "wb") as wav_file:
                voices[name].synthesize_wav(text, wav_file, syn_config=syn_config)

            if not out_path.is_file() or out_path.stat().st_size == 0:
                raise RuntimeError("Piper did not create a WAV file.")
            send({"id": request_id, "ok": True})
        except Exception as exc:  # report and keep serving the next request
            send({"id": request_id, "ok": False, "error": f"{type(exc).__name__}: {exc}"})
    return 0


if __name__ == "__main__":
    sys.exit(main())
