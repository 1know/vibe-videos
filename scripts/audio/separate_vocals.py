"""
Multi-stage GPU vocal separation pipeline for voiceover/narration videos with BGM.

Designed for talking-head / narration videos whose BGM may contain BOTH instruments
AND background singing vocals (e.g. Chinese pop songs behind spoken voiceovers):
  Stage 0: Extract 44.1kHz stereo PCM WAV from input video/audio via FFmpeg.
  Stage 1: Vocal vs. Instrumental separation (Mel-Band RoFormer, SDR 12.6).
  Stage 2: Foreground Lead Speech vs. Background Singing Vocals (Mel-Band RoFormer Karaoke).
  Stage 3: De-reverb to obtain studio-dry vocals suitable for voice cloning (Dereverb Mel-Band RoFormer).
  Stage 4: Optional post-cleanup (gentle high-pass + peak normalization) and export 44.1kHz & 24kHz mono WAVs.

Usage:
  python scripts/audio/separate_vocals.py --input datasets/sounds/大树_带BGM.mp4 --name dashu
"""

from __future__ import annotations

import argparse
import json
import math
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Iterable

import numpy as np
import soundfile as sf


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_VOCAL_MODEL = "vocals_mel_band_roformer.ckpt"
DEFAULT_KARAOKE_MODEL = "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt"
DEFAULT_DEREVERB_MODEL = "dereverb_mel_band_roformer_anvuew_sdr_19.1729.ckpt"


def ensure_ffmpeg_on_path() -> str:
    """Ensure an `ffmpeg` executable is discoverable on PATH and return its path."""
    scripts_dir = Path(sys.executable).resolve().parent / "Scripts"
    if scripts_dir.is_dir():
        os.environ["PATH"] = str(scripts_dir) + os.pathsep + os.environ.get("PATH", "")

    found = shutil.which("ffmpeg")
    if found:
        return found

    try:
        import imageio_ffmpeg

        exe = Path(imageio_ffmpeg.get_ffmpeg_exe())
        if exe.is_file():
            target = scripts_dir / ("ffmpeg.exe" if os.name == "nt" else "ffmpeg")
            if scripts_dir.is_dir() and not target.exists():
                shutil.copy2(exe, target)
                return str(target)
            return str(exe)
    except Exception:
        pass

    raise RuntimeError(
        "FFmpeg not found. Install imageio-ffmpeg (`pip install imageio-ffmpeg`) or add ffmpeg to PATH."
    )


def audio_stats(wav_path: Path) -> dict:
    """Compute basic objective metrics (duration, sample rate, channels, RMS/peak dBFS)."""
    data, sr = sf.read(str(wav_path), always_2d=True)
    duration_sec = len(data) / float(sr)
    peak = float(np.max(np.abs(data))) if data.size else 0.0
    rms = float(np.sqrt(np.mean(data.astype(np.float64) ** 2))) if data.size else 0.0
    peak_db = round(20.0 * math.log10(peak), 2) if peak > 1e-12 else -120.0
    rms_db = round(20.0 * math.log10(rms), 2) if rms > 1e-12 else -120.0
    return {
        "file": str(wav_path),
        "duration_sec": round(duration_sec, 3),
        "sample_rate": int(sr),
        "channels": int(data.shape[1]),
        "peak_dbfs": peak_db,
        "rms_dbfs": rms_db,
    }


def run_ffmpeg(ffmpeg_bin: str, args: list[str]) -> None:
    cmd = [ffmpeg_bin, "-hide_banner", "-loglevel", "error", "-y", *args]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"FFmpeg failed ({res.returncode}): {res.stderr.strip()}")


def pick_stem(files: Iterable[str], output_dir: Path, input_stem: str, keywords: tuple[str, ...]) -> Path:
    """Pick the output file whose newly added suffix (excluding input_stem) matches any keyword."""
    resolved = [Path(f) if Path(f).is_absolute() else output_dir / f for f in files]
    prefix = input_stem.lower()
    for kw in keywords:
        for path in resolved:
            name_lower = path.name.lower()
            suffix = name_lower[len(prefix) :] if name_lower.startswith(prefix) else name_lower
            if kw in suffix:
                return path
    raise FileNotFoundError(
        f"None of {[p.name for p in resolved]} matched expected stem keywords {keywords} (after prefix '{input_stem}')"
    )


