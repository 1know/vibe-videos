import fs from "node:fs";
import path from "node:path";

const SAMPLE_RATE = 44100;
const FPS = 30;
const WIDTH = 1920;
const HEIGHT = 1080;

const VIDEO_ROOT = path.resolve(import.meta.dirname, "..");
const AUDIO_DIR = path.join(VIDEO_ROOT, "public", "audio");
const SRC_DIR = path.join(VIDEO_ROOT, "src");
const ALIGNED_PATH = path.join(AUDIO_DIR, "tts-aligned.json");
const TIMELINE_PATH = path.join(SRC_DIR, "timeline.json");
const SRT_PATH = path.join(AUDIO_DIR, "subtitles.srt");

fs.mkdirSync(AUDIO_DIR, { recursive: true });
fs.mkdirSync(SRC_DIR, { recursive: true });

function formatSrtTime(ms) {
  const totalMs = Math.max(0, Math.round(ms));
  const hours = String(Math.floor(totalMs / 3600000)).padStart(2, "0");
  const mins = String(Math.floor((totalMs % 3600000) / 60000)).padStart(2, "0");
  const secs = String(Math.floor((totalMs % 60000) / 1000)).padStart(2, "0");
  const millis = String(totalMs % 1000).padStart(3, "0");
  return `${hours}:${mins}:${secs},${millis}`;
}

/**
 * 将原始带标点/英文空格的台词文本与强对齐词级时间戳逐一映射，
 * 输出带精确起止帧号的词元数组，供 Remotion 逐词卡拉 OK 高亮使用。
 */
function alignTextWithWords(fullText, words, segStartFrame, segEndFrame) {
  if (!words || words.length === 0) {
    return [{ text: fullText, startFrame: segStartFrame, endFrame: segEndFrame, isWord: true }];
  }

  const tokens = [];
  let cursor = 0;
  const fullLower = fullText.toLowerCase();

  for (const w of words) {
    const rawWord = String(w.text ?? "").trim();
    if (!rawWord) continue;

    const idx = fullLower.indexOf(rawWord.toLowerCase(), cursor);
    if (idx === -1) continue;

    const matchedText = fullText.slice(idx, idx + rawWord.length);
    const wordStartFrame = segStartFrame + Math.floor((w.offsetMs / 1000) * FPS);
    const wordEndFrame = Math.max(
      wordStartFrame + 1,
      segStartFrame + Math.ceil(((w.offsetMs + Math.max(40, w.durationMs)) / 1000) * FPS)
    );

    if (idx > cursor) {
      const punct = fullText.slice(cursor, idx);
      const prevEnd = tokens.length > 0 ? tokens[tokens.length - 1].endFrame : wordStartFrame;
      tokens.push({
        text: punct,
        startFrame: prevEnd,
        endFrame: wordStartFrame,
        isWord: false,
      });
    }

    tokens.push({
      text: matchedText,
      startFrame: wordStartFrame,
      endFrame: wordEndFrame,
      isWord: true,
    });
    cursor = idx + matchedText.length;
  }

  if (cursor < fullText.length) {
    const tail = fullText.slice(cursor);
    const prevEnd = tokens.length > 0 ? tokens[tokens.length - 1].endFrame : segStartFrame;
    tokens.push({
      text: tail,
      startFrame: prevEnd,
      endFrame: segEndFrame,
      isWord: false,
    });
  }

  return tokens;
}

/**
 * 在指定分镜的词元数组中查找关键词出现的起始帧，用于让画面卡片/流程节点随旁白精准触发。
 */
function findKeywordFrame(seg, keywords, fallbackRatio) {
  const joined = seg.text;
  for (const kw of keywords) {
    const charPos = joined.toLowerCase().indexOf(kw.toLowerCase());
    if (charPos !== -1) {
      let seen = 0;
      for (const tok of seg.tokens) {
        const nextSeen = seen + tok.text.length;
        if (charPos >= seen && charPos < nextSeen) {
          return tok.startFrame;
        }
        seen = nextSeen;
      }
    }
  }
  return seg.startFrame + Math.round(seg.durationFrames * fallbackRatio);
}

