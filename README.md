# Vibe Videos — AI 音视频自动化实验仓库

基于代码 + 本地 GPU（RTX 5070 12GB）/ 云端 AI 模型搭建的**端到端 AI 视频制作流水线**，当前优先打通「带 BGM 口播人声分离 → 零样本音色克隆旁白合成 → 语音驱动时间轴与字幕 → Remotion 程序化视频渲染」全链路。

---

## 整体流水线架构

参考 `remotion-demo`（语音驱动时间轴 + React/Remotion 渲染 + FFmpeg 多轨混音）的工作流，本项目将上游配音升级为**自定义人声分离与音色克隆**：

```mermaid
flowchart LR
    A["原始口播视频\ndatasets/sounds/*.mp4"] --> B["三阶段人声分离\nMel-Band RoFormer\n(去伴奏→去背景歌声→去混响)"]
    B --> C["参考声纹资产库\nassets/voices/<speaker>/\n(10s干声 + 精确文本)"]
    C --> D["零样本音色克隆合成\nQwen3-TTS 1.7B-Base\n(分镜批量合成 WAV)"]
    D --> E["时间戳对齐与字幕\nnarration_manifest.json\nsubtitles.srt / 词级对齐"]
    E --> F["Remotion 视频编排\n(语音驱动 timeline.json\n动效 / 逐词字幕 / BGM闪避)"]
    F --> G["FFmpeg 混音封装\noutputs/video/*.mp4"]
```

---

## 目录结构与 Git 追踪策略

| 路径 | 用途 | Git 追踪策略 |
| :--- | :--- | :--- |
| `README.md` | 项目总览、架构与使用命令 | **追踪** |
| `PROGRESS.md` | 阶段里程碑、任务清单、实验日志与踩坑记录 | **追踪** |
| `requirements-audio.txt` / `constraints-torch.txt` | Python GPU 音频环境依赖与 CUDA 版本锁 | **追踪** |
| `scripts/audio/` | 人声分离、参考音频切分、声音克隆合成、词级强制对齐脚本 | **追踪** |
| `scripts/build_video_demo.ps1` | 一键端到端流水线（克隆旁白 → 强对齐 → 时间轴 → Remotion 渲染 → FFmpeg 混音） | **追踪** |
| `video/` | Remotion 4 全高清 1080p 视频工程（React 分镜组件、时间轴构建与混音脚本） | **追踪源码（忽略 `node_modules/`、`out/`、`public/audio/`）** |
| `datasets/` | 原始输入视频/音频样本（本地放置，不上传公开仓库） | **忽略（`.gitignore`）** |
| `assets/voices/<speaker>/` | 分离后的干净参考人声、文本转写与 `voice_profile.json` | **仅追踪 JSON/TXT 元数据，忽略 `.wav`/`.mp4` 音频** |
| `models/` | 本地缓存的 RoFormer / HuggingFace 模型权重（数 GB） | **忽略（`.gitignore`）** |
| `work/` | 各阶段分离中间音轨（用于 A/B 对比调试） | **忽略（`.gitignore`）** |
| `outputs/` | 每次测试合成的音频/视频成品 | **忽略（`.gitignore`）** |

---

## 本地环境搭建（Windows + RTX 5070）

```powershell
# 1. 创建并激活独立 Conda 环境（Python 3.12）
conda create -n vibe-videos python=3.12 -y
conda activate vibe-videos

# 2. 先安装适配 RTX 50 系列（Blackwell）的 PyTorch CUDA 12.8
pip install torch==2.11.0+cu128 torchaudio==2.11.0+cu128 torchvision==0.26.0+cu128 `
  --index-url https://download.pytorch.org/whl/cu128

# 3. 安装人声分离与声音克隆依赖（务必带 -c constraints-torch.txt 防止 PyPI CPU 版覆盖 CUDA PyTorch）
pip install -r requirements-audio.txt -c constraints-torch.txt `
  --extra-index-url https://download.pytorch.org/whl/cu128
```

> **FFmpeg 说明**：`separate_vocals.py` 会自动从 `imageio-ffmpeg` 将独立静态版 `ffmpeg.exe` 配置到当前环境的 `Scripts/` 目录，无需手动配置系统环境变量。

---

## 快速上手：音频流水线

### 1. 多阶段分离人声（支持剥离“含演唱歌声的 BGM”与混响）

```powershell
conda activate vibe-videos

# 默认三阶段：去乐器伴奏 → 去背景歌声(Karaoke) → 去混响(De-Reverb)
python scripts/audio/separate_vocals.py `
  --input datasets/sounds/大树_带BGM.mp4 `
  --name dashu
```

- 产物输出到 `assets/voices/dashu/`（44.1kHz 归档干声 + 24kHz 单声道 TTS 就绪干声 + `separation_report.json`）。
- 若原视频 BGM **只有纯乐器没有背景歌声**，可传 `--karaoke-model none` 跳过 Stage 2。

### 2. 切分零样本克隆参考片段与声纹档案

```powershell
python scripts/audio/prepare_voice_ref.py `
  --input assets/voices/dashu/dashu_vocals_24k.wav `
  --output-dir assets/voices/dashu `
  --speaker dashu