def separate_stage(
    input_wav: Path,
    model_filename: str,
    stage_dir: Path,
    model_dir: Path,
    target_keywords: tuple[str, ...],
    stage_label: str,
    clean_selected_name: str,
) -> tuple[Path, list[Path], float]:
    from audio_separator.separator import Separator

    if stage_dir.exists():
        shutil.rmtree(stage_dir)
    stage_dir.mkdir(parents=True, exist_ok=True)
    t0 = time.perf_counter()
    print(f"\n[{stage_label}] Model: {model_filename}")
    separator = Separator(
        model_file_dir=str(model_dir),
        output_dir=str(stage_dir),
        output_format="WAV",
        normalization_threshold=0.95,
    )
    separator.load_model(model_filename=model_filename)
    outputs = separator.separate(str(input_wav))
    elapsed = round(time.perf_counter() - t0, 2)

    resolved_outputs = [Path(f) if Path(f).is_absolute() else stage_dir / f for f in outputs]
    selected = pick_stem(outputs, stage_dir, input_wav.stem, target_keywords)
    clean_selected = stage_dir / clean_selected_name
    if selected.resolve() != clean_selected.resolve():
        shutil.copy2(selected, clean_selected)
    print(f"[{stage_label}] Done in {elapsed}s -> selected: {selected.name} (copied to {clean_selected.name})")
    for p in resolved_outputs:
        st = audio_stats(p)
        print(f"    - {p.name} ({st['duration_sec']}s, rms={st['rms_dbfs']} dBFS, peak={st['peak_dbfs']} dBFS)")
    return clean_selected, resolved_outputs, elapsed


def normalize_and_export(
    src_wav: Path,
    dst_wav: Path,
    sample_rate: int,
    ffmpeg_bin: str,
    highpass_hz: int = 65,
    target_peak_db: float = -1.0,
) -> dict:
    """Convert to mono 16-bit PCM WAV with gentle rumble filter and peak normalization."""
    dst_wav.parent.mkdir(parents=True, exist_ok=True)
    tmp_wav = dst_wav.with_suffix(".tmp.wav")
    af = f"highpass=f={highpass_hz}" if highpass_hz > 0 else "anull"
    run_ffmpeg(
        ffmpeg_bin,
        ["-i", str(src_wav), "-ac", "1", "-ar", str(sample_rate), "-af", af, "-c:a", "pcm_s16le", str(tmp_wav)],
    )
    data, sr = sf.read(str(tmp_wav), dtype="float64")
    peak = float(np.max(np.abs(data))) if data.size else 0.0
    if peak > 1e-6:
        target_amp = 10.0 ** (target_peak_db / 20.0)
        data = np.clip(data * (target_amp / peak), -1.0, 1.0)
    sf.write(str(dst_wav), data, sr, subtype="PCM_16")
    tmp_wav.unlink(missing_ok=True)
    return audio_stats(dst_wav)


