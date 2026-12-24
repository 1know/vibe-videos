import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const VIDEO_ROOT = path.resolve(import.meta.dirname, "..");
const PROJECT_ROOT = path.resolve(VIDEO_ROOT, "..");
const FRAMES_DIR = path.join(VIDEO_ROOT, "out", "frames");
const PUBLIC_DIR = path.join(VIDEO_ROOT, "public");
const TIMELINE_PATH = path.join(VIDEO_ROOT, "src", "timeline.json");
const OUTPUT_DIR = path.join(PROJECT_ROOT, "outputs", "video");
const OUTPUT_MP4 = path.join(OUTPUT_DIR, "dashu_demo.mp4");

fs.mkdirSync(OUTPUT_DIR, { recursive: true });

function resolveFfmpeg() {
  const candidates = [
    process.env.FFMPEG_BIN,
    process.env.CONDA_PREFIX ? path.join(process.env.CONDA_PREFIX, "Scripts", "ffmpeg.exe") : null,
    path.join(os.homedir(), "miniconda3", "envs", "vibe-videos", "Scripts", "ffmpeg.exe"),
  ].filter(Boolean);

  for (const bin of candidates) {
    if (fs.existsSync(bin)) {
      return { ffmpeg: bin, cwd: path.dirname(bin) };
    }
  }
  if (process.platform === "win32") {
    try {
      const dir = require("@remotion/compositor-win32-x64-msvc").dir;
      return { ffmpeg: path.join(dir, "ffmpeg.exe"), cwd: dir };
    } catch {
      // fall through
    }
  }
  return { ffmpeg: "ffmpeg", cwd: VIDEO_ROOT };
}

function detectFramePattern(framesDir) {
  if (!fs.existsSync(framesDir)) {
    throw new Error(`Missing frames directory: ${framesDir}. Run \`npm run render:frames\` first.`);
  }
  const files = fs.readdirSync(framesDir).filter((f) => /^element-\d+\.(jpe?g|png)$/i.test(f)).sort();
  if (files.length === 0) {
    throw new Error(`No rendered element-*.jpeg frames found in ${framesDir}.`);
  }
  const match = files[0].match(/^element-(\d+)\.(\w+)$/i);
  const digits = match[1].length;
  const ext = match[2];
  return {
    pattern: path.join(framesDir, `element-%0${digits}d.${ext}`),
    count: files.length,
    startNumber: parseInt(match[1], 10),
  };
}

const timeline = JSON.parse(fs.readFileSync(TIMELINE_PATH, "utf8"));
const fps = timeline.fps;
const totalSec = (timeline.totalFrames / fps).toFixed(3);
const bgmVol = timeline.hasVoiceover ? 0.13 : 0.6;

const frameInfo = detectFramePattern(FRAMES_DIR);
console.log(`Found ${frameInfo.count} rendered frames (${frameInfo.pattern})`);

const inputs = [
  "-framerate", String(fps),
  "-start_number", String(frameInfo.startNumber),
  "-i", frameInfo.pattern,
  "-i", path.join(PUBLIC_DIR, "audio", "bgm.wav"),
];

const filters = [
  `[1:a]aresample=44100,aformat=channel_layouts=stereo,volume=${bgmVol},atrim=0:${totalSec}[a0]`,
];
const mixLabels = ["[a0]"];
let inputIdx = 2;

for (const item of timeline.sfx) {
  const delayMs = Math.round((item.frame / fps) * 1000);
  inputs.push("-i", path.join(PUBLIC_DIR, item.file));
  const label = `[a${inputIdx}]`;
  filters.push(
    `[${inputIdx}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${item.volume},adelay=${delayMs}|${delayMs}${label}`
  );
  mixLabels.push(label);
  inputIdx++;
}

for (const seg of timeline.segments) {
  if (!seg.audioFile) continue;
  const delayMs = seg.startMs;
  inputs.push("-i", path.join(PUBLIC_DIR, seg.audioFile));
  const label = `[a${inputIdx}]`;
  filters.push(
    `[${inputIdx}:a]aresample=44100,aformat=channel_layouts=stereo,volume=1.0,adelay=${delayMs}|${delayMs}${label}`
  );
  mixLabels.push(label);
  inputIdx++;
}

filters.push(
  `${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=first:normalize=0,atrim=0:${totalSec},alimiter=limit=0.95[aout]`
);

const { ffmpeg, cwd } = resolveFfmpeg();
console.log(`Using FFmpeg: ${ffmpeg}`);

const args = [
  "-hide_banner",
  "-loglevel", "error",
  "-y",
  ...inputs,
  "-filter_complex", filters.join(";"),
  "-map", "0:v",
  "-map", "[aout]",
  "-c:v", "libx264",
  "-pix_fmt", "yuv420p",
  "-color_range", "tv",
  "-colorspace", "bt709",
  "-color_primaries", "bt709",
  "-color_trc", "bt709",
  "-crf", "17",
  "-preset", "medium",
  "-movflags", "+faststart",
  "-c:a", "aac",
  "-b:a", "192k",
  "-shortest",
  OUTPUT_MP4,
];

const res = spawnSync(ffmpeg, args, { cwd, encoding: "utf8" });
if (res.status !== 0) {
  console.error("FFmpeg mux failed:", res.status, res.stderr);
  process.exit(res.status ?? 1);
}

const stat = fs.statSync(OUTPUT_MP4);
console.log(`Muxed MP4 successfully: ${OUTPUT_MP4} (${(stat.size / (1024 * 1024)).toFixed(2)} MB, ${totalSec}s)`);
