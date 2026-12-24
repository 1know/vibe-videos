# 项目进展追踪（Vibe Videos）

> **GitHub 仓库**：https://github.com/1know/vibe-videos
> **最后更新**：2026-12-24
> **参考视频流程**：`视频demo_1209` 的语音驱动时间轴 + React/Remotion + FFmpeg 混音方案

---

## 一、总体阶段路线图

| 阶段 | 目标 | 状态 | 核心产出 |
| :--- | :--- | :--- | :--- |
| **Phase 0** | 工作区规划、GPU 音频环境搭建、Git 忽略规范 | ✅ 已完成 | Conda `vibe-videos` (RTX 5070 CUDA 12.8)、`.gitignore`、`README.md`、`PROGRESS.md` |
| **Phase 1** | 带 BGM 口播视频多阶段人声分离与参考声纹制作 | ✅ 已完成 | `separate_vocals.py`、`prepare_voice_ref.py`、`assets/voices/dashu/` 干声与档案 |
| **Phase 2** | 基于分离人声的零样本声音克隆与分镜旁白合成 | ✅ 已完成 | `synthesize_voice_clone.py`、`Qwen3-TTS-12Hz-1.7B-Base` 实测克隆旁白与 SRT |
| **Phase 3** | 克隆旁白词级时间戳对齐与句首气口清理（对接 `视频demo_1209`） | ✅ 已完成 | `align_narration.py`（`Qwen3-ForcedAligner-0.6B` → 105 词元全对齐 + 真实人声 RMS + 去句首换气声） |
| **Phase 4** | Remotion 1080p 视频工程与自动混音成片闭环 | ✅ 已完成 | `video/` Remotion 4 工程、`build_video_demo.ps1`、成品 `outputs/video/dashu_demo.mp4`（24.90s 1080p） |
| **Phase 5** | AI 画面素材生成与全自动视频编排 | ⬜ 待开始 | 文生图 / 图生视频（Nano Banana / Omni Flash / 本地模型）与 Remotion 合成联动 |

---

## 二、当前任务清单

### Phase 0 & 1：基础环境与人声分离
- [x] 分析原始素材 `datasets/sounds/大树_带BGM.mp4`（发现 BGM 内含背景演唱歌声 + 轻度混响）
- [x] 创建独立 Conda 环境 `vibe-videos`（Python 3.12 + PyTorch `2.11.0+cu128` + RTX 5070 CUDA 校验通过）
- [x] 配置独立静态版 `FFmpeg 9.0.2`（`imageio-ffmpeg`）解决 Windows 命令行兼容性
- [x] 实现三阶段 Mel-Band RoFormer 分离流水线（`scripts/audio/separate_vocals.py`）
- [x] 完成 `大树_带BGM.mp4` 人声分离与人工听感/能量质检（气口静默达 `-240 dB`，乐器与背景歌声剥离干净）
- [x] 切分 10 秒黄金克隆参考片段并完成文本转写与建档（`assets/voices/dashu/`）

### Phase 2：声音克隆与旁白合成
- [x] 调研对比本地 GPU（Qwen3-TTS / CosyVoice 3 / F5-TTS / IndexTTS2）与云端 API（Gemini 3.8 Flash TTS）方案
- [x] 安装 `qwen-tts` 并锁定 CUDA PyTorch 依赖（`constraints-torch.txt`）
- [x] 通过 ModelScope 拉取 `Qwen/Qwen3-TTS-12Hz-1.7B-Base` 至本地 `models/`（离线复用）
- [x] 实现单句 + 分镜脚本批量克隆合成脚本（`scripts/audio/synthesize_voice_clone.py`）
- [x] 实测生成 3 段新中文口播旁白 + 自动拼接总轨 + `subtitles.srt` + `narration_manifest.json`
- [x] 优化克隆开头的自然呼吸声控制（已在 `align_narration.py` 中基于强对齐首字时间戳自动精准裁除句首 505–825ms 吸气声并加 18ms 淡入，试听确认无吞字）

### Phase 3 & 4：对接 `视频demo_1209` 视频流水线（已完成）
- [x] 安装 `qwen-asr` 并从 ModelScope 下载 `Qwen/Qwen3-ForcedAligner-0.6B` 至 `models/`
- [x] 实现词级强对齐、句首气口清理与 30fps 真实人声 RMS 提取脚本（`scripts/audio/align_narration.py`）
- [x] 在 `video/` 下搭建 Remotion 4 全高清 1080p 工程（`VibeVideoDemo.tsx`、`build-audio-timeline.mjs`、`mux-video.mjs`）
- [x] 实现关键词触发式分镜动画（随旁白念到“背景音乐 / 歌声 / 干声”与“音频 / 时间轴 / Remotion”自动亮起对应卡片）
- [x] 渲染并混音封装第一条端到端定制 AI 口播视频（`outputs/video/dashu_demo.mp4`），完成 5 帧视觉 QA 与最终混音听感验收
- [x] 封装一键全流程脚本 `scripts/build_video_demo.ps1`