def main() -> None:
    parser = argparse.ArgumentParser(description="Multi-stage vocal separation for voiceover/narration audio.")
    parser.add_argument("--input", required=True, help="Input video or audio file path.")
    parser.add_argument("--name", default=None, help="Speaker/clip folder name (defaults to input stem).")
    parser.add_argument("--output-dir", default=None, help="Curated output directory (default: assets/voices/<name>).")
    parser.add_argument("--work-dir", default=None, help="Intermediate stems directory (default: work/audio/<name>).")
    parser.add_argument(
        "--model-dir",
        default=str(PROJECT_ROOT / "models" / "audio-separator"),
        help="Model cache directory (gitignored).",
    )
    parser.add_argument("--vocal-model", default=DEFAULT_VOCAL_MODEL, help="Stage 1 vocal/instrumental model.")
    parser.add_argument(
        "--karaoke-model",
        default=DEFAULT_KARAOKE_MODEL,
        help="Stage 2 lead-vs-backing vocal model (pass 'none' to skip).",
    )
    parser.add_argument(
        "--dereverb-model",
        default=DEFAULT_DEREVERB_MODEL,
        help="Stage 3 dereverb model (pass 'none' to skip).",
    )
    parser.add_argument(
        "--denoise-model",
        default="none",
        help="Optional Stage 4 denoise model (e.g. denoise_mel_band_roformer_aufr33_sdr_27.9959.ckpt).",
    )
    args = parser.parse_args()

    input_path = Path(args.input).resolve()
    if not input_path.is_file():
        raise FileNotFoundError(f"Input file not found: {input_path}")

    clip_name = args.name or input_path.stem
    output_dir = Path(args.output_dir).resolve() if args.output_dir else PROJECT_ROOT / "assets" / "voices" / clip_name
    work_dir = Path(args.work_dir).resolve() if args.work_dir else PROJECT_ROOT / "work" / "audio" / clip_name
    model_dir = Path(args.model_dir).resolve()

    output_dir.mkdir(parents=True, exist_ok=True)
    work_dir.mkdir(parents=True, exist_ok=True)
    model_dir.mkdir(parents=True, exist_ok=True)

    ffmpeg_bin = ensure_ffmpeg_on_path()
    print(f"Input:  {input_path}")
    print(f"FFmpeg: {ffmpeg_bin}")
    print(f"Output: {output_dir}")
    print(f"Work:   {work_dir}")

    # Stage 0: Extract lossless 44.1kHz stereo WAV for RoFormer models
    raw_wav = work_dir / "00_raw_44k_stereo.wav"
    run_ffmpeg(ffmpeg_bin, ["-i", str(input_path), "-vn", "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(raw_wav)])
    raw_stats = audio_stats(raw_wav)
    print(f"\n[Stage 0: Extract] {raw_wav.name} ({raw_stats['duration_sec']}s, rms={raw_stats['rms_dbfs']} dBFS)")

    report: dict = {
        "input_file": str(input_path),
        "clip_name": clip_name,
        "raw_audio": raw_stats,
        "stages": [],
        "exports": {},
    }

    current_wav = raw_wav

    # Stage 1: Vocals vs. Instrumental BGM
    vocals_wav, s1_files, s1_sec = separate_stage(
        current_wav,
        args.vocal_model,
        work_dir / "01_vocal_vs_bgm",
        model_dir,
        target_keywords=("(vocals)", "vocals"),
        stage_label="Stage 1: Vocals vs BGM",
        clean_selected_name="stage1_vocals.wav",
    )
    report["stages"].append(
        {
            "stage": "vocal_vs_bgm",
            "model": args.vocal_model,
            "elapsed_sec": s1_sec,
            "selected": str(vocals_wav),
            "outputs": [audio_stats(p) for p in s1_files],
        }
    )
    current_wav = vocals_wav

    # Stage 2: Lead Spoken Voice vs. Background Singing Vocals
    if args.karaoke_model.lower() != "none":
        lead_wav, s2_files, s2_sec = separate_stage(
            current_wav,
            args.karaoke_model,
            work_dir / "02_lead_vs_backing",
            model_dir,
            target_keywords=("(vocals)", "vocals"),
            stage_label="Stage 2: Lead vs Backing Vocals",
            clean_selected_name="stage2_lead.wav",
        )
        report["stages"].append(
            {
                "stage": "lead_vs_backing",
                "model": args.karaoke_model,
                "elapsed_sec": s2_sec,
                "selected": str(lead_wav),
                "outputs": [audio_stats(p) for p in s2_files],
            }
        )
        current_wav = lead_wav

    # Stage 3: De-reverb (strip room/cinematic reverb for cleaner cloning reference)
    if args.dereverb_model.lower() != "none":
        dry_wav, s3_files, s3_sec = separate_stage(
            current_wav,
            args.dereverb_model,
            work_dir / "03_dereverb",
            model_dir,
            target_keywords=("(noreverb)", "noreverb", "dry"),
            stage_label="Stage 3: De-reverb",
            clean_selected_name="stage3_dry.wav",
        )
        report["stages"].append(
            {
                "stage": "dereverb",
                "model": args.dereverb_model,
                "elapsed_sec": s3_sec,
                "selected": str(dry_wav),
                "outputs": [audio_stats(p) for p in s3_files],
            }
        )
        current_wav = dry_wav

    # Stage 4: Optional De-noise
    if args.denoise_model.lower() != "none":
        clean_wav, s4_files, s4_sec = separate_stage(
            current_wav,
            args.denoise_model,
            work_dir / "04_denoise",
            model_dir,
            target_keywords=("(dry)", "dry", "no noise"),
            stage_label="Stage 4: De-noise",
            clean_selected_name="stage4_clean.wav",
        )
        report["stages"].append(
            {
                "stage": "denoise",
                "model": args.denoise_model,
                "elapsed_sec": s4_sec,
                "selected": str(clean_wav),
                "outputs": [audio_stats(p) for p in s4_files],
            }
        )
        current_wav = clean_wav

    # Export curated clean vocal tracks (44.1kHz archive + 24kHz mono TTS-ready)
    out_44k = output_dir / f"{clip_name}_vocals_44k.wav"
    out_24k = output_dir / f"{clip_name}_vocals_24k.wav"
    report["exports"]["vocals_44k"] = normalize_and_export(current_wav, out_44k, 44100, ffmpeg_bin)
    report["exports"]["vocals_24k"] = normalize_and_export(current_wav, out_24k, 24000, ffmpeg_bin)

    # Also export Stage 1 & Stage 2 intermediates at 24kHz mono for A/B listening comparison
    out_s1_24k = work_dir / f"{clip_name}_stage1_vocals_24k.wav"
    report["exports"]["stage1_vocals_24k"] = normalize_and_export(vocals_wav, out_s1_24k, 24000, ffmpeg_bin)
    if args.karaoke_model.lower() != "none":
        out_s2_24k = work_dir / f"{clip_name}_stage2_lead_24k.wav"
        report["exports"]["stage2_lead_24k"] = normalize_and_export(lead_wav, out_s2_24k, 24000, ffmpeg_bin)

    report_path = output_dir / "separation_report.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\n=== Separation Complete ===")
    print(f"Final 44.1kHz mono vocal: {out_44k}")
    print(f"Final 24kHz mono vocal:   {out_24k}")
    print(f"Report:                   {report_path}")


if __name__ == "__main__":
    main()
