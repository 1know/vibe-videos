import React from "react";
import { Audio } from "@remotion/media";
import {
  AbsoluteFill,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import timeline from "./timeline.json";

const FONT_FAMILY =
  '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", system-ui, -apple-system, sans-serif';
const MONO_FONT = '"JetBrains Mono", "Cascadia Code", Consolas, monospace';

const SEPARATION_STAGES = [
  {
    index: "01",
    tag: "STAGE 1 · VOCALS",
    title: "剥离乐器伴奏",
    model: "vocals_mel_band_roformer",
    desc: "将原始 44.1kHz 音轨中的钢琴、鼓点与环境配乐完整剥离，保留全部人声频段。",
    accent: "#38bdf8",
  },
  {
    index: "02",
    tag: "STAGE 2 · KARAOKE",
    title: "剔除背景歌声",
    model: "mel_band_roformer_karaoke",
    desc: "针对“带流行歌曲演唱的 BGM”痛点，将前景口播人声与背景歌手人声彻底分离。",
    accent: "#f59e0b",
  },
  {
    index: "03",
    tag: "STAGE 3 · DEREVERB",
    title: "去混响提干声",
    model: "dereverb_mel_band_roformer",
    desc: "消除混响尾音与底噪（气口静默 -240\u00A0dB），切出 10 秒录音棚级克隆参考声纹。",
    accent: "#34d399",
  },
];

const OUTRO_NODES = [
  {
    step: "STEP 01",
    title: "零样本克隆旁白",
    detail: "Qwen3-TTS 1.7B-Base",
    sub: "10s 干声提取声纹 · 批量生成分镜 WAV",
    accent: "#f59e0b",
  },
  {
    step: "STEP 02",
    title: "词级强制对齐",
    detail: "Qwen3-ForcedAligner 0.6B",
    sub: "逐字毫秒级时间戳 · 自动去句首气口",
    accent: "#38bdf8",
  },
  {
    step: "STEP 03",
    title: "代码渲染成片",
    detail: "Remotion 4 + FFmpeg",
    sub: "语音驱动 timeline.json · BGM 闪避混音",
    accent: "#34d399",
  },
];

function formatTimecode(frame: number, fps: number): string {
  const totalSec = frame / fps;
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const tenths = Math.floor((totalSec * 10) % 10);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

const VoiceVisualizer: React.FC<{
  level: number;
  frame: number;
  barCount?: number;
  height?: number;
  accentA?: string;
  accentB?: string;
}> = ({
  level,
  frame,
  barCount = 36,
  height = 84,
  accentA = "#38bdf8",
  accentB = "#f59e0b",
}) => {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        height,
      }}
    >
      {Array.from({ length: barCount }).map((_, idx) => {
        const normPos = idx / (barCount - 1);
        const centerWeight = 1 - Math.abs(normPos - 0.5) * 1.7;
        const harmonic =
          0.55 +
          0.45 *
            Math.abs(
              Math.sin(frame * 0.27 + idx * 0.58) * Math.cos(frame * 0.13 - idx * 0.29)
            );
        const dynamicH = Math.max(
          10,
          12 + (level * (height - 16) * harmonic + 8) * Math.max(0.22, centerWeight)
        );
        const isWarm = normPos > 0.5;
        return (
          <div
            key={idx}
            style={{
              width: 7,
              height: dynamicH,
              borderRadius: 999,
              background: `linear-gradient(180deg, ${isWarm ? accentB : accentA}, ${
                isWarm ? "#fbbf24" : "#818cf8"
              })`,
              opacity: 0.4 + 0.6 * Math.max(0.2, centerWeight),
              boxShadow:
                level > 0.3
                  ? `0 0 12px ${isWarm ? "rgba(245,158,11,0.35)" : "rgba(56,189,248,0.35)"}`
                  : "none",
            }}
          />
        );
      })}
    </div>
  );
};

