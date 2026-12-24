<#
.SYNOPSIS
  One-command end-to-end pipeline: Voice Cloning -> Forced Alignment -> Timeline -> Remotion 1080p Render -> FFmpeg Mux.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/build_video_demo.ps1
  powershell -ExecutionPolicy Bypass -File scripts/build_video_demo.ps1 -SkipClone
#>
param(
  [string]$ScriptJson = "scripts/audio/sample_narration.json",
  [string]$AudioOutDir = "outputs/audio/dashu_demo",
  [string]$ChromeExe = "C:\Program Files\Google\Chrome\Application\chrome.exe",
  [switch]$SkipClone
)

$ErrorActionPreference = "Stop"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
$Py = if ($env:CONDA_PREFIX -and (Test-Path (Join-Path $env:CONDA_PREFIX "python.exe"))) {
  Join-Path $env:CONDA_PREFIX "python.exe"
} elseif (Test-Path (Join-Path $env:USERPROFILE "miniconda3\envs\vibe-videos\python.exe")) {
  Join-Path $env:USERPROFILE "miniconda3\envs\vibe-videos\python.exe"
} else {
  "python"
}

Push-Location $Root
try {
  if (-not $SkipClone) {
    Write-Host "`n[1/5] Synthesizing cloned voice narration (Qwen3-TTS)..." -ForegroundColor Cyan
    & $Py "scripts/audio/synthesize_voice_clone.py" --script $ScriptJson --out-dir $AudioOutDir
    if ($LASTEXITCODE -ne 0) { throw "Voice synthesis failed." }
  }

  Write-Host "`n[2/5] Running forced word-level alignment & breath trim (Qwen3-ForcedAligner)..." -ForegroundColor Cyan
  & $Py "scripts/audio/align_narration.py" --manifest (Join-Path $AudioOutDir "narration_manifest.json") --video-public "video/public"
  if ($LASTEXITCODE -ne 0) { throw "Forced alignment failed." }

  Write-Host "`n[3/5] Building audio-driven timeline, BGM & SFX..." -ForegroundColor Cyan
  npm --prefix "video" run build:timeline
  if ($LASTEXITCODE -ne 0) { throw "Timeline build failed." }

  Write-Host "`n[4/5] Rendering 1080p frames with Remotion..." -ForegroundColor Cyan
  if (Test-Path $ChromeExe) {
    npm --prefix "video" run render:frames -- --browser-executable="$ChromeExe"
  } else {
    npm --prefix "video" run render:frames
  }
  if ($LASTEXITCODE -ne 0) { throw "Remotion frame render failed." }

  Write-Host "`n[5/5] Muxing video frames + cloned narration + ducked BGM..." -ForegroundColor Cyan
  npm --prefix "video" run mux
  if ($LASTEXITCODE -ne 0) { throw "FFmpeg mux failed." }

  Remove-Item "video/out/frames" -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host "`nDone! Output video: outputs/video/dashu_demo.mp4" -ForegroundColor Green
} finally {
  Pop-Location
}