/**
 * 将 [-1, 1] 浮点采样编码为 16-bit PCM 单声道 WAV
 */
function writeWav(filePath, samples) {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buffer);
}

/**
 * 合成温暖克制的电影感环境配乐（Am9 -> Fmaj7 -> Cmaj7 -> G6），契合低沉磁性男声旁白
 */
function generateAmbientBgm(videoSeconds) {
  const duration = videoSeconds + 0.6;
  const totalSamples = Math.floor(SAMPLE_RATE * duration);
  const samples = new Float32Array(totalSamples);

  const chords = [
    { bass: 110.0, notes: [220.0, 261.63, 329.63, 392.0, 493.88] }, // Am9
    { bass: 87.31, notes: [174.61, 220.0, 261.63, 329.63] },        // Fmaj7
    { bass: 130.81, notes: [261.63, 329.63, 392.0, 493.88] },       // Cmaj7
    { bass: 98.0, notes: [196.0, 246.94, 293.66, 329.63] },         // G6
  ];
  const chordDur = 3.2;
  const numChords = Math.ceil(duration / chordDur);

  for (let c = 0; c < numChords; c++) {
    const chord = chords[c % chords.length];
    const startSec = c * chordDur;
    const startIdx = Math.floor(startSec * SAMPLE_RATE);
    const endIdx = Math.min(totalSamples, Math.floor((startSec + chordDur) * SAMPLE_RATE));

    for (let i = startIdx; i < endIdx; i++) {
      const localT = (i - startIdx) / SAMPLE_RATE;
      const t = i / SAMPLE_RATE;

      const attack = Math.min(1, localT / 0.35);
      const release = Math.min(1, Math.max(0, (chordDur - localT) / 0.45));
      const padEnv = attack * release;

      let value = 0.24 * Math.sin(2 * Math.PI * chord.bass * t) * padEnv;
      for (const freq of chord.notes) {
        const w = 2 * Math.PI * freq * t;
        value += 0.068 * (Math.sin(w) + 0.1 * Math.sin(2 * w)) * padEnv;
      }

      // 轻柔的慢速琶音点缀
      const stepDur = 0.4;
      const stepIdx = Math.floor(localT / stepDur);
      const stepT = localT - stepIdx * stepDur;
      const arpFreq = chord.notes[stepIdx % chord.notes.length] * 2;
      const pluckEnv = Math.exp(-stepT * 7.5) * Math.min(1, stepT / 0.012);
      value += 0.065 * Math.sin(2 * Math.PI * arpFreq * t) * pluckEnv;

      samples[i] += value;
    }
  }

  for (let i = 0; i < totalSamples; i++) {
    const t = i / SAMPLE_RATE;
    const fadeIn = Math.min(1, t / 0.65);
    const fadeOut = Math.min(1, Math.max(0, (duration - t) / 1.4));
    samples[i] = Math.tanh(samples[i] * fadeIn * fadeOut * 1.1) * 0.82;
  }
  return samples;
}

function generatePopSfx() {
  const duration = 0.16;
  const totalSamples = Math.floor(SAMPLE_RATE * duration);
  const samples = new Float32Array(totalSamples);
  let phase = 0;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / SAMPLE_RATE;
    const freq = 320 + 440 * (1 - Math.exp(-t * 26));
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    const env = Math.min(1, t / 0.008) * Math.exp(-t * 25);
    samples[i] = Math.sin(phase) * env * 0.62;
  }
  return samples;
}

function generateChimeSfx() {
  const duration = 1.4;
  const totalSamples = Math.floor(SAMPLE_RATE * duration);
  const samples = new Float32Array(totalSamples);
  const notes = [440.0, 523.25, 659.25, 880.0];
  notes.forEach((freq, idx) => {
    const offset = Math.floor(idx * 0.06 * SAMPLE_RATE);
    for (let i = offset; i < totalSamples; i++) {
      const t = (i - offset) / SAMPLE_RATE;
      const env = Math.min(1, t / 0.012) * Math.exp(-t * 3.2);
      samples[i] += (Math.sin(2 * Math.PI * freq * t) + 0.2 * Math.sin(4 * Math.PI * freq * t)) * env * 0.2;
    }
  });
  return samples;
}