```

生成 `dashu_ref_10s.wav`（10.23s 黄金长度干声）、`ref_10s_transcript.txt` 与 `voice_profile.json`。

### 3. 基于分离人声合成新旁白（Qwen3-TTS 本地零样本克隆）

首次运行建议先用国内直连的 **ModelScope（魔搭）** 拉取 `Qwen3-TTS-12Hz-1.7B-Base` 至本地 `models/` 目录（约 4.5 GB，实测 ~47 MB/s；脚本会自动优先加载本地目录，后续可完全离线运行）：

```powershell
python -c "from modelscope import snapshot_download; snapshot_download('Qwen/Qwen3-TTS-12Hz-1.7B-Base', local_dir='models/Qwen3-TTS-12Hz-1.7B-Base')"
```

**模式 A：视频分镜批量合成（推荐，自动输出分段 WAV + 拼接总轨 + `subtitles.srt` + `narration_manifest.json`）**

```powershell
python scripts/audio/synthesize_voice_clone.py `
  --script scripts/audio/sample_narration.json `
  --out-dir outputs/audio/dashu_demo
```

**模式 B：单句快速试听**

```powershell
python scripts/audio/synthesize_voice_clone.py `
  --ref-audio assets/voices/dashu/dashu_ref_10s.wav `
  --ref-text-file assets/voices/dashu/ref_10s_transcript.txt `
  --text "这是一段使用分离人声直接克隆合成的新旁白。" `
  --out outputs/audio/single_test.wav
```

### 4. 词级强制对齐 + Remotion 1080p 视频成片（端到端闭环）

首次运行前先从 ModelScope 拉取词级对齐模型 `Qwen3-ForcedAligner-0.6B`（约 1.84 GB）并安装 `video/` 依赖：

```powershell
python -c "from modelscope import snapshot_download; snapshot_download('Qwen/Qwen3-ForcedAligner-0.6B', local_dir='models/Qwen3-ForcedAligner-0.6B')"
npm --prefix video install
```

之后改完 `scripts/audio/sample_narration.json`，一行命令即可自动完成「克隆旁白 → 词级对齐与去句首换气声 → 动态合成配乐与时间轴 → Remotion 1080p 渲染 → FFmpeg 混音封装」：

```powershell
# 完整重跑（含重新克隆配音）
powershell -ExecutionPolicy Bypass -File scripts/build_video_demo.ps1

# 仅重跑对齐与视频渲染（复用已有克隆音频）
powershell -ExecutionPolicy Bypass -File scripts/build_video_demo.ps1 -SkipClone

# 或在浏览器里打开 Remotion Studio 实时拖动时间轴预览
npm --prefix video run dev
```

成品输出至 `outputs/video/dashu_demo.mp4`（1920×1080 / 30fps / H.264 + 44.1kHz AAC）。

---

## 声音合成（克隆 / TTS）技术路线选型

结合本机 **RTX 5070（12GB 显存）** 硬件条件与中文口播/旁白场景，各主流方案对比如下：

| 方案 | 运行方式 | 显存 / 成本 | 所需参考素材 | 中文口播效果与特点 | 适用阶段 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Qwen3-TTS (`1.7B-Base` / `0.6B-Base`)** | **本地 GPU** | ~5–6 GB / 免费（Apache 2.0） | 3–15s 干声 + 精确文本 | **当前首选**：ICL 上下文克隆音色还原度极高、吐字稳定，一次提取声纹 Prompt 可批量复用 | **已落地验证** |
| **Fun-CosyVoice 3 (`0.5B`)** | 本地 GPU | ~3–5 GB / 免费（Apache 2.0） | 3–15s 干声 + 文本 | 情绪指令控制强、支持 18+ 中文方言/口音与跨语种克隆 | 需强情绪/方言时备选 |
| **F5-TTS (`v1 Base`)** | 本地 GPU | ~2–3 GB / 免费（MIT） | 5–12s 干声 + 文本 | 非自回归流匹配架构，显存极省、推理快，对参考音频干净度敏感 | 轻量化批量生成备选 |
| **IndexTTS2** | 本地 GPU | ~4–6 GB / 免费开源 | 5–15s 干声 | 中文解说/有声书韵律表现佳，支持情感参考音频解耦 | 情感口播 A/B 对比备选 |
| **Gemini 3.8 Flash TTS (Voice Replication)** | 云端 API | Paid Tier 按量计费 | 10–30s 干声 + **本人朗读授权声明音频** | 零本地部署、自带 SynthID 水印与情绪/风格标注（`speech_metadata`） | 有本人授权录音且走云端流水线时适用 |
| **edge-tts**（`视频demo_1209` 方案） | 云端免费 | 0 显存 / 免费 | 无需参考音频（仅预设音色） | 原生返回词级 `WordBoundary` 时间戳，但不支持自定义音色克隆 | 快速原型与时间轴调试 |

### 衔接后续 AI 视频流水线（参考 `视频demo_1209`）

1. **语音驱动时间轴（Audio-driven Timeline）**：不再写死画面秒数，而是以 `synthesize_voice_clone.py` 产出的每句 `seg-N.wav` 实测时长（`narration_manifest.json`）作为唯一时间源。
2. **词级字幕同步升级**：与 `edge-tts` 不同，本地克隆模型默认只输出 WAV；下一阶段引入 `faster-whisper` 或 `Qwen3-ForcedAligner` 对 `seg-N.wav` 做强制词级对齐，即可无缝产出与 `remotion-demo` 同构的 `timeline.json`，保留**逐词高亮字幕 + 卡片切换 + BGM 自动闪避**能力。
3. **合规提醒**：音色克隆能力请仅用于**本人声音或已获明确授权的声音素材**，公开发布时遵循相关平台 AI 合成标识规范。

---

## 进展追踪

详细的阶段进度、实验数据与待办事项请查看 [PROGRESS.md](./PROGRESS.md)。