const SceneIntro: React.FC<{ level: number; durationInFrames: number }> = ({
  level,
  durationInFrames,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const heroSpring = spring({ frame, fps, config: { damping: 14, stiffness: 115 } });
  const subOpacity = interpolate(frame, [12, 28], [0, 1], { extrapolateRight: "clamp" });
  const subY = interpolate(frame, [12, 28], [24, 0], { extrapolateRight: "clamp" });
  const chipsOpacity = interpolate(frame, [24, 42], [0, 1], { extrapolateRight: "clamp" });
  const exitOpacity = interpolate(frame, [durationInFrames - 14, durationInFrames - 2], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const chips = [
    { label: "原素材：大树_带BGM.mp4", color: "#94a3b8" },
    { label: "→", color: "#475569" },
    { label: "Mel-Band RoFormer 三阶段分离", color: "#38bdf8" },
    { label: "→", color: "#475569" },
    { label: "Qwen3-TTS 1.7B 零样本克隆", color: "#f59e0b" },
  ];

  return (
    <AbsoluteFill
      style={{
        justifyContent: "center",
        alignItems: "center",
        padding: "110px 120px 180px",
        opacity: exitOpacity,
      }}
    >
      <div
        style={{
          padding: "10px 26px",
          borderRadius: 999,
          border: "1px solid rgba(245, 158, 11, 0.45)",
          background: "rgba(245, 158, 11, 0.12)",
          color: "#fbbf24",
          fontSize: 22,
          fontWeight: 700,
          letterSpacing: 2.2,
          marginBottom: 30,
          transform: `scale(${heroSpring})`,
        }}
      >
        CLONED VOICE NARRATION · ZERO-SHOT DEMO
      </div>

      <h1
        style={{
          margin: 0,
          fontSize: 96,
          fontWeight: 800,
          color: "#f8fafc",
          letterSpacing: -1.5,
          textAlign: "center",
          transform: `scale(${0.88 + 0.12 * heroSpring})`,
        }}
      >
        AI 音视频自动化闭环
      </h1>

      <p
        style={{
          marginTop: 24,
          marginBottom: 46,
          fontSize: 34,
          color: "#cbd5e1",
          opacity: subOpacity,
          transform: `translateY(${subY}px)`,
          textAlign: "center",
        }}
      >
        带歌声 BGM 人声分离 × 本地 GPU 音色克隆 × 词级对齐视频渲染
      </p>

      <div
        style={{
          padding: "24px 44px",
          borderRadius: 24,
          background: "rgba(15, 23, 42, 0.72)",
          border: "1px solid rgba(148, 163, 184, 0.22)",
          boxShadow: "0 20px 50px rgba(0, 0, 0, 0.4)",
          opacity: subOpacity,
          marginBottom: 36,
        }}
      >
        <VoiceVisualizer level={level} frame={frame} barCount={40} height={84} />
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          opacity: chipsOpacity,
          flexWrap: "wrap",
          justifyContent: "center",
        }}
      >
        {chips.map((c, idx) =>
          c.label === "→" ? (
            <span key={idx} style={{ color: c.color, fontSize: 24, fontWeight: 700 }}>
              →
            </span>
          ) : (
            <div
              key={idx}
              style={{
                padding: "10px 20px",
                borderRadius: 12,
                background: "rgba(15, 23, 42, 0.8)",
                border: `1px solid ${c.color}55`,
                color: c.color,
                fontSize: 21,
                fontWeight: 600,
              }}
            >
              {c.label}
            </div>
          )
        )}
      </div>
    </AbsoluteFill>
  );
};

