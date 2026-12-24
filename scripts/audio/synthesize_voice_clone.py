"""
Zero-shot voice cloning synthesis using Qwen3-TTS (Base models) on local GPU.

Supports two modes:
  1. Single sentence synthesis:
       python scripts/audio/synthesize_voice_clone.py ^
         --ref-audio assets/voices/dashu/dashu_ref_10s.wav ^
         --ref-text-file assets/voices/dashu/ref_10s_transcript.txt ^
         --text "这是一段测试旁白。" ^
         --out outputs/audio/test.wav

  2. Video narration script batch mode (outputs per-segment WAVs, stitched full WAV,
     SRT subtitles, and narration_manifest.json ready for Remotion timeline sync):
       python scripts/audio/synthesize_voice_clone.py ^
         --script scripts/audio/sample_narration.json ^
         --out-dir outputs/audio/dashu_demo
"""

from __future__ import annotations

import argparse
import json
import os
import time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MODEL_ID = "Qwen/Qwen3-TTS-12Hz-1.7B-Base"


def resolve_path(p: str | Path) -> Path:
    path = Path(p)
    return path if path.is_absolute() else (PROJECT_ROOT / path).resolve()


def format_srt_time(ms: int) -> str:
    ms = max(0, int(round(ms)))
    hours, rem = divmod(ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    seconds, millis = divmod(rem, 1_000)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d},{millis:03d}"


def normalize_peak(wav: np.ndarray, target_peak_db: float = -1.0) -> np.ndarray:
    wav = np.asarray(wav, dtype=np.float32)
    if wav.ndim > 1:
        wav = wav.mean(axis=-1)
    peak = float(np.max(np.abs(wav))) if wav.size else 0.0
    if peak > 1e-6:
        wav = np.clip(wav * (10.0 ** (target_peak_db / 20.0) / peak), -1.0, 1.0)
    return wav


def load_ref_audio_tuple(wav_path: Path) -> tuple[np.ndarray, int]:
    """Load reference WAV as mono float32 numpy tuple to avoid external sox binary calls."""
    data, sr = sf.read(str(wav_path), dtype="float32")
    if data.ndim > 1:
        data = data.mean(axis=1)
    return data, int(sr)