if (!fs.existsSync(ALIGNED_PATH)) {
  console.error(`Missing ${ALIGNED_PATH}. Run scripts/audio/align_narration.py first.`);
  process.exit(1);
}

const aligned = JSON.parse(fs.readFileSync(ALIGNED_PATH, "utf8"));
if (!Array.isArray(aligned.segments) || aligned.segments.length < 3) {
  console.error("Expected at least 3 aligned narration segments in tts-aligned.json.");
  process.exit(1);
}

const segments = [];
let cursorFrame = 14; // 开场留 ~0.47s 标题弹出缓冲

function pushSegment(seg) {
  const durationFrames = Math.ceil((seg.durationMs / 1000) * FPS);
  const startFrame = cursorFrame;
  const startMs = Math.round((startFrame / FPS) * 1000);
  const endFrame = startFrame + durationFrames;

  const lastWord = seg.words?.[seg.words.length - 1];
  const speechEndMs = lastWord ? lastWord.offsetMs + lastWord.durationMs : seg.durationMs;
  const captionEndFrame = Math.min(
    endFrame + 6,
    startFrame + Math.ceil(((speechEndMs + 280) / 1000) * FPS)
  );

  const tokens = alignTextWithWords(seg.text, seg.words, startFrame, captionEndFrame);
  const entry = {
    id: seg.id,
    scene: seg.scene,
    text: seg.text,
    audioFile: seg.audioFile,
    startFrame,
    durationFrames,
    endFrame,
    captionEndFrame,
    startMs,
    durationMs: seg.durationMs,
    tokens,
    voiceRms30fps: seg.voiceRms30fps ?? [],
  };
  segments.push(entry);
  cursorFrame = endFrame;
  return entry;
}

// Act 1: Intro (seg-0)
const introStart = 0;
const s0 = pushSegment(aligned.segments[0]);
const introEnd = s0.endFrame + 14;

// Act 2: Pipeline (seg-1)
const pipelineStart = introEnd;
cursorFrame = pipelineStart + 10;
const s1 = pushSegment(aligned.segments[1]);
const pipelineEnd = s1.endFrame + 14;

// Act 3: Outro (seg-2+)
const outroStart = pipelineEnd;
cursorFrame = outroStart + 10;
let lastOutroSeg = pushSegment(aligned.segments[2]);
for (let i = 3; i < aligned.segments.length; i++) {
  cursorFrame += 10;
  lastOutroSeg = pushSegment(aligned.segments[i]);
}
const totalFrames = lastOutroSeg.endFrame + 36; // 结尾留 1.2s 配乐渐弱

// Act 2 三张分离阶段卡片随旁白关键词精准弹出与高亮
const pCard0Abs = Math.max(pipelineStart + 4, findKeywordFrame(s1, ["剥离", "背景音乐", "多阶段"], 0.08) - 4);
const pCard1Abs = Math.max(pCard0Abs + 12, findKeywordFrame(s1, ["歌声", "与歌声"], 0.44) - 3);
const pCard2Abs = Math.max(pCard1Abs + 12, findKeywordFrame(s1, ["干声", "提取", "参考"], 0.68) - 3);

// Act 3 三个视频闭环节点随旁白关键词精准切换高亮
const oNode0Abs = Math.max(outroStart + 4, findKeywordFrame(aligned.segments[2] ? segments[2] : lastOutroSeg, ["音频", "片段"], 0.08) - 3);
const oNode1Abs = Math.max(oNode0Abs + 15, findKeywordFrame(segments[2], ["时间轴", "字幕"], 0.38) - 3);
const oNode2Abs = Math.max(oNode1Abs + 15, findKeywordFrame(segments[2], ["Remotion", "渲染"], 0.66) - 3);