### Phase 5：Git 追踪与持续演进
- [x] 创建 `.gitignore`（排除 `models/`、`work/`、`outputs/`、`datasets/`、`assets/**/*.wav`、`node_modules/` 等大文件与原始素材）
- [x] 创建 `README.md` 与 `PROGRESS.md` 进度追踪文档
- [x] 新建公开 GitHub 仓库 `1know/vibe-videos` 并完成首次 `git commit` & `git push`

---

## 三、实验记录（Experiment Log）

### Exp-001：带 BGM 含歌声口播视频的三阶段人声分离
- **日期**：2026-12-16
- **输入素材**：`datasets/sounds/大树_带BGM.mp4`（25.27s，810×720 HEVC 30fps，44.1kHz mono AAC 48kbps）
- **难点分析**：BGM 中不仅包含乐器，还叠加了中文流行歌曲的背景演唱声，且口播男声带有轻度混响。
- **处理流水线**（`scripts/audio/separate_vocals.py`，RTX 5070 GPU）：
  1. **Stage 1（去伴奏）**：`vocals_mel_band_roformer.ckpt`（推理耗时 ~2s）
  2. **Stage 2（去背景歌声）**：`mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt`（推理耗时 ~7.5s）
  3. **Stage 3（去混响）**：`dereverb_mel_band_roformer_anvuew_sdr_19.1729.ckpt`（推理耗时 ~5.3s）
  4. **后处理**：65Hz 高通滤波去除极低频轰鸣 + `-1.0 dBFS` 峰值归一化，输出 44.1kHz / 24kHz 单声道 16-bit WAV。
- **客观指标与听感质检**：
  - 全程 3 阶段（缓存后）总耗时 **22 秒**。
  - 说话间隙静默段能量降至 `-240 dB`（彻底消除乐器与背景歌手残留）。
  - 仅在 `0.00s–0.50s` 开场口播开始前存在 1 个极微弱的背景歌声残字，已在 `prepare_voice_ref.py` 切分参考片段时从 `1.90s` 起干净裁除。
- **核心产物**：
  - 全量裁剪干声：`assets/voices/dashu/dashu_vocals_clean_24k.wav`（22.65s，RMS `-14.57 dBFS`）
  - 主克隆参考片段：`assets/voices/dashu/dashu_ref_10s.wav`（10.23s，RMS `-13.39 dBFS`）
  - 备选参考片段：`assets/voices/dashu/dashu_ref_expressive_10s.wav`（10.40s，RMS `-13.30 dBFS`）
  - 元数据报告：`assets/voices/dashu/separation_report.json`、`assets/voices/dashu/voice_profile.json`

### Exp-002：基于分离人声的零样本声音克隆旁白合成
- **日期**：2026-12-16
- **参考声纹**：`assets/voices/dashu/dashu_ref_10s.wav`（10.23s）+ `assets/voices/dashu/ref_10s_transcript.txt`
- **模型配置**：`Qwen/Qwen3-TTS-12Hz-1.7B-Base`（ModelScope 本地缓存，`bfloat16` + PyTorch 原生 `sdpa`，RTX 5070）
- **输入剧本**：`scripts/audio/sample_narration.json`（3 段中文口播，含中英混排词 `AI` / `Remotion`）
- **性能指标**：
  - 模型加载：`3.34s`
  - 声纹 Prompt 提取（一次提取，全段复用）：`0.64s`
  - 分段合成：`seg-0` 9.04s 音频（生成 16.89s）、`seg-1` 6.24s 音频（生成 11.94s）、`seg-2` 8.64s 音频（生成 16.27s）；总旁白 `25.62s`
- **听感质检与调优建议**：
  - **优点**：音色相似度极高，完整还原了原视频低沉磁性的男声质感；中文吐字清晰自然，中英混排（`AI`、`Remotion`）发音准确，无背景乐幻觉或电音伪影。
  - **可优化点**：ICL 模式忠实复刻了原参考片段的口播换气习惯，导致每段句首带有约 `0.3s` 较明显的吸气声；后续做快节奏科普/技术口播时，可通过「裁掉参考音频开头气口 / 在后处理加轻度开头静音裁剪 / 对比 `x_vector_only` 模式或 `CosyVoice 3`」进一步打磨。
- **核心产物**（本地 `outputs/` 目录，已 gitignore）：
  - 拼接完整旁白：`outputs/audio/dashu_demo/dashu_full_narration.wav`（25.62s）
  - 分段音频：`outputs/audio/dashu_demo/seg-0.wav` ～ `seg-2.wav`
  - 同步字幕与时间轴清单：`outputs/audio/dashu_demo/subtitles.srt`、`outputs/audio/dashu_demo/narration_manifest.json`

