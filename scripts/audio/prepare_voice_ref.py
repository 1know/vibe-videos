"""
Prepare clean zero-shot voice cloning reference clips and metadata profile
from separated vocal audio.

Usage:
  python scripts/audio/prepare_voice_ref.py ^
    --input assets/voices/dashu/dashu_vocals_24k.wav ^
    --output-dir assets/voices/dashu ^
    --speaker dashu
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np
import soundfile as sf


DEFAULT_CLIPS = [
    {
        "id": "full_clean",
        "filename": "dashu_vocals_clean_24k.wav",
        "start_sec": 1.90,
        "end_sec": 24.55,
        "text": "只可惜，我不是玫瑰，也不是月季，我只不过是他生命中的过客，是芸芸众生的普通人。我拦不住要走的风，也抱不住整片天空。从此山与山不碰面，再见容易，再见难。",
        "usage": "Full clean narration (22.65s) — suitable for long-context cloning / Gemini Voice Replication / dataset archive.",
    },
    {
        "id": "ref_primary_10s",
        "filename": "dashu_ref_10s.wav",
        "start_sec": 1.92,
        "end_sec": 12.15,
        "text": "只可惜，我不是玫瑰，也不是月季，我只不过是他生命中的过客，是芸芸众生的普通人。",
        "usage": "Primary 10.2s zero-shot cloning reference (recommended for Qwen3-TTS / CosyVoice3 / F5-TTS).",
    },
    {
        "id": "ref_expressive_10s",
        "filename": "dashu_ref_expressive_10s.wav",
        "start_sec": 6.95,
        "end_sec": 17.35,
        "text": "我只不过是他生命中的过客，是芸芸众生的普通人。我拦不住要走的风，也抱不住整片天空。",
        "usage": "Alternative 10.4s expressive reference with richer emotional dynamics.",
    },
]


def slice_and_save(
    data: np.ndarray,
    sr: int,
    start_sec: float,
    end_sec: float,
    dst: Path,
    fade_ms: float = 15.0,
    target_peak_db: float = -1.0,
) -> dict:
    start_idx = max(0, int(round(start_sec * sr)))
    end_idx = min(len(data), int(round(end_sec * sr)))
    seg = data[start_idx:end_idx].astype(np.float64).copy()

    # Apply short linear fade-in/out to prevent clicks at slice edges
    fade_samples = min(int(sr * fade_ms / 1000.0), len(seg) // 4)
    if fade_samples > 1:
        seg[:fade_samples] *= np.linspace(0.0, 1.0, fade_samples)
        seg[-fade_samples:] *= np.linspace(1.0, 0.0, fade_samples)

    peak = float(np.max(np.abs(seg))) if seg.size else 0.0
    if peak > 1e-6:
        seg = np.clip(seg * (10.0 ** (target_peak_db / 20.0) / peak), -1.0, 1.0)

    dst.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(dst), seg, sr, subtype="PCM_16")

    rms = float(np.sqrt(np.mean(seg**2))) if seg.size else 0.0
    peak_after = float(np.max(np.abs(seg))) if seg.size else 0.0
    return {
        "file": str(dst),
        "start_sec": start_sec,
        "end_sec": end_sec,
        "duration_sec": round(len(seg) / float(sr), 3),
        "sample_rate": sr,
        "channels": 1,
        "rms_dbfs": round(20.0 * math.log10(rms), 2) if rms > 1e-12 else -120.0,
        "peak_dbfs": round(20.0 * math.log10(peak_after), 2) if peak_after > 1e-12 else -120.0,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Slice clean voice cloning reference clips and write voice_profile.json.")
    parser.add_argument("--input", required=True, help="Separated 24kHz mono vocal WAV path.")
    parser.add_argument("--output-dir", required=True, help="Voice asset directory.")
    parser.add_argument("--speaker", default="dashu", help="Speaker ID.")
    args = parser.parse_args()

    src = Path(args.input).resolve()
    out_dir = Path(args.output_dir).resolve()
    data, sr = sf.read(str(src), dtype="float64")
    if data.ndim > 1:
        data = data.mean(axis=1)

    profile = {
        "speaker_id": args.speaker,
        "language": "Chinese",
        "voice_style": "低沉磁性男声、情感旁白/口播风格、语速舒缓沉稳",
        "source_vocals": str(src),
        "clips": [],
    }

    for clip in DEFAULT_CLIPS:
        dst = out_dir / clip["filename"]
        meta = slice_and_save(data, sr, clip["start_sec"], clip["end_sec"], dst)
        meta.update({"id": clip["id"], "text": clip["text"], "usage": clip["usage"]})
        profile["clips"].append(meta)
        print(f"Saved {dst.name}: {meta['duration_sec']}s (rms={meta['rms_dbfs']} dBFS) | {clip['text'][:24]}...")

    # Write plain UTF-8 transcript & profile JSON for easy inspection and Git tracking
    (out_dir / "transcript.txt").write_text(DEFAULT_CLIPS[0]["text"] + "\n", encoding="utf-8")
    (out_dir / "ref_10s_transcript.txt").write_text(DEFAULT_CLIPS[1]["text"] + "\n", encoding="utf-8")
    profile_path = out_dir / "voice_profile.json"
    profile_path.write_text(json.dumps(profile, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote voice profile: {profile_path}")


if __name__ == "__main__":
    main()