def main() -> None:
    parser = argparse.ArgumentParser(description="Zero-shot voice cloning narration synthesizer (Qwen3-TTS).")
    parser.add_argument("--model", default=DEFAULT_MODEL_ID, help="HuggingFace model ID or local path.")
    parser.add_argument(
        "--cache-dir",
        default=str(PROJECT_ROOT / "models" / "huggingface"),
        help="Local HuggingFace cache directory (gitignored).",
    )
    parser.add_argument("--script", default=None, help="JSON narration script file for batch video synthesis.")
    parser.add_argument("--ref-audio", default=None, help="Reference clean vocal WAV path (5-15s).")
    parser.add_argument("--ref-text", default=None, help="Exact transcript of the reference audio.")
    parser.add_argument("--ref-text-file", default=None, help="UTF-8 text file containing reference transcript.")
    parser.add_argument("--language", default="Chinese", help="Target synthesis language (default: Chinese).")
    parser.add_argument("--text", default=None, help="Single text string to synthesize.")
    parser.add_argument("--out", default=None, help="Output WAV path for single-text mode.")
    parser.add_argument("--out-dir", default=str(PROJECT_ROOT / "outputs" / "audio" / "demo"), help="Output directory for batch mode.")
    parser.add_argument("--x-vector-only", action="store_true", help="Use speaker embedding only (does not require ref_text).")
    parser.add_argument("--seed", type=int, default=42, help="Random seed for reproducible speech generation.")
    args = parser.parse_args()

    # Keep downloaded weights inside gitignored models/ folder
    cache_dir = resolve_path(args.cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault("HF_HOME", str(cache_dir))

    script_cfg = None
    if args.script:
        script_path = resolve_path(args.script)
        script_cfg = json.loads(script_path.read_text(encoding="utf-8"))

    ref_audio_arg = args.ref_audio or (script_cfg.get("ref_audio") if script_cfg else None)
    if not ref_audio_arg:
        raise ValueError("Provide --ref-audio or set 'ref_audio' in --script JSON.")
    ref_audio_path = resolve_path(ref_audio_arg)
    if not ref_audio_path.is_file():
        raise FileNotFoundError(f"Reference audio not found: {ref_audio_path}")

    ref_text = args.ref_text
    ref_text_file = args.ref_text_file or (script_cfg.get("ref_text_file") if script_cfg else None)
    if not ref_text and ref_text_file:
        ref_text = resolve_path(ref_text_file).read_text(encoding="utf-8").strip()
    if not args.x_vector_only and not ref_text:
        raise ValueError("Provide --ref-text / --ref-text-file (or pass --x-vector-only).")

    language = args.language if not script_cfg else script_cfg.get("language", args.language)

    from qwen_tts import Qwen3TTSModel

    # Prefer local downloaded directory under models/<repo_name> if present (e.g. from ModelScope)
    model_source = args.model
    local_candidate = PROJECT_ROOT / "models" / Path(args.model).name
    if not Path(model_source).is_dir() and local_candidate.is_dir():
        model_source = str(local_candidate)

    device = "cuda:0" if torch.cuda.is_available() else "cpu"
    dtype = torch.bfloat16 if device.startswith("cuda") else torch.float32
    print(f"Loading {model_source} on {device} (dtype={dtype}, attn=sdpa)...")
    t_load = time.perf_counter()
    model = Qwen3TTSModel.from_pretrained(
        model_source,
        device_map=device,
        dtype=dtype,
        attn_implementation="sdpa",
        cache_dir=str(cache_dir),
    )
    print(f"Model loaded in {time.perf_counter() - t_load:.2f}s")

    ref_tuple = load_ref_audio_tuple(ref_audio_path)
    print(f"Extracting reusable voice clone prompt from {ref_audio_path.name} ({len(ref_tuple[0]) / ref_tuple[1]:.2f}s)...")
    t_prompt = time.perf_counter()
    voice_prompt = model.create_voice_clone_prompt(
        ref_audio=ref_tuple,
        ref_text=None if args.x_vector_only else ref_text,
        x_vector_only_mode=args.x_vector_only,
    )
    print(f"Voice prompt created in {time.perf_counter() - t_prompt:.2f}s")

    torch.manual_seed(args.seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(args.seed)

    # Mode 1: Single utterance
    if args.text:
        out_path = resolve_path(args.out or (PROJECT_ROOT / "outputs" / "audio" / "cloned_single.wav"))
        out_path.parent.mkdir(parents=True, exist_ok=True)
        t0 = time.perf_counter()
        wavs, sr = model.generate_voice_clone(
            text=args.text,
            language=language,
            voice_clone_prompt=voice_prompt,
        )
        wav = normalize_peak(wavs[0])
        sf.write(str(out_path), wav, sr, subtype="PCM_16")
        dur = len(wav) / float(sr)
        print(f"Synthesized {out_path} ({dur:.2f}s audio in {time.perf_counter() - t0:.2f}s)")
        return

    # Mode 2: Batch video narration script
    if not script_cfg or not script_cfg.get("segments"):
        raise ValueError("Provide either --text (single mode) or --script (batch mode with 'segments').")

    out_dir = resolve_path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    pause_ms = int(script_cfg.get("pause_ms", 450))
    speaker = script_cfg.get("speaker", ref_audio_path.stem)

    stitched_chunks: list[np.ndarray] = []
    manifest_segments: list[dict] = []
    srt_blocks: list[str] = []
    cursor_ms = 300  # small 300ms intro lead-in matching Remotion video demo
    sample_rate = None

    for idx, seg in enumerate(script_cfg["segments"]):
        seg_id = seg.get("id", f"seg-{idx}")
        seg_text = seg["text"].strip()
        seg_lang = seg.get("language", language)
        seg_file = out_dir / f"{seg_id}.wav"

        t0 = time.perf_counter()
        wavs, sr = model.generate_voice_clone(
            text=seg_text,
            language=seg_lang,
            voice_clone_prompt=voice_prompt,
        )
        sample_rate = int(sr)
        wav = normalize_peak(wavs[0])
        sf.write(str(seg_file), wav, sample_rate, subtype="PCM_16")

        dur_ms = int(round(len(wav) / float(sample_rate) * 1000))
        start_ms = cursor_ms
        end_ms = start_ms + dur_ms
        gen_sec = round(time.perf_counter() - t0, 2)
        print(f"  [{seg_id}] {dur_ms / 1000:.2f}s audio (gen {gen_sec}s) | {seg_text}")

        if idx == 0:
            stitched_chunks.append(np.zeros(int(round(sample_rate * start_ms / 1000.0)), dtype=np.float32))
        else:
            stitched_chunks.append(np.zeros(int(round(sample_rate * pause_ms / 1000.0)), dtype=np.float32))
        stitched_chunks.append(wav)

        manifest_segments.append(
            {
                "id": seg_id,
                "scene": seg.get("scene", "default"),
                "text": seg_text,
                "audioFile": str(seg_file.relative_to(PROJECT_ROOT)).replace("\\", "/"),
                "startMs": start_ms,
                "endMs": end_ms,
                "durationMs": dur_ms,
                "generationSec": gen_sec,
            }
        )
        srt_blocks.append(f"{idx + 1}\n{format_srt_time(start_ms)} --> {format_srt_time(end_ms)}\n{seg_text}\n")
        cursor_ms = end_ms + pause_ms

    assert sample_rate is not None
    # Add 500ms trailing breath
    stitched_chunks.append(np.zeros(int(round(sample_rate * 0.5)), dtype=np.float32))
    full_wav = np.concatenate(stitched_chunks)
    full_path = out_dir / f"{speaker}_full_narration.wav"
    sf.write(str(full_path), full_wav, sample_rate, subtype="PCM_16")

    srt_path = out_dir / "subtitles.srt"
    srt_path.write_text("\n".join(srt_blocks), encoding="utf-8")

    manifest = {
        "speaker": speaker,
        "model": args.model,
        "ref_audio": str(ref_audio_path.relative_to(PROJECT_ROOT)).replace("\\", "/"),
        "ref_text": ref_text,
        "sample_rate": sample_rate,
        "total_duration_ms": int(round(len(full_wav) / float(sample_rate) * 1000)),
        "full_audio": str(full_path.relative_to(PROJECT_ROOT)).replace("\\", "/"),
        "subtitles_srt": str(srt_path.relative_to(PROJECT_ROOT)).replace("\\", "/"),
        "segments": manifest_segments,
    }
    manifest_path = out_dir / "narration_manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\n=== Voice Cloning Synthesis Complete ===")
    print(f"Full narration WAV: {full_path} ({manifest['total_duration_ms'] / 1000:.2f}s)")
    print(f"SRT subtitles:      {srt_path}")
    print(f"Manifest JSON:      {manifest_path}")


if __name__ == "__main__":
    main()