### Exp-003：词级强制对齐与句首气口清理（`Qwen3-ForcedAligner-0.6B`）
- **日期**：2026-12-16
- **输入素材**：Exp-002 产出的 `seg-0.wav` ～ `seg-2.wav` + `narration_manifest.json`
- **模型配置**：`Qwen/Qwen3-ForcedAligner-0.6B`（ModelScope 本地缓存 1.84 GB，`bfloat16` + `sdpa`，RTX 5070）
- **实测结果**（`scripts/audio/align_narration.py`）：
  - 模型加载 `1.99s`，热身后单段对齐仅 **`0.07s`**，3 段共 `105` 个中英混排词元（含 `AI`、`Remotion`）100% 精准命中原句。
  - 基于首字起音毫秒自动裁除句首吸气杂音（`seg-0` 裁 505ms、`seg-1` 裁 825ms、`seg-2` 裁 825ms）并加 `18ms` 淡入，试听确认句首干脆、零吞字。
  - 同步提取真实人声 30fps 归一化 RMS 能量曲线写入 `video/public/audio/tts-aligned.json`，驱动画面声波柱随真实语调起伏。

### Exp-004：端到端 1080p 克隆旁白视频 Demo 渲染与混音
- **日期**：2026-12-16
- **视频工程**：`video/`（Remotion `4.0.549` + React 19 + TypeScript 7，`1920×1080 @ 30fps`）
- **时间轴与渲染指标**：
  - 由 `video/scripts/build-audio-timeline.mjs` 自动推导总时长 **`747 帧 / 24.90 秒`**，并按关键词自动计算 Act 2 三张分离卡片触发帧 `[327, 364, 414]` 与 Act 3 三个流程节点触发帧 `[503, 558, 635]`。
  - 动态合成温暖环境配乐 `bgm.wav`（`Am9 → Fmaj7 → Cmaj7 → G6`）与轻柔提示音效 `pop.wav` / `chime.wav`。
  - Remotion 6 并发逐帧渲染 747 帧耗时 **44 秒**；`video/scripts/mux-video.mjs` 调用环境内置 `FFmpeg 9.0.2` 完成 H.264（CRF 17）+ 44.1kHz AAC（192k，BGM 压低至 `0.13` 音量闪避 + `alimiter` 防爆音）封装。
- **质量验收**：
  - 5 个代表性 1080p 关键帧（`080 / 345 / 385 / 430 / 655`）视觉质检全部 **PASS**：中英文字体清晰无乱码，逐字青色高亮卡拉 OK 字幕精准贴合卡片/节点亮起时机（如第 655 帧恰好青色高亮 `Remotion` 并点亮 `STEP 03`）。
  - 最终混合音轨听感验收通过：人声低沉磁性且清晰突出、无句首吸气声、环境配乐与卡片音效层次分明无失真。
- **成品路径**：`outputs/video/dashu_demo.mp4`（6.52 MB / 24.90s / 1920×1080 30fps H.264 + AAC）

---

## 四、环境兼容与避坑备忘录

1. **RTX 5070（Blackwell `sm_120`）PyTorch 锁定**：
   - 安装 `audio-separator` 或 `qwen-tts` 时，PyPI 上的新版 CPU `torch` / `torchvision` 可能会覆盖 CUDA 12.8 版本，导致 `torch.cuda.is_available() == False` 或 `operator torchvision::nms does not exist`。
   - **解法**：所有后续 `pip install` 务必附带 `-c constraints-torch.txt`（已锁定 `torch==2.11.0+cu128`、`torchaudio==2.11.0+cu128`、`torchvision==0.26.0+cu128`）。
2. **国内网络下载大模型**：
   - HuggingFace Xet 节点在未装 `hf_xet` 时回退 HTTP 容易卡死在 0 MB；阿里系模型（Qwen3-TTS / CosyVoice / FunASR）优先用 `modelscope` 下载到 `models/` 本地目录，再离线加载。
3. **多阶段 `audio-separator` 文件名匹配**：
   - 串联多阶段分离时，上游输出文件名会保留 `(vocals)` 前缀，下游匹配目标 stem 必须剥离输入前缀并复制为短文件名（已在 `separate_vocals.py` 修复）。
4. **Windows Remotion 渲染兼容（继承自 `视频demo_1209`）**：
   - 渲染时可指定本机 Chrome：`--browser-executable="C:\Program Files\Google\Chrome\Application\chrome.exe"`。
   - 若 Remotion 内置旧版 FFmpeg 出现 `0xC0000142` / `err=998`，可优先用本项目环境里已验证可用的静态版 `FFmpeg 9.0.2` 做帧序列混音封装。

---

## 五、Git 追踪与同步说明

本仓库已推送至公开 GitHub 仓库 `https://github.com/1know/vibe-videos`（`main` 分支）。原始视频（`datasets/`）、参考音频（`assets/**/*.wav`）、模型权重（`models/`）、中间产物（`work/`）与生成成片（`outputs/`）均已通过 `.gitignore` 排除，仅追踪代码、配置、文档与 JSON/TXT 元数据。

```powershell
# 日常更新代码或文档后提交并推送
git status
git add .
git commit -m "feat: update pipeline or docs"
git push
```
