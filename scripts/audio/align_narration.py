"""
Forced word/character-level timestamp alignment for cloned narration segments
using Qwen3-ForcedAligner-0.6B, bridging Phase 2 (voice cloning) to Phase 4 (Remotion video).

Features:
  1. Aligns each synthesized WAV against its exact ground-truth Chinese/English text
     (zero ASR typos on terms like "AI", "Remotion", etc.).
  2. Automatically trims leading pre-speech breath artifacts detected before the first
     aligned word (configurable via --no-trim-breath) and excess trailing silence,
     shifting all word timestamps accordingly for exact synchronization.
  3. Extracts real 30fps voice RMS amplitude curves for Remotion audio visualizers.
  4. Copies polished WAVs to `video/public/audio/` and writes `tts-aligned.json`.

Usage:
  python scripts/audio/align_narration.py ^
    --manifest outputs/audio/dashu_demo/narration_manifest.json ^
    --video-public video/public
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ALIGNER = "Qwen/Qwen3-ForcedAligner-0.6B"


def resolve_path(p: str | Path) -> Path:
    path = Path(p)
    return path if path.is_absolute() else (PROJECT_ROOT / path).resolve()


def compute_rms_30fps(wav: np.ndarray, sr: int, fps: int = 30) -> list[float]:
    """Compute per-frame normalized voice RMS energy [0, 1] at target FPS."""
    samples_per_frame = max(1, int(round(sr / float(fps))))
    n_frames = max(1, int(np.ceil(len(wav) / float(samples_per_frame))))
    raw = np.zeros(n_frames, dtype=np.float64)
    for f in range(n_frames):
        s = f * samples_per_frame
        e = min(len(wav), s + samples_per_frame)
        if e > s:
            chunk = wav[s:e].astype(np.float64)
            raw[f] = float(np.sqrt(np.mean(chunk * chunk)))
    # Use 95th percentile so a single sharp plosive doesn't flatten the rest of the visualizer
    scale = float(np.percentile(raw, 95)) if raw.size else 1.0
    scale = max(scale, 1e-4)
    norm = np.clip(raw / scale, 0.0, 1.0)
    # Light 3-frame smoothing for fluid bar animation
    if len(norm) >= 3:
        kernel = np.array([0.2, 0.6, 0.2], dtype=np.float64)
        norm = np.convolve(norm, kernel, mode="same")
    return [round(float(v), 3) for v in norm]


def trim_with_fades(
    wav: np.ndarray,
    sr: int,
    start_ms: float,
    end_ms: float,
    fade_in_ms: float = 18.0,
    fade_out_ms: float = 25.0,
) -> np.ndarray:
    s_idx = max(0, int(round(start_ms * sr / 1000.0)))
    e_idx = min(len(wav), int(round(end_ms * sr / 1000.0)))
    if e_idx <= s_idx:
        return wav.copy()
    seg = wav[s_idx:e_idx].astype(np.float32).copy()
    fi = min(int(round(fade_in_ms * sr / 1000.0)), len(seg) // 4)
    fo = min(int(round(fade_out_ms * sr / 1000.0)), len(seg) // 4)
    if fi > 1:
        seg[:fi] *= np.linspace(0.0, 1.0, fi, dtype=np.float32)
    if fo > 1:
        seg[-fo:] *= np.linspace(1.0, 0.0, fo, dtype=np.float32)
    return seg


def main() -> None:
    parser = argparse.ArgumentParser(description="Align cloned narration WAVs to word-level timestamps for Remotion.")
    parser.add_argument(
        "--manifest",
        default="outputs/audio/dashu_demo/narration_manifest.json",
        help="Path to narration_manifest.json from synthesize_voice_clone.py.",
    )
    parser.add_argument("--video-public", default="video/public", help="Remotion public/ directory.")
    parser.add_argument("--model", default=DEFAULT_ALIGNER, help="Forced aligner model ID or local dir.")
    parser.add_argument("--speaker-display", default="大树 · Qwen3-TTS 1.7B", help="Speaker badge text for video HUD.")
    parser.add_argument("--language", default="Chinese", help="Forced alignment language (default: Chinese).")
    parser.add_argument("--fps", type=int, default=30, help="Target video frame rate.")
    parser.add_argument(
        "--no-trim-breath",
        action="store_true",
        help="Disable automatic trimming of leading pre-speech breath noise.",
    )
    args = parser.parse_args()

    manifest_path = resolve_path(args.manifest)
    if not manifest_path.is_file():
        raise FileNotFoundError(f"Manifest not found: {manifest_path}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    video_public = resolve_path(args.video_public)
    out_audio_dir = video_public / "audio"
    out_audio_dir.mkdir(parents=True, exist_ok=True)

    # Prefer local downloaded ModelScope directory under models/
    model_source = args.model
    local_candidate = PROJECT_ROOT / "models" / Path(args.model).name
    if not Path(model_source).is_dir() and local_candidate.is_dir():
        model_source = str(local_candidate)

    from qwen_asr import Qwen3ForcedAligner

    device = "cuda:0" if torch.cuda.is_available() else "cpu"
    dtype = torch.bfloat16 if device.startswith("cuda") else torch.float32
    print(f"Loading forced aligner {model_source} on {device} (dtype={dtype})...")
    t0 = time.perf_counter()
    aligner = Qwen3ForcedAligner.from_pretrained(
        model_source,
        dtype=dtype,
        device_map=device,
        attn_implementation="sdpa",
    )
    print(f"Aligner loaded in {time.perf_counter() - t0:.2f}s")

    aligned_segments: list[dict] = []

    for seg in manifest["segments"]:
        seg_id = seg["id"]
        text = seg["text"].strip()
        src_wav_path = resolve_path(seg["audioFile"])
        wav, sr = sf.read(str(src_wav_path), dtype="float32")
        if wav.ndim > 1:
            wav = wav.mean(axis=1)
        orig_dur_ms = len(wav) / float(sr) * 1000.0

        t_seg = time.perf_counter()
        results = aligner.align(audio=(wav, int(sr)), text=text, language=args.language)
        items = list(results[0])

        # Qwen3ForcedAligner returns start_time / end_time in seconds
        raw_words = [
            {
                "text": it.text,
                "startMs": round(float(it.start_time) * 1000.0, 1),
                "endMs": round(float(it.end_time) * 1000.0, 1),
            }
            for it in items
        ]

        trim_start_ms = 0.0
        trim_end_ms = orig_dur_ms
        if raw_words and not args.no_trim_breath:
            first_start = raw_words[0]["startMs"]
            last_end = raw_words[-1]["endMs"]
            if first_start > 95.0:
                trim_start_ms = max(0.0, first_start - 55.0)
            trim_end_ms = min(orig_dur_ms, last_end + 220.0)

        polished_wav = trim_with_fades(wav, int(sr), trim_start_ms, trim_end_ms)
        dst_wav_path = out_audio_dir / f"{seg_id}.wav"
        sf.write(str(dst_wav_path), polished_wav, int(sr), subtype="PCM_16")

        new_dur_ms = int(round(len(polished_wav) / float(sr) * 1000.0))
        shifted_words = []
        for w in raw_words:
            s_ms = max(0.0, round(w["startMs"] - trim_start_ms, 1))
            e_ms = max(s_ms + 30.0, round(w["endMs"] - trim_start_ms, 1))
            shifted_words.append(
                {
                    "text": w["text"],
                    "offsetMs": s_ms,
                    "durationMs": round(e_ms - s_ms, 1),
                }
            )

        rms_30fps = compute_rms_30fps(polished_wav, int(sr), fps=args.fps)
        print(
            f"  [{seg_id}] aligned {len(shifted_words)} tokens in {time.perf_counter() - t_seg:.2f}s | "
            f"orig={orig_dur_ms/1000:.2f}s -> clean={new_dur_ms/1000:.2f}s (trimmed lead {trim_start_ms:.0f}ms)"
        )

        aligned_segments.append(
            {
                "id": seg_id,
                "scene": seg.get("scene", "default"),
                "text": text,
                "audioFile": f"audio/{seg_id}.wav",
                "durationMs": new_dur_ms,
                "trimStartMs": round(trim_start_ms, 1),
                "voiceRms30fps": rms_30fps,
                "words": shifted_words,
            }
        )

    out_json = out_audio_dir / "tts-aligned.json"
    payload = {
        "speaker": manifest.get("speaker", "dashu"),
        "speakerDisplay": args.speaker_display,
        "model": Path(manifest.get("model", "Qwen3-TTS-12Hz-1.7B-Base")).name,
        "aligner": Path(model_source).name,
        "fps": args.fps,
        "segments": aligned_segments,
    }
    out_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nSaved aligned narration metadata: {out_json}")


if __name__ == "__main__":
    main()