const sfx = [
  { file: "audio/pop.wav", frame: pCard0Abs, volume: 0.35 },
  { file: "audio/pop.wav", frame: pCard1Abs, volume: 0.35 },
  { file: "audio/pop.wav", frame: pCard2Abs, volume: 0.35 },
  { file: "audio/chime.wav", frame: outroStart, volume: 0.42 },
];

// 生成真实人声驱动的 30fps 声波能量数组
const levels = new Array(totalFrames).fill(0.08);
for (const seg of segments) {
  const rmsArr = seg.voiceRms30fps || [];
  for (let i = 0; i < rmsArr.length; i++) {
    const f = seg.startFrame + i;
    if (f >= 0 && f < totalFrames) {
      levels[f] = Number(Math.min(1, Math.max(0.08, rmsArr[i])).toFixed(3));
    }
  }
}

// 写出不含冗长 voiceRms30fps 的干净 timeline.json
const cleanSegments = segments.map(({ voiceRms30fps: _drop, ...rest }) => rest);

const timeline = {
  fps: FPS,
  width: WIDTH,
  height: HEIGHT,
  totalFrames,
  hasVoiceover: true,
  speaker: aligned.speaker,
  speakerDisplay: aligned.speakerDisplay,
  model: aligned.model,
  aligner: aligned.aligner,
  scenes: {
    intro: { start: introStart, duration: introEnd - introStart },
    pipeline: {
      start: pipelineStart,
      duration: pipelineEnd - pipelineStart,
      cardEnterRelativeFrames: [pCard0Abs - pipelineStart, pCard1Abs - pipelineStart, pCard2Abs - pipelineStart],
      cardActiveRanges: [
        [pCard0Abs, pCard1Abs - 1],
        [pCard1Abs, pCard2Abs - 1],
        [pCard2Abs, s1.captionEndFrame],
      ],
    },
    outro: {
      start: outroStart,
      duration: totalFrames - outroStart,
      nodeActiveRanges: [
        [oNode0Abs, oNode1Abs - 1],
        [oNode1Abs, oNode2Abs - 1],
        [oNode2Abs, totalFrames],
      ],
    },
  },
  segments: cleanSegments,
  sfx,
  levels,
};

const videoSeconds = totalFrames / FPS;
writeWav(path.join(AUDIO_DIR, "bgm.wav"), generateAmbientBgm(videoSeconds));
writeWav(path.join(AUDIO_DIR, "pop.wav"), generatePopSfx());
writeWav(path.join(AUDIO_DIR, "chime.wav"), generateChimeSfx());

const srtBlocks = cleanSegments.map((seg, i) => {
  const start = formatSrtTime(seg.startMs);
  const end = formatSrtTime((seg.captionEndFrame / FPS) * 1000);
  return `${i + 1}\n${start} --> ${end}\n${seg.text}`;
});
fs.writeFileSync(SRT_PATH, srtBlocks.join("\n\n") + "\n", "utf8");
fs.writeFileSync(TIMELINE_PATH, JSON.stringify(timeline, null, 2), "utf8");

console.log(`Built timeline: ${totalFrames} frames (${videoSeconds.toFixed(2)}s @ ${FPS}fps, ${WIDTH}x${HEIGHT})`);
for (const seg of cleanSegments) {
  console.log(
    `  [${seg.id.padEnd(6)}] frames ${String(seg.startFrame).padStart(3)}-${String(seg.endFrame).padStart(3)} (${(seg.startMs / 1000).toFixed(2)}s, dur ${(seg.durationMs / 1000).toFixed(2)}s, ${seg.tokens.filter((t) => t.isWord).length} words)`
  );
}
console.log(`Pipeline card trigger frames: [${pCard0Abs}, ${pCard1Abs}, ${pCard2Abs}]`);
console.log(`Outro node trigger frames:    [${oNode0Abs}, ${oNode1Abs}, ${oNode2Abs}]`);
console.log(`Wrote: ${TIMELINE_PATH}`);
console.log(`Wrote: ${SRT_PATH}`);