const ScenePipeline: React.FC<{
  sceneStartFrame: number;
  durationInFrames: number;
  cardEnterRelativeFrames: number[];
  cardActiveRanges: number[][];
}> = ({ sceneStartFrame, durationInFrames, cardEnterRelativeFrames, cardActiveRanges }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const absFrame = sceneStartFrame + frame;

  const headingOpacity = interpolate(frame, [0, 14], [0, 1], { extrapolateRight: "clamp" });
  const exitOpacity = interpolate(frame, [durationInFrames - 14, durationInFrames - 2], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill
      style={{
        padding: "120px 110px 200px",
        justifyContent: "center",
        opacity: exitOpacity,
      }}
    >
      <div style={{ textAlign: "center", marginBottom: 48, opacity: headingOpacity }}>
        <div
          style={{
            fontSize: 20,
            fontWeight: 700,
            letterSpacing: 2.5,
            color: "#38bdf8",
            marginBottom: 12,
          }}
        >
          MULTI-STAGE VOCAL EXTRACTION · RTX 5070
        </div>
        <div style={{ fontSize: 56, fontWeight: 800, color: "#f8fafc" }}>
          三阶段人声分离 · 剥离伴奏与背景歌声
        </div>
      </div>

      <div style={{ display: "flex", gap: 36, justifyContent: "center", alignItems: "stretch" }}>
        {SEPARATION_STAGES.map((stage, idx) => {
          const enterFrame = cardEnterRelativeFrames[idx] ?? idx * 20;
          const [activeStart, activeEnd] = cardActiveRanges[idx] ?? [0, 0];
          const isActive = absFrame >= activeStart && absFrame <= activeEnd;
          const hasEntered = frame >= enterFrame;

          const pop = spring({
            frame: Math.max(0, frame - enterFrame),
            fps,
            config: { damping: 14, stiffness: 135 },
          });
          const translateY = interpolate(pop, [0, 1], [54, 0]);

          return (
            <div
              key={stage.index}
              style={{
                flex: 1,
                padding: "38px 34px",
                borderRadius: 28,
                background: isActive ? "rgba(30, 41, 59, 0.94)" : "rgba(15, 23, 42, 0.74)",
                border: isActive
                  ? `2.5px solid ${stage.accent}`
                  : `1.5px solid ${stage.accent}44`,
                boxShadow: isActive
                  ? `0 24px 65px ${stage.accent}33`
                  : "0 18px 46px rgba(0, 0, 0, 0.35)",
                opacity: hasEntered ? (isActive ? pop : pop * 0.84) : 0,
                transform: `translateY(${translateY + (isActive ? -8 : 0)}px) scale(${
                  (0.94 + 0.06 * pop) * (isActive ? 1.025 : 1)
                })`,
                display: "flex",
                flexDirection: "column",
                gap: 18,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <div
                  style={{
                    width: 60,
                    height: 60,
                    borderRadius: 16,
                    background: `${stage.accent}24`,
                    border: `1.5px solid ${stage.accent}aa`,
                    color: stage.accent,
                    fontSize: 28,
                    fontWeight: 800,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {stage.index}
                </div>

                {isActive ? (
                  <div
                    style={{
                      padding: "6px 16px",
                      borderRadius: 999,
                      background: `${stage.accent}24`,
                      border: `1px solid ${stage.accent}99`,
                      color: stage.accent,
                      fontSize: 18,
                      fontWeight: 700,
                    }}
                  >
                    正在讲解
                  </div>
                ) : (
                  <div
                    style={{
                      fontSize: 16,
                      fontWeight: 700,
                      letterSpacing: 1.2,
                      color: "#64748b",
                    }}
                  >
                    {stage.tag}
                  </div>
                )}
              </div>

              <div style={{ fontSize: 36, fontWeight: 800, color: "#f8fafc", marginTop: 4 }}>
                {stage.title}
              </div>

              <div
                style={{
                  fontFamily: MONO_FONT,
                  fontSize: 19,
                  color: stage.accent,
                  background: "rgba(2, 6, 23, 0.55)",
                  padding: "8px 14px",
                  borderRadius: 10,
                  border: `1px solid ${stage.accent}33`,
                }}
              >
                {stage.model}
              </div>

              <div style={{ fontSize: 24, lineHeight: 1.6, color: "#cbd5e1", marginTop: 4 }}>
                {stage.desc}
              </div>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

const SceneOutro: React.FC<{
  level: number;
  sceneStartFrame: number;
  nodeActiveRanges: number[][];
}> = ({ level, sceneStartFrame, nodeActiveRanges }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const absFrame = sceneStartFrame + frame;

  const entry = spring({ frame, fps, config: { damping: 14, stiffness: 115 } });

  return (
    <AbsoluteFill
      style={{
        padding: "115px 110px 195px",
        justifyContent: "center",
        alignItems: "center",
        opacity: entry,
      }}
    >
      <div style={{ textAlign: "center", marginBottom: 42 }}>
        <div
          style={{
            fontSize: 20,
            fontWeight: 700,
            letterSpacing: 2.5,
            color: "#34d399",
            marginBottom: 12,
          }}
        >
          AUDIO-DRIVEN TIMELINE · READY TO SCALE
        </div>
        <div style={{ fontSize: 56, fontWeight: 800, color: "#f8fafc" }}>
          语音驱动时间轴 · 自动渲染高清视频
        </div>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 24,
          width: "100%",
          marginBottom: 42,
        }}
      >
        {OUTRO_NODES.map((node, idx) => {
          const [start, end] = nodeActiveRanges[idx] ?? [0, 0];
          const isActive = absFrame >= start && absFrame <= end;
          const nodePop = spring({
            frame: Math.max(0, frame - idx * 8),
            fps,
            config: { damping: 15, stiffness: 130 },
          });

          return (
            <React.Fragment key={node.step}>
              <div
                style={{
                  flex: 1,
                  padding: "32px 30px",
                  borderRadius: 24,
                  background: isActive ? "rgba(30, 41, 59, 0.94)" : "rgba(15, 23, 42, 0.78)",
                  border: isActive
                    ? `2.5px solid ${node.accent}`
                    : `1.5px solid ${node.accent}44`,
                  boxShadow: isActive
                    ? `0 22px 58px ${node.accent}33`
                    : "0 14px 36px rgba(0, 0, 0, 0.35)",
                  transform: `scale(${(0.95 + 0.05 * nodePop) * (isActive ? 1.03 : 1)})`,
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                <div
                  style={{
                    fontSize: 17,
                    fontWeight: 800,
                    letterSpacing: 1.8,
                    color: node.accent,
                  }}
                >
                  {node.step}
                </div>
                <div style={{ fontSize: 32, fontWeight: 800, color: "#f8fafc" }}>{node.title}</div>
                <div
                  style={{
                    fontFamily: MONO_FONT,
                    fontSize: 20,
                    color: "#e2e8f0",
                    background: "rgba(2, 6, 23, 0.5)",
                    padding: "6px 12px",
                    borderRadius: 8,
                    alignSelf: "flex-start",
                  }}
                >
                  {node.detail}
                </div>
                <div style={{ fontSize: 22, color: "#94a3b8", lineHeight: 1.45 }}>{node.sub}</div>
              </div>
              {idx < OUTRO_NODES.length - 1 && (
                <div style={{ fontSize: 36, fontWeight: 800, color: "#475569" }}>→</div>
              )}
            </React.Fragment>
          );
        })}
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 36,
          padding: "20px 42px",
          borderRadius: 20,
          background: "rgba(15, 23, 42, 0.82)",
          border: "1px solid rgba(52, 211, 153, 0.38)",
        }}
      >
        <VoiceVisualizer
          level={level}
          frame={frame}
          barCount={22}
          height={54}
          accentA="#34d399"
          accentB="#38bdf8"
        />
        <div style={{ fontSize: 24, color: "#e2e8f0", fontWeight: 600 }}>
          修改 <span style={{ fontFamily: MONO_FONT, color: "#34d399" }}>sample_narration.json</span>{" "}
          即可批量克隆配音并自动重排字幕与成片
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const VibeVideoDemo: React.FC = () => {
  const frame = useCurrentFrame();
  const { durationInFrames, fps } = useVideoConfig();

  const level = timeline.levels[frame] ?? 0.1;
  const activeSegment = timeline.segments.find(
    (s) => frame >= s.startFrame && frame <= s.captionEndFrame
  );
  const progressPct = ((frame + 1) / durationInFrames) * 100;

  const orbX = interpolate(frame, [0, durationInFrames], [-180, 220]);
  const orbY = Math.sin(frame * 0.022) * 44;
  const baseBgmVolume = timeline.hasVoiceover ? 0.13 : 0.6;

  return (
    <AbsoluteFill
      style={{
        fontFamily: FONT_FAMILY,
        background: "radial-gradient(circle at 22% 18%, #162344 0%, #070b15 58%, #04070e 100%)",
        overflow: "hidden",
      }}
    >
      {/* 细微科技网格底纹 */}
      <AbsoluteFill
        style={{
          backgroundImage:
            "linear-gradient(rgba(148,163,184,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.045) 1px, transparent 1px)",
          backgroundSize: "72px 72px",
        }}
      />

      {/* 动态光晕 */}
      <div
        style={{
          position: "absolute",
          width: 780,
          height: 780,
          borderRadius: "50%",
          background: "radial-gradient(circle, rgba(56,189,248,0.18) 0%, transparent 68%)",
          left: 180 + orbX,
          top: -180 + orbY,
          filter: "blur(26px)",
        }}
      />
      <div
        style={{
          position: "absolute",
          width: 720,
          height: 720,
          borderRadius: "50%",
          background: "radial-gradient(circle, rgba(245,158,11,0.14) 0%, transparent 68%)",
          right: 120 - orbX * 0.65,
          bottom: -200 - orbY,
          filter: "blur(30px)",
        }}
      />

      {/* 顶部 HUD 状态栏 */}
      <div
        style={{
          position: "absolute",
          top: 28,
          left: 56,
          right: 56,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          zIndex: 10,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "10px 20px",
            borderRadius: 999,
            background: "rgba(15, 23, 42, 0.72)",
            border: "1px solid rgba(148, 163, 184, 0.24)",
            fontSize: 19,
            fontWeight: 700,
            color: "#e2e8f0",
            letterSpacing: 1.2,
          }}
        >
          <span
            style={{
              width: 10,
              height: 10,
              borderRadius: "50%",
              background: "#34d399",
              boxShadow: "0 0 10px #34d399",
            }}
          />
          VIBE VIDEOS · AI VIDEO LOOP
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 16,
            padding: "10px 22px",
            borderRadius: 999,
            background: "rgba(15, 23, 42, 0.72)",
            border: "1px solid rgba(245, 158, 11, 0.34)",
            fontSize: 19,
            color: "#fde68a",
            fontWeight: 600,
          }}
        >
          <span>克隆音色：{timeline.speakerDisplay}</span>
          <span style={{ color: "#475569" }}>|</span>
          <span style={{ fontFamily: MONO_FONT, color: "#94a3b8" }}>
            {formatTimecode(frame, fps)}
          </span>
        </div>
      </div>

      {/* 多轨音频（供 Remotion Studio 实时拖动预览；离线封装由 mux-video.mjs 按同一 timeline.json 混音） */}
      <Audio
        src={staticFile("audio/bgm.wav")}
        volume={(f) => {
          const fadeIn = interpolate(f, [0, 20], [0, 1], { extrapolateRight: "clamp" });
          const fadeOut = interpolate(f, [durationInFrames - 36, durationInFrames], [1, 0], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          });
          return baseBgmVolume * fadeIn * fadeOut;
        }}
      />

      {timeline.sfx.map((item, idx) => (
        <Sequence key={`${item.file}-${idx}`} from={item.frame} durationInFrames={45}>
          <Audio src={staticFile(item.file)} volume={item.volume} />
        </Sequence>
      ))}

      {timeline.segments.map((seg) =>
        seg.audioFile ? (
          <Sequence key={seg.id} from={seg.startFrame} durationInFrames={seg.durationFrames + 4}>
            <Audio src={staticFile(seg.audioFile)} volume={1.0} />
          </Sequence>
        ) : null
      )}

      {/* 三幕分镜 */}
      <Sequence from={timeline.scenes.intro.start} durationInFrames={timeline.scenes.intro.duration}>
        <SceneIntro level={level} durationInFrames={timeline.scenes.intro.duration} />
      </Sequence>

      <Sequence
        from={timeline.scenes.pipeline.start}
        durationInFrames={timeline.scenes.pipeline.duration}
      >
        <ScenePipeline
          sceneStartFrame={timeline.scenes.pipeline.start}
          durationInFrames={timeline.scenes.pipeline.duration}
          cardEnterRelativeFrames={timeline.scenes.pipeline.cardEnterRelativeFrames}
          cardActiveRanges={timeline.scenes.pipeline.cardActiveRanges}
        />
      </Sequence>

      <Sequence from={timeline.scenes.outro.start} durationInFrames={timeline.scenes.outro.duration}>
        <SceneOutro
          level={level}
          sceneStartFrame={timeline.scenes.outro.start}
          nodeActiveRanges={timeline.scenes.outro.nodeActiveRanges}
        />
      </Sequence>

      {/* 底部词级同步卡拉 OK 字幕条 */}
      {activeSegment && (
        <div
          style={{
            position: "absolute",
            left: 80,
            right: 80,
            bottom: 42,
            display: "flex",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              maxWidth: 1520,
              padding: "16px 38px",
              borderRadius: 18,
              background: "rgba(2, 6, 23, 0.84)",
              border: "1px solid rgba(148, 163, 184, 0.3)",
              boxShadow: "0 14px 40px rgba(0, 0, 0, 0.55)",
              fontSize: 34,
              fontWeight: 600,
              letterSpacing: 0.5,
              lineHeight: 1.45,
              textAlign: "center",
            }}
          >
            {activeSegment.tokens.map((tok, i) => {
              const isSpoken = frame >= tok.startFrame;
              const isCurrent = tok.isWord && frame >= tok.startFrame && frame <= tok.endFrame;
              return (
                <span
                  key={i}
                  style={{
                    color: isCurrent ? "#38bdf8" : isSpoken ? "#f8fafc" : "#64748b",
                    textShadow: isCurrent ? "0 0 18px rgba(56, 189, 248, 0.65)" : "none",
                  }}
                >
                  {tok.text}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* 顶部播放进度条 */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          height: 6,
          width: `${progressPct}%`,
          background: "linear-gradient(90deg, #38bdf8, #f59e0b, #34d399)",
        }}
      />
    </AbsoluteFill>
  );
};
