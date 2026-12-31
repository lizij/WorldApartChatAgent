# NeuTTS Mini 1 替换 Kokoro · 可行性评估

> **2027-01-01 试听复核（覆盖本文推荐）：** 按本页方案试听后，用户反馈 NeuTTS Mini 1 女声「像个老女人」；
> 同期试听的 **mili-tts 林溪（linxi）/ 苏晴（suqing）** 效果最好（前者偏御姐）。**「用 NeuTTS 替换 Kokoro」的方案搁置。**
> **最终选型：用户确认 Kokoro 引擎下线，后续改用 mili-tts 林溪（linxi）女声。**
>
> 状态：**方案评估（未实施）** · 2027-01-01
> 对象：[neuphonic/neutts-mini-1](https://huggingface.co/neuphonic/neutts-mini-1)（NeuTTS Mini 1，2026-12-22 发布）
> 关联：[tts.md](tts.md) §14–§20 · [configuration.md](configuration.md) · [contributing.md](contributing.md) §2

---

## 0. 结论

**技术可行，公开基准 + 本机最小实测都明显优于 Kokoro；建议以「新增 `neutts` 引擎」的方式接入（`<引擎>:<音色>` 统一 ID 从 0.20.0 起就是为这种扩展设计的），先做 POC 和试听，跑顺了再谈让 Kokoro 退场，不要直接替换。**

| 判断 | 依据 |
| --- | --- |
| 音质（可懂度）| Open TTS Leaderboard 2026-12 平均错误率 2.36%（九语第 1）；**中文 CER 1.69% vs Kokoro 2.33%**（低 27%）|
| 速度 | 本机同一段 26 字中文：NeuTTS 0.16~0.20 s 出 4.82 s 音频（RTF≈0.03~0.04）**vs Kokoro 8.1~8.4 s 出 5.34 s 音频（RTF≈1.5~1.6）——约 50 倍** |
| 体积 | 核心 78.5 MB（backbone+decoder）＋官方 wheel 解包 28.7 MB ≈ **107 MB，比 Kokoro 159.2 MB 小约 1/3** |
| 主要拦路虎 | **许可不再是 Apache-2.0**（NeuTTS Open License 1.1，年收入 ≥ $1M 的商用不授权，含输出）· HF 仓库 gated，hf-mirror 匿名 403 · 官方只有 Python 包，Windows CLI 要从源码自建 · 不支持 rate/pitch |

**一句话**：纸面全面占优、真做得到，但三件事必须提前认：**许可证要过目、下载要走 ModelScope（或预置）、Windows 原生 CLI 要自己编**。建议排期优先级：中（先 POC，不动默认）。

---

## 1. 模型资料（2027-01-01 查）

| 项 | 数值 |
| --- | --- |
| 发布 | Neuphonic，2026-12-22（NeuTTS 2.0.0）；PyPI `neutts` 2.1.0（2026-12-29） |
| 定位 | on-device（端侧）TTS，九语：英/法/德/西/葡/意/韩/中/日 |
| 参数 | **53.8M** 合成参数 = 37.0M backbone（9 层 d=512 8 头）+ 16.8M decoder（4 层 transformer + SEANet）；可选 voice encoder 38.9M（仅声音克隆） |
| 模型文件 | `neutts-backbone-q8_0.gguf` **54,083,840 B（51.58 MiB）**＋`neutts-decoder-q8_0.gguf` **24,452,704 B（23.32 MiB）**＝ 78,536,544 B（74.90 MiB）；官方口径「81.0 MB Q8_0」 |
| 可选件 | voice encoder 49,207,712 B（46.93 MiB，克隆才要）· Apple CoreML 116.4 MB（Windows 不需要）· 日语词典 107.3 MB（中文不需要）|
| 输出 | **24 kHz 单声道**；单次 ≤30 s；`sentences=True` 按句拆后每句上限 30 s，全文 ≤2,000 字符（无空格 ≤600 字符，中文适用）|
| 中文内置音色 | **`lin`（女）· `wei`（男）· `jun`（男）**（2.1.0 现役 3 个；旧 `mei`→lin、`hao`→jun 尚可用但会警告）|
| 特性 | 流式（首块约 20~50 ms）· 逐词时间戳 · 声音克隆（几秒音频 + 逐字稿）· 数字/日期/价格按语言读法 |
| 运行 | 纯 CPU、无 PyTorch、无 GPU；Intel/AMD 需 **AVX2**（2013+）；Python ≥3.10（官方包）|
| 官方包（win_amd64 wheel）| 11,573,400 B（11.04 MiB）压缩；解包 28,675,555 B（27.35 MiB），其中 `neutts.dll` 11,178,496 B、`neutts-data/zh_g2p.bin` 14,364,384 B、32 个 `.mtv` 音色文件（20 现役 + 12 旧）|
| 许可 | **NeuTTS Open License 1.1**（`LicenseRef-NeuTTS-Open-License-1.1`，非标准开源许可）；voice encoder Apache-2.0，日语词典 BSD，部分模型文件含 Qwen3-TTS（Apache-2.0）|
| 获取 | HF 仓库 **gated:auto**：要登录 + 接受条款 + 填 Affiliation/Role + HF token；**hf-mirror 匿名返回 403 GatedRepo（实测）**。ModelScope 有同名官方镜像（251.28 MB，实测文件 URL 200、无需登录）|
| 基准 | Open TTS Leaderboard（2026-12-22）九语平均错误率 **2.36% 第 1**（固定音色）/ 1.94%（克隆）；英文 WER 1.07% 第 1；中文 CER **1.69%** |
| 速度（官方，Android 43 机）| TTFA 47 ms · RTF 0.095 · 峰值内存 206 MB；同页 Kokoro-82M：2,752 ms · 1.081 · 673 MB |

**模型卡的原始数据 vs 实际文件**：官方博客表写的「51.6 MB / 29.4 MB」与 HF 文件树实际字节（54,083,840 / 24,452,704）有出入，以文件树实际字节为准（上表）。

### 1.1 许可重点（逐条读过 LICENSE）

- 第 5 条「Commercial Use Limitation」：**年收入 ≥ 1,000,000 美元**的 Legal Entity **不得商用**（Work / Derivative Works / **Outputs** 都算）；低于门槛的商用允许。
- 第 4 条：允许再分发，但必须附一份 LICENSE、修改文件要显著标注、保留 NOTICE/归属；本项目要随 `tts-engines/neutts/` 一并带上它的 `LICENSE` 与 `THIRD_PARTY_NOTICES.md`。
- 第 11 条：违反即终止，须停止使用并删除副本。
- 不是 MIT/Apache-2.0：项目根 `LICENSE` 是 MIT，**不能把模型说成「开源免费」**，对外文案要照实写。是否接受要用户/作者决定（建议先法务过目）。
- `neuphonic/neutts` 的代码和 NeuTTS Mini 1 也用该许可；voice encoder 另属 Apache-2.0；日语词典 BSD；语音来源还有 FLEURS（CC BY 4.0）等归属要求（见 `THIRD_PARTY_NOTICES.md`）。

---

## 2. 和 Kokoro 的效果对比

### 2.1 公开基准（Open TTS Leaderboard 1.11.0，2026-12；固定音色）

| 指标 | Kokoro-82M | NeuTTS Mini 1 | 结论 |
| --- | ---: | ---: | --- |
| 中文 CER ↓ | 2.33% | **1.69%** | 低 27.5% |
| 英文 WER ↓ | 4.03% | **1.07%** | 低 73% |
| 法文 WER ↓ | 4.03% | **2.69%** | 更好 |
| 西班牙 WER ↓ | 3.00% | **2.12%** | 更好 |
| 意大利 WER ↓ | 1.57% | **1.39%** | 略好 |
| 日文 CER ↓ | 4.76% | **3.84%** | 更好 |
| 葡萄牙 WER ↓ | 3.71% | 3.72% | 持平 |
| 德语 / 韩语 | 榜上无 | 2.23% / 2.52% | 覆盖更广 |
| 九语平均错误率 | （覆盖不全）| **2.36%（第 1）** | — |

> 这是 ASR 回读的 WER/CER（可懂度），不是「自然度」的主观听感；听感仍要下载试听。官方榜：<https://huggingface.co/spaces/hf-audio/open_tts_leaderboard>

**官方同页的厂商手机基准（43 台 Android，英文短句，非本机）**：

| | NeuTTS Mini 1 | Kokoro-82M | 倍差 |
| --- | ---: | ---: | ---: |
| 首音 | 47 ms | 2,752 ms | 57× 快 |
| RTF | 0.095 | 1.081 | 11× 快 |
| 峰值内存 | 206 MB | 673 MB | 3.3× 小 |

第三方 TTS Bench（Windows，Ryzen 9 9950X3D，CPU）：NeuTTS 35.38× warm RTFx / 13 ms warm TTFA / 264 MB，Kokoro 13.19× / 472 ms / 1.64 GB——方向一致（<https://5uck1ess.github.io/tts-bench/>）。

### 2.2 本机最小实测（2027-01-01，AMD Ryzen 9 7945HX 16C/32T，Windows，Python 3.14.2）

同一句 26 字中文「今天天气真好，我们一起去城外走走，顺便买点东西回来。」：
**NeuTTS = `neutts` 2.1.0 win_amd64 wheel + ModelScope 的 backbone/decoder（SHA-256 对得上），`language="zh"`, `speaker="lin"`, `n_threads=0`；Kokoro = 仓库 `src/tts/kokoro.js`，`zf_xiaoxiao`, threads=4。**

| 项目 | Kokoro | NeuTTS Mini 1 | 倍差 |
| --- | ---: | ---: | ---: |
| 模型加载 | 每次调用约 1.6 s（docs §15.4 实测）| 0.141 s（进程内 in-process）| — |
| 合成耗时 | 8,114~8,440 ms（2 次）| **0.158~0.202 s**（5 次）| ≈50× 快 |
| 音频时长 | 5.34 s | 4.82 s | — |
| RTF | 1.52~1.58 | **0.033~0.042** | ≈50× |
| 流式首块 | — | 0.023 s | — |
| 输出 | 24 kHz 单声道 16-bit | 24 kHz 单声道 float32 | — |
| 三个中文音色 | — | lin 4.82 s / wei 4.18 s / jun 4.88 s（26 字）| 均可用 |

> 说明：这是 Python API 进程内单次小测（不是成品引擎的 CLI 子进程路径，不含进程启动开销）；数值仅供方向性参考。Kokoro 数字与 docs §15.4 的 6.7 s（24 字）同量级。
> 另：30 s 单句上限、逐句模式（`infer_stream(..., sentences=True)`）也验过：130 字 / 5 句 → 0.97 s 出 26.7 s 音频（不按句 1.06 s / 23.4 s）。

### 2.3 逐项对比速览

| 维度 | Kokoro-82M（现引擎）| NeuTTS Mini 1 | 判定 |
| --- | --- | --- | --- |
| 中文音色 | 2 女 1 男：晓晓/小艺/云希 | 1 女 2 男：lin/wei/jun | 都有男有女；女声少一个 |
| 参数 | 82M | 53.8M | 更小 |
| 下载/磁盘 | 159.2 MB / 10 文件 | 约 107 MB（模型 78.5 + 运行/数据 28.7）| 省 ~1/3 |
| 语速/音调 | 支持 `length_scale`、threads | **不支持 rate/pitch**（只能后处理）| 缺陷项 |
| 长文本 | 一次整段 | 30 s/句，需先按句切 | 需改造 |
| 声音克隆 | 无 | 有（+46.9 MB encoder）| 加分（本期不必用）|
| 流式 | 无（整句）| 有（首块 23 ms）| 加分（本期前端是 fetch 整包，暂用不上）|
| 首音 | 2~7 s（含 1.6 s 模型加载）| 约 0.14 s 加载 + 0.16 s 合成 | 碾压 |
| 许可 | Apache-2.0 | NeuTTS Open License 1.1（$1M 门槛）| **退步，必须过目** |

---

## 3. 可行性：对当前项目的硬约束逐条过

| 约束（[contributing.md](contributing.md) §2）| 判断 | 说明 |
| --- | --- | --- |
| 运行时零第三方 npm 依赖 | ✅ | 不引入 npm 包。官方 Python 包不能直接用（见 §4），走自建原生 CLI |
| 便携 / 关窗即退 | ✅ | 同 Kokoro：放 exe 同层 `tts-engines/neutts/`，subprocess 调、可 kill、不常驻 |
| 子进程只允许 TTS | ✅ | 同 `kokoro.js` 的 `execFile` 模式；须 `shutdown()`、超时 |
| Windows x64、纯 CPU | ✅ | 官方支持 win_amd64 wheel 与 Windows C++ 构建（clang-cl）；无 GPU 需求；**需 AVX2** |
| 仓库 100 MiB 单文件 | ✅ | 最大 `neutts-backbone-q8_0.gguf` 54,083,840 B = 51.58 MiB < 100 MiB（>50 MiB 仅警告）；**不用像 Kokoro 那样分片** |
| 工坊 400 MB 内容上限（现 254.7）| ⚠️ | 并排新增：254.7 + ~107 ≈ ~362 MB，能装但只剩 ~40 MB；真替换掉 Kokoro（−159.2）→ 约 200 MB |
| 统一音色 ID `<engine>:<voice>` | ✅ | 加 `neutts` 到 `ENGINE_LABEL/ENGINE_KIND/ENGINE_IDS` 即可；`neutts:lin`、`neutts:wei`、`neutts:jun` |
| 「选定的音色不得被替换」红线 | ✅ 需遵守 | 新引擎的 `voice_unavailable` 等错误码照 §19 处理，绝不回退 |
| 旧配置迁移 | ⚠️ | `kokoro:*` 的旧配置不能悄悄改成 neuTTS；要么保留 kokoro，要么显式提示重选 |
| 不破坏真流式 / 回复链路 | ✅ | TTS 永远在响应后按需；与现有 TTS 链路同构 |

### 3.1 三条接入路线（选 A）

| 路线 | 做法 | 结论 |
| --- | --- | --- |
| **A 新引擎 `neutts`，与 kokoro 并列** | 新增 `src/tts/neutts.js` + `tts-engines/neutts/`（自建 CLI + 模型）；注册表加 `neutts`；先 POC → 试听 → 切换，最后再议删 Kokoro | **推荐**。可回滚、不破坏旧配置，符合 0.20.0 的注册表设计（`engine.js` 注：以后加新引擎只要注册，配置与界面都不用改） |
| B 把 `kokoro.js` 改成 NeuTTS | 同名接口内部换模型 | ❌ 音色 ID、文案、配置、排障都会变成谎话；且 `kokoro:*` 音色名对不上 NeuTTS 的 lin/wei/jun |
| C 用官方 Python 包 `pip install neutts` | 调 `NeuTTSMini` | ❌ 玩家没有 Python 3.10+；包依赖 numpy/soundfile/huggingface_hub（Linux 约 130 MB）；破坏零依赖与便携，启动也慢 |
| D 全套 vendored Python | 打一个 embeddable Python + wheel | 过重（~100 MB 额外）、复杂，不如 A |

### 3.2 走 A 必须解决的坑（按重要性）

1. **没有现成 Windows CLI，要自己从源码 build**。官方只提供 Python 包（`neutts.dll` 通过 ctypes 调）和 `runtime/` C/C++ 源码；GitHub Release 无二进制资产（v2.1.0 实测 0 asset）。`runtime/README.md`：CMake 3.20+、C++20、**Windows 需 clang-cl（VS2022 的 C++ Clang tools；VS2026 还不支持）**；`cmake --build ... --config Release` → `build\Release\neutts.exe`。要连同 `neutts-data`（zh_g2p.bin 14.4 MB 等）一起发。**这是最大的一块一次性成本，建议先做一小时的 POC 构建验证。**
2. **HF 仓库 gated，现有 hf-mirror 下载器走不通**：`curl https://hf-mirror.com/neuphonic/neutts-mini-1/resolve/main/config.json` 实测 **403 GatedRepo**；HF 官网要登录 + 接受条款 + 填 Affiliation/Role。→ 走 **ModelScope `neuphonic/neutts-mini-1`**（251.28 MB 全量；单文件 HEAD 200 实测）或直接把 3 个文件预置进 `tts-engines/neutts/`（同 Kokoro 的预置路线，许可证允许再分发，但必须带 LICENSE/notice）。预置文件可对 `SHA256SUMS` 校验：backbone `03385d49…c119`、decoder `3d08dd4d…c72d`。
3. **许可证**：NeuTTS Open License 1.1 不是 OSI 标准开源，**年收入 ≥ $1M 的商用（含输出物）不授权**；须随分发附 LICENSE + `THIRD_PARTY_NOTICES.md`；修改文件要标注。不能沿用「开源免费」文案；是否接受由项目方决定（建议让作者/法务读原文 `LICENSE`）。纯个人免费工坊分发一般处于门槛下，但**输出物也被第 5 条覆盖**要写明。
4. **不支持 rate/pitch**（官方 API 无对应参数；只能 ffmpeg atempo 后处理，不建议一期做）。按 deepseek 现有做法：忽略并在界面说明；`tts.rate`/`tts.pitch` 对 neutts 无效。
5. **30 秒/次上限**：`infer` 一次一句超 30 s 会拒或截断（`neutts_audio_cut_short`）；要按句切（中文无空格上限 600 字）。`infer_stream(..., sentences=True)` 的 C 选项 `neutts_stream_options.sentences=1` 有，但**官方 `neutts` CLI 的 `--stream` 只调 `neutts_synthesize_stream`，没暴露 sentences 选项** → 要么自己按句循环、要么写个小 C++ 壳调 `neutts_synthesize_stream_ex`。
6. **AVX2**：Intel 2013+/AMD 2015+ 才支持；不满足会直接起不来 → 文档写明并给明确报错（别静默换引擎）。
7. **遥测默认开**（Python 包/手机库）：`NEUTTS_TELEMETRY=0` 或 `telemetry=False`；官方 `neutts` CLI 本身不发送（只 `--show-telemetry` 打印）。
8. **很新**（发布 10 天，2.0→2.1 一周内两版）：锁定版本/commit（官方 `_hub.py` 的 `RELEASE = 0d00c585…` 可抄），别自动追最新。

### 3.3 对「直接替换 Kokoro」这句的提醒

- 0.24.0 的默认男/女声已是 `windows:Microsoft Kangkang` / `deepseek:stella`（Kokoro 只是**可选**本地神经引擎，不是默认）。「替换 Kokoro」实际只是换掉「本地神经引擎」这个选项：新增 `neutts` 引擎即可，不需要动默认配置。
- 若真要「删掉 Kokoro」：现有玩家 `tts.voices.*` 或 `voice.json` 里写着 `kokoro:zf_xiaoyi` 的会按 §19 红线报 `voice_unavailable`（**不能静默改音色**）→ 必须做一次显式迁移提示/重选，不能默默改成 neuTTS。这是建议「先并列、再退场」的主因。

---

## 4. 落地步骤（若拍板做）

1. **POC（0.5~1 天）**：按上文用 wheel＋ModelScope 模型跑通（已做过最小版）；再编译 `runtime` 的 `neutts.exe` 并在本机量 CLI 冷启/总耗时。
2. **引擎文件**：`tts-engines/neutts/` = `neutts.exe`（自编）、`neutts-backbone-q8_0.gguf`、`neutts-decoder-q8_0.gguf`、`neutts-data/zh_g2p.bin`（必需）+ `lin.mtv/wei.mtv/jun.mtv`；带 `LICENSE`、`THIRD_PARTY_NOTICES.md`；`scripts/dist.mjs` / `workshop/publish.mjs` 的同步、校验（同 kokoro）；无需分片。
3. **`src/tts/neutts.js`**：仿 `kokoro.js` 的 `isInstalled()/synthesize()/shutdown()`；`execFile(neutts.exe, [--backbone ... --decoder ... --voice ... --voice-text <voices.json transcript> --text ... --lang zh --seed 0 --threads ... --data ... --out ...])`；每次按句切（复用 text.js 的句子切分）；单并发+超时；缓存 key 加 seed；`NEUTTS_TELEMETRY=0`。
4. **注册与配置**：`engine.js` 加 `neutts` → `ENGINE_LABEL.neutts` 等；`listAllVoices` 3 个音色（`neutts:lin` 女、`neutts:wei` 男、`neutts:jun` 男）；`top-level engineStatus`；`tts.neutts.threads` 新配置默认 0（自动）；加 `/api/tts/voices` 的 engine 状态；更新 UI 的引擎下拉与「不支持 rate/pitch」说明。
5. **文案/文档**：`tts.md` 新章、`configuration.md`、`api.md`、`AGENTS.md` 目录树；README 的隐私/许可声明要改（不是开源、$1M 门槛）。
6. **验证**：同 §15、§19 的分层回归：voice loop、engine missing 409 不回落、缓存/超时/关窗 kill、`--test` 便携版冒烟。版本走 MINOR（新功能，0.24.0 → 0.25.0）。
7. **退场 Kokoro（只有试听通过后才做）**：先保留，最后再删 `tts-engines/kokoro/` 的 159.2 MB 与 `kokoro.js`；迁移旧 `kokoro:*` 配置要显式提示。

---

## 5. 信息来源

- <https://huggingface.co/neuphonic/neutts-mini-1>（模型卡；文件树：`/api/models/neuphonic/neutts-mini-1/tree/main?recursive=true`）
- <https://github.com/neuphonic/neutts>（README、`runtime/README.md`、`runtime/include/neutts.h`、`runtime/tools/neutts.cpp`、`LICENSE`）
- <https://pypi.org/project/neutts/>（2.1.0 元数据、win_amd64 wheel）
- <https://www.neuphonic.com/blog/introducing-neutts-mini-1> · <https://www.neuphonic.com/benchmarks>
- <https://huggingface.co/spaces/hf-audio/open_tts_leaderboard>（1.11.0 表）
- <https://www.modelscope.cn/models/neuphonic/neutts-mini-1>（镜像）
- 本机实测 2027-01-01：`neutts` 2.1.0 win_amd64 wheel（11,573,400 B）+ ModelScope backbone/decoder；`src/tts/kokoro.js` zf_xiaoxiao/threads 4（同机同句）
