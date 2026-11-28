#!/usr/bin/env python3
"""Piper helper for APEX Studio.

The Studio server (src/tts.js) starts this script once and keeps it running, so each
voice model is loaded a single time and every answer is spoken quickly.

Protocol (one JSON object per line):
  Studio -> worker : {"id": "...", "segments": [{"text": "...", "voice": "en_US-lessac-medium"}, ...], "out": "C:\\...\\speech.wav"}
                     (the older single form {"id", "text", "voice", "out"} still works)
  worker -> Studio : {"ready": true}                      once, after Piper has been imported
                     {"id": "...", "ok": true}            the WAV file was written
                     {"id": "...", "ok": false, "error": "..."}
                     {"fatal": "..."}                     Piper cannot run at all

Usage: python piper_worker.py <models_dir> [length_scale]
"""
import array
import io
import json
import os
import sys
import wave
from pathlib import Path


def resample(frames: bytes, source_rate: int, target_rate: int) -> bytes:
    """Linear resampling of 16-bit mono audio (only needed if two voices use different sample rates)."""
    if source_rate == target_rate or not frames:
        return frames
    samples = array.array("h")
    samples.frombytes(frames)
    if sys.byteorder == "big":
        samples.byteswap()
    count = len(samples)
    target_count = max(1, int(count * target_rate / source_rate))
    out = array.array("h", [0]) * target_count
    ratio = source_rate / target_rate
    for index in range(target_count):
        position = index * ratio
        low = int(position)
        fraction = position - low
        first = samples[min(low, count - 1)]
        second = samples[min(low + 1, count - 1)]
        out[index] = int(first + (second - first) * fraction)
    if sys.byteorder == "big":
        out.byteswap()
    return out.tobytes()


def make_config(SynthesisConfig, length_scale):
    """Slightly livelier delivery than Piper's default (more variation in tone and rhythm sounds less robotic)."""
    def number(name, default):
        try:
            return float(os.environ.get(name, default))
        except ValueError:
            return float(default)

    noise_scale = number("PIPER_NOISE_SCALE", 0.75)
    noise_w = number("PIPER_NOISE_W", 0.9)
    try:
        return SynthesisConfig(length_scale=length_scale, noise_scale=noise_scale, noise_w_scale=noise_w)
    except TypeError:  # an older Piper without these options
        return SynthesisConfig(length_scale=length_scale)


def synthesize_pcm(voice, text, syn_config):
    """Speak one piece of text and return (channels, sample_width, rate, raw_pcm)."""
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as writer:
        voice.synthesize_wav(text, writer, syn_config=syn_config)
    buffer.seek(0)
    with wave.open(buffer, "rb") as reader:
        return reader.getnchannels(), reader.getsampwidth(), reader.getframerate(), reader.readframes(reader.getnframes())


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
            out_path = Path(request["out"])
            segments = request.get("segments")
            if not segments:
                segments = [{"text": request.get("text", ""), "voice": request.get("voice", "")}]
            segments = [
                {"text": str(item.get("text", "")).strip(), "voice": str(item.get("voice", "")), "model": item.get("model") or ""}
                for item in segments
                if str(item.get("text", "")).strip()
            ]
            if not segments:
                raise ValueError("Nothing to say: the text is empty.")

            syn_config = make_config(SynthesisConfig, length_scale)
            pieces = []
            for item in segments:
                name = item["voice"]
                if name not in voices:
                    model = Path(item["model"]) if item.get("model") else models_dir / f"{name}.onnx"
                    if not model.is_file() or not Path(f"{model}.json").is_file():
                        raise FileNotFoundError(f"Voice files for '{name}' were not found")
                    voices[name] = PiperVoice.load(str(model))
                pieces.append(synthesize_pcm(voices[name], item["text"], syn_config))

            channels, width, rate, _ = pieces[0]
            if any(piece[0] != channels or piece[1] != width for piece in pieces):
                raise RuntimeError("The voices use different audio formats and cannot be joined.")
            frames = b"".join(resample(piece[3], piece[2], rate) if width == 2 else piece[3] for piece in pieces)

            out_path.parent.mkdir(parents=True, exist_ok=True)
            with wave.open(str(out_path), "wb") as wav_file:
                wav_file.setnchannels(channels)
                wav_file.setsampwidth(width)
                wav_file.setframerate(rate)
                wav_file.writeframes(frames)

            if not out_path.is_file() or out_path.stat().st_size == 0:
                raise RuntimeError("Piper did not create a WAV file.")
            send({"id": request_id, "ok": True})
        except Exception as exc:  # report and keep serving the next request
            send({"id": request_id, "ok": False, "error": f"{type(exc).__name__}: {exc}"})
    return 0


if __name__ == "__main__":
    sys.exit(main())
