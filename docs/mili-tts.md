# mili-tts 替换 Kokoro 引擎 · 完整方案评估

> 状态：**已实施（0.25.0，2027-01-01）** · 方案评估即实施依据
> 依据：试听定案——**mili-tts 林溪（linxi，御姐向）/ 苏晴（suqing）效果最好**；
> NeuTTS Mini 1 女声被否（“像老女人”）、Kokoro xiaoxiao 被否（“太死板，没有感染力”）。
> 用户决定：**Kokoro 引擎下线；内置 linxi、suqing 两个女声音色，后续女声用 linxi**。
> 关联：[tts.md](tts.md) §15–§20 · [configuration.md](configuration.md) · [contributing.md](contributing.md) · [neutts-mini.md](neutts-mini.md)（已搁置）

---

## 0. 结论

**可行，工作量中小，建议按 0.25.0（MINOR）做一个「mili 本地引擎 + 下线 Kokoro」的版本。**

一句话方案：**新增 `src/tts/mili.js`（`mili` 引擎，内置 `mili:linxi` / `mili:suqing` 两个女声）+ `tts-engines/mili/` 资产；把 0.19–0.24 的 Kokoro 代码/资源/安装器全部删掉；默认女声改 `mili:linxi`。**

| 关键数 | 值 |
| --- | ---: |
| mili-tts 引擎完整文件（官方 web wasm bundle，含 simd+relaxed 两版） | **约 16.6 MB（15.83 MiB）** |
| 精简版（只带 simd 一套 + q8 yomi） | **约 13.0 MB** |
| 现 Kokoro 引擎目录 | 159.2 MB（10 文件） |
| 替换后省下 | **约 142.6 MB（90%）；工坊内容包 254.7 → 约 112 MB** |
| 实际试听（本机）：10 条×2 音色 | 20 段均成功；时长 13.4–36.4 s，合成 382–1285 ms（27–34× 实时） |

**选路线：直接用 mili-tts 官方 demo 的 WebAssembly 运行时（`web/site/files.json` 那一套），不自己编译也不依赖 Python。** 它和刚才给用户试听的 20 段是同一条链路，用户已经听过、认了这个声音。

---

## 1. 范围：要做什么、不做什么

**做**：

1. 新增 `mili` 引擎（本地，纯 CPU，24 kHz，voices: `mili:linxi` / `mili:suqing`），**内置**（随包/随仓库，无需下载、无安装按钮）。
2. **删除 Kokoro 引擎全部**：代码、资源、下载器、分片、界面入口、配置项、文档。
3. 默认女声 → `mili:linxi`；男声保持 `windows:Microsoft Kangkang`。
4. 老配置（曾选过 `kokoro:*`）显式提示重选，**绝不静默换音色**（docs/tts.md §19 红线）。
5. 更新 dist / workshop / 文档 / 版本号（0.24.0 → 0.25.0）与验证。

**不做**：不引入 Python/PyTorch（mili-tts 的 Python 推理依赖 torch，不可用）；不引入 npm 依赖（把官方 wasm+glue 作为 `tts-engines/mili/` 静态文件）；不做训练/克隆（`add-voice` 不接）；不装 `luchuan`（男声，用户没要）；不改 Windows/DeepSeek 引擎。

---

## 2. 新引擎资源包（核心：到底是什么文件、多大）

### 2.1 推荐采用：官方 web wasm bundle（和试听同一套）

mili-tts 官方 repo 的 `web/` demo 就是「中文/英文前端 + mili-yomi-zh + 共享 trunk + Voice Adapter」全套 WebAssembly。其 `files.json`（2027-01-01 取）列出：

| 文件 | 字节 | MiB | 用途 |
| --- | ---: | ---: | --- |
| `bin/simd-612e7b20b9.wasm` | 4,626,604 | 4.41 | SIMD 运行时（Node≥20 基线，**必带**） |
| `bin/simd-bd991ea44e.js` | 23,727 | 0.02 | 该 wasm 的 wasm-bindgen glue |
| `bin/relaxed-02804c0f33.wasm` | 4,629,786 | 4.42 | relaxed SIMD 运行时（可选优化） |
| `bin/relaxed-bd991ea44e.js` | 23,727 | 0.02 | 同一 glue（另一名） |
| `bin/yomi-fe32d8f5f5.gguf`（Q4_1） | 1,969,088 | 1.88 | mili-yomi-zh v3 多音字+停顿前端（官方 demo 用） |
| `bin/trunk-7d906c8c84.gguf` | 5,067,648 | 4.83 | v0.3.0 中英双语冻结 shared trunk（Q8_0） |
| `bin/linxi-7165b0314f.film.gguf` | 128,992 | 0.12 | **林溪** voice adapter（126 KiB） |
| `bin/suqing-0bda8bbb64.film.gguf` | 128,992 | 0.12 | **苏晴** voice adapter（126 KiB） |
| `files.json` | 766 | 0.00 | 官方文件清单/大小/文件名 |
| **合计（simd+relaxed 两版都带）** | **16,599,330** | **15.83 MiB** | |
| 精简：只带 simd + 全部模型 | 11,945,817 | 11.39 MiB | 不装 relaxed |
| 最佳质量：yomi 用 Q8_0 版（3,003,648 B）替代 Q4_1 | 17,633,890 | 16.81 MiB | +1.03 MB，可换 |

> 上一轮口头说的 ~14.4 MB 是按「自编 Rust zh_frontend CLI 3.57 MiB + assets 2.31 MiB」的 native 口径估的；**实际直接用官方 web wasm bundle 更准，约 13.0–16.6 MB**（两版都带 16.6）。量级一致，建议以 files.json 这一套为准。
> 还带 `LICENSE`（Apache-2.0，11,543 B）、`NOTICE`、`checksums.sha256`，必须随包带（合规）。

### 2.2 目录约定（`tts-engines/mili/`，与 kokoro 同级并列）

```text
tts-engines/mili/
├─ files.json
├─ bin/
│  ├─ simd-612e7b20b9.wasm
│  ├─ simd-bd991ea44e.js
│  ├─ relaxed-02804c0f33.wasm     # 可选
│  ├─ relaxed-bd991ea44e.js        # 可选
│  ├─ yomi-fe32d8f5f5.gguf
│  ├─ trunk-7d906c8c84.gguf
│  ├─ linxi-7165b0314f.film.gguf
│  └─ suqing-0bda8bbb64.film.gguf
├─ LICENSE
└─ checksums.sha256
```

- **不用分片**：单文件最大 5.07 MB，远 < GitHub 100 MiB 硬限；`.gitattributes` 的 `tts-engines/** -text` 必须保留（二进制/词表防 CRLF 改动，现行规矩）。
- 不进 `data/`；放 exe 同层 `tts-engines/`（正式档/测试档共用，同 Kokoro 约定）。
- `tts-engines/kokoro/`（10 个文件/159.2 MB+2 个 .part/）删除；release 与 workshop 的 kokoro 目录也删。
- 可裁剪：若 Node 的 `WebAssembly.validate(relaxed)` 通过，可以只带 relaxed + simd 之一；**v1 建议带 simd 一版（11.9 MB 整）足够**，relaxed 留到确认可用再加。

### 2.3 运行时怎么接（不引 npm 依赖）

官方 `web/site/worker.js`（5.4 KB）就是现成参考：用 `WebAssembly.validate` 选 simd/relaxed → `import(glue)` → `module.default({module_or_path: code})` → `new module.Mili()` → `load_yomi → load_trunk → load_adapter(linxi/suqing) → read(text) 得到 sentences → speak(symbols, tones, handle, speed, pitch, 0)` → float32 audio。**这套在浏览器 demo 已跑通（试听页就是它）；Node 侧能否原样跑通尚未实测，是第 1 步 POC 的 gating。** 拟用 `node:worker_threads` 起一个常驻 worker（不必每次起进程）：

- 新建 `src/tts/mili.js`（门面，模式模仿 `kokoro.js`）：`isInstalled()`（列 8 个文件非空）、`synthesize({text,voice,rate,pitch})`、`shutdown()`、`reset()`、`MILI_VOICES`（linxi/suqing）。
- 新建 `src/tts/mili-worker.mjs`：载入 wasm，常驻。加载一次（trunk + yomi 常驻内存）；两个 126 KiB adapter 一次载入并缓存 handle（官方 hot-swap 0.043 ms）。
- 消息协议：`{id,type:'speak',text,voice,speed,pitch}` → `{id,type:'audio',wav:ArrayBuffer}` / `error`。主线程单并发队列（与 kokoro 一样 MAX_CONCURRENCY=1，官方 1 线程 27~34×RT，排队即可）。
- `rate` → 官方 `speed`（中文默认 speed 0.98，按官方 calibrated default）；`pitch` → 12*log2(tts.pitch) 的 semitone（官方接口 support 0..±6）——可选做；v1 至少把 speed 做对，pitch 可先忽略并在 UI 注明。
- 缓存：同 kokoro 的内存 LRU（`sha1(text+voice+speed+pitch+seed)`，最多 8 条）；`seed=0` 固定（官方默认），同文本同音色可复现。
- 超时：120 s（`worker_threads` 用 Promise 计时 + terminate 重建）；`shutdown()` 要 terminate 并 settle 等待者；`server.on('close')` 挂上（现在挂的是 `tts.shutdown()` 一并）。
- 错误码沿用现有：`voice_unavailable` / `mili_not_installed`（或 `engine_unavailable`）；**绝不回退到 windows**（§19 红线）。
- 不要用 Python 包：`mili-tts` Python 推理需 `torch>=2.4`（GB 级）且 Python 3.11；与项目「零运行时依赖/便携」冲突，不建议。不要重新编译 `zh_frontend` CLI（README 只给源码；选 wasm 省这一步）。

---

## 3. 现有代码接触点清单（0.24.0 快照）

`rg -i kokoro` 命中 **128 行 / 14 个文件**（src 9 + public 2 + scripts 2 + config 1…），按文件：

| 文件 | 现状（要改/删） |
| --- | --- |
| `src/tts/kokoro.js`（256 行） | **删**（子进程 + 模型 + 缓存 + 950 等）。新 `mili.js` 的模板 |
| `src/tts/install.js`（10 KB） | **删**（Kokoro 下载器/进度/状态） |
| `src/tts/assemble.js`（2 KB） | **删**（只给 Kokoro 的 model.int8.onnx 分片拼回） |
| `src/tts/engine.js` | 11 行 import kokoro→mili；15-16 ENGINE_KIND/LABEL 加 `mili` 去 `kokoro`；74-88 的 Kokoro block 改为 MILI_VOICES；140/143 engineStatus；165-172 synthesizeById |
| `src/tts/index.js` | import/export kokoro、KOKORO_VOICES、installKokoro/installState、isKokoroInstalled、synthesizeKokoro、shutdown/reset 的 kokoro 调用（7,17,20,23-27,54,59）→ 换 mili（import * as miliEngine; MILI_VOICES; 不导出安装） |
| `src/tts/voice.js` | 116-135 的 `KOKORO_NAMES` / `normalizeVoiceId`：旧裸 `zf_xiaoxiao` 等→`kokoro:*` 的归属要改（见 §4）；删旧映射或留提示表 |
| `src/config.js` | 203-207 `tts.kokoro.threads` 默认 → 删；加 `tts.mili`（无参数也可，见下）；351-390 normalizeTts 的 kokoro 迁移分支；defaults `tts.voices.female` → `mili:linxi`（见 §4）；注释里所有 kokoro 例子 |
| `src/server.js` | 65-68 import（installKokoro/kokoroStatus/isKokoroInstalled/KOKORO_VOICES）→ 删；510 `kokoroInstalled` → `miliInstalled`（或从 `tts.engines` 看）；917-923 / 1678-1680 的 kokoro 分支→ mili 分支；937-942 tts.kokoro.threads 校验→删；1337-1410 handleTtsVoices 的 kokoro 状态、handleTtsInstall/Status、`/api/tts/install` 路由（2766-2767）→ 删；`/api/tts/voices` 的 engines 加 `mili` |
| `src/index.js` | 7-19 启动横幅 `kokoroStatus()`/“Kokoro ... 159MB”；51 `kokoroInstalled` → mili 的“已就绪（mili-tts 13–17 MB，目录 ...）” |
| `public/index.html` | 289 `<label>Windows / Kokoro...` → 本地引擎状态；292-299 下载按钮/进度条整段删 |
| `public/app.js` | 726 ttsEngines 默认；879-887 读 kokoro 状态；952-1038 renderKokoroState/pollInstall/事件 → 删；671、1712/1719-1721、2242、2632 的文案/错误码改 mili；1556 NPC 页“Kokoro 专属音色”注释改普通 |
| `scripts/dist.mjs` | 99-111 `ensureModelAssembled('kokoro')` + 10 文件清单 → 换 `mili` 的 files.json 文件列表；92-128 syncTtsEngine |
| `scripts/split-tts-model.mjs` | **删**（只为 Kokoro 108.91 MiB 分片而存在） |
| `.gitignore` | 6-7 两个 `tts-engines/kokoro/model.int8.onnx*` 删；mili 文件无大文件不进 ignore |
| `workshop/description.txt`、`workshop/item.vdf`、`workshop/release/README.txt`、`workshop/publish.mjs`、`workshop/README.md` | 文案里“Kokoro 引擎 159MB/下载”改 mili（发布时一并）；publish 的 tts-engines 校验一般是通用目录，需确认/改 TTS 引擎文件清单；容量校验 400→ 单来看 |
| docs | `docs/tts.md` §14–§21 大段 Kokoro 历史（**保留为历史记录，不改结论**，只在页首加「已被 mili 替换」注）；`configuration.md` tts.kokoro 条目→删/mili；`api.md` install 接口删除；AGENTS 目录树/§6 摘要更新；`README.md` 文案提 Kokoro 的地方改；`verification-log.md` 是历史记录不改 |

> 注：`src/tts/synth.js` 只在一句注释提「与 Kokoro 共用 wavDataSize」——改字；`src/tts/util.js` 未动。
> `scripts/dist.mjs` 里 `syncTtsEngine` 会 `ensureModelAssembled`；删 `assemble.js` 后这个调用也要删（否则 import 找不到）。

---

## 4. 配置、数据与旧值迁移（最容易踩）

### 4.1 新默认（看用户这句「后续换成 linxi 这个女声」）

`src/config.js` defaults：
- `tts.voices.female`: `deepseek:stella` → **`mili:linxi`**。这是“新装默认”。
- `tts.voices.male`: 保持 `windows:Microsoft Kangkang`（mili 不带男声，不装 luchuan）。
- 删 `tts.kokoro.threads`（默认及 handlePutConfig 的校验块）；`tts.mili` 可不加配置（worker 内部固定；若要留超时：`tts.mili.timeoutMs:120000`）。
- 不用改 `defaultGender:'female'`：现在 female 默认 = mili:linxi。

### 4.2 旧值（已存 `kokoro:*`）不能静默改

红线（tts.md §19）：用户选过音色，拿不到就报错、**不换音色/引擎**。所以：
- `tts.voices.*` / `voice.json.voice` 里剩 `kokoro:zf_xiaoxiao | kokoro:zf_xiaoyi | kokoro:zm_yunxi`：**不写迁移映射**。新 `ENGINE_IDS` 没有 kokoro → `parseVoiceId` 返回 null；`resolveVoiceById` 要给出明确 detail：`「Kokoro 引擎已下线，请重新选择（推荐 mili:linxi 林溪 / mili:suqing 苏晴）」`；UI 走现有 `renderVoiceSelects` 的“已失效，请重选”分支（line 812-819），不要替用户选。
- 旧 `tts.engine === 'kokoro'` + `tts.kokoro.voiceMale/voiceFemale`（0.19.x 的 legacy，0.20 起 normalizeTts 已经处理）：`normalizeTts` 的 legacy 分支里 `legacyEngine==='kokoro'` 以前造出 `kokoro:*`；现在**应造出无效旧 id 让用户重选**，不能造个 mili 音色。或者直接改标 `mili:linxi`？——红线不允许静默换，所以仍然提示重选。实现：`normalizeTts` 不再往 kokoro 前缀写，遇到 legacy kokoro 直接留空 `''` + 返回 changed; UI `wanted` empty→自动 first available (mili maybe) = 自动挑，算“从未选过”的 permissible。**需在文档写清这一取舍**（旧 0.19 的 kokoro 用户会被当没选过→自动挑第一个可用=mili:linxi；和明确选过的不一样；没有状态可区分时就按“未选过”）。建议只在 bare legacy 分支(0.19 之前)这样，0.20+ 的 `kokoro:*` 保留失提示。
- `voice.js normalizeVoiceId`：去掉 KOKORO_NAMES→`kokoro:`（否则 new engine id list 未含 = 格式错）。可保留一个 `LEGACY_KOKORO_NAMES`（只为给友好提示，不自动转）；或最简让 `normalizeVoiceId` 返回原裸名 → `windows:zf_xiaoxiao` 会变 windows 假名，不好。**改注释：旧裸值不再升级为 kokoro, 保留成 `kokoro:<name>` 留给 4.2 的失效提示**（还是造 kokoro: 前缀）。可以。
- `data_test/config.json` 里现在是 `kokoro:zf_xiaoyi`（开发用）。**这不是用户正式配置，可直接改 `mili:linxi`**；或测试前重设。`releases/data/config.json` `female=deepseek:stella` 原样；用户若实际选过通过 UI 会存别处。测试用例的“旧 kokoro 409”需保留。
- `tts.kokoro.threads` 旧字段：`normalizeTts` 在 startup 删 `tts.kokoro` 整个（类似 0.22 删 disableThinking）：`delete t.kokoro; changed=true`。否则遗留键不动无害但不干净。

---

## 5. 改动清单（逐文件）

### 5.1 新增
- `src/tts/mili.js` — 对外：`MILI_VOICES`, `isInstalled`, `synthesize`, `shutdown`, `reset`；常量 `ENGINE_DIR = path.join(path.dirname(DATA_DIR),'tts-engines','mili')`；文件检查列表（§2.2 的 8 个 path + files.json）。
- `src/tts/mili-worker.mjs` — worker_threads entry，wasm 加载/消息（可照 `web/site/worker.js` 改 Node 版：去 DOM，`parentPort.postMessage`，读文件用 `fs.readFileSync`，不要 fetch/cache）。
- `docs/mili-tts.md` — 本文件。
- 测试：`scripts/test-mili-tts.mjs`（新），`npm run test:mili-tts` 脚本（对标 test-thinking-effort 等；都是零依赖 Node 自测）。

### 5.2 改（核心 4 个）
1. `src/tts/engine.js` 的 `ENGINE_KIND` / `ENGINE_LABEL` 新增 `mili: 'local'/'mili-tts'`；`listAllVoices` Kokoro 段（74-88）换：
   `for (const v of miliEngine.MILI_VOICES) push({id: 'mili:'+v.name, engine:'mili', engineLabel:'mili-tts', kind:'local', voice:v.name, label:v.label, gender:v.gender, available: miliEngine.isInstalled(), note: ...})`
   `engineStatus`（140-143）`mili: {kind:'local', label:'mili-tts', ready: miliEngine.isInstalled()}`；`synthesizeById`（165-172）`engine==='mili'` 调 `miliEngine.synthesize({text,voice:v.voice,rate,pitch})`，返回 `{...r,mime:'audio/wav'}`。
2. `src/tts/index.js`：`import * as miliEngine from './mili.js'`；export `MILI_VOICES`；`shutdown()/reset()` 加；删所有 Kokoro/install export。
3. `src/server.js`：删除 import（`installKokoro,kokoroStatus,isKokoroInstalled,KOKORO_VOICES`）→ `miliEngine...`；`handleTtsVoices` 的 `engines.kokoro` 换 `mili: {label:'mili-tts',kind:'local', ready: mili.isInstalled(), bytes:... }`；删 `handleTtsInstall`/`handleTtsInstallStatus` + 两个 route；`handlePutConfig` 的 `parsed.engine==='kokoro'` 分支→ `mili`：查 `MILI_VOICES` + `isInstalled`（缺→400 `engine_not_installed`）；删 `tts.kokoro.threads` 校验；`handlePutNpcVoice` 的 same；`/api/status` 的 `kokoroInstalled`→`miliInstalled`。
4. `public/index.html` + `public/app.js`：删「下载并安装 Kokoro」button/progress row 与 `renderKokoroState/pollInstall/ttsInstall` 事件全部；`ttsEngines` 增加 mili；`loadTtsEngines` 不再调 renderKokoroState；状态栏只写「本地引擎 mili-tts 已就绪（约 16 MB）」；错误文案 `kokoro_failed`→`mili_failed` 等（可在 ERROR_TEXT_LABELS 加）；`ttsStatus` 在 `engine==='kokoro'` 的文案→mili。

### 5.3 删（Kokoro 退场）
```
src/tts/kokoro.js
src/tts/install.js
src/tts/assemble.js
scripts/split-tts-model.mjs
tts-engines/kokoro/**            # 源码 + releases + workshop/release 同路径
```
以及 `scripts/dist.mjs` 的 `ensureModelAssembled(path.join(src,'kokoro'))`、KOKORO 文件列表（99-111）；`workshop/publish.mjs` / description / item.vdf / release README 中「Kokoro 159MB」相关文案；`.gitignore` 6-7 行。
（`workshop/publish.mjs` 的 `tts-engines` 允许列表是通用目录，可能不用改校验逻辑；只要不列固定文件名就要确认 `validateContentDir` 的“必须文件”清单有没有写死 kokoro 文件数/字节——需和 `scripts/dist.mjs` 同步改。）

### 5.4 版本
`package.json` 0.24.0 → **0.25.0**（新增本地引擎 = MINOR；有旧配置失效但按迁移提示处理，不算 MAJOR）。全库文档别手写版本号（保持单一来源）。`package-lock` 同样。

---

## 6. 实施顺序（建议）

| 步 | 内容 | 产出 |
| ---: | --- | --- |
| 1 | 从官方 repo 的 `web/site/files.json` 对应文件抓一份 `tts-engines/mili/`（sha 校验）；在 Node 24 写小脚本加载 wasm，跑 `linxi` 与 `suqing` 合成同一句；对比上一轮试听的 20 段（同字同音同感）| POC：wasm in Node 能否跑通、启动耗时/内存 |
| 2 | 写 `src/tts/mili-worker.mjs` + `src/tts/mili.js`（队列、timeout、LRU、shutdown）| 引擎层 |
| 3 | `engine.js` 注册/`index.js` 出入口/`config.js` 默认/`voice.js` 旧值处理/`server.js` 接口 | 逻辑 + API |
| 4 | `public/` 删除安装 UI、状态文案；`scripts/dist.mjs` 换文件清单；删 Kokoro 文件/脚本/资源 | UI + 打包 |
| 5 | 文档：`configuration.md`（tts.kokoro→tts.mili）、`api.md`（删 /api/tts/install）、`AGENTS.md` 目录树/摘要、`README.md`、`docs/tts.md` 顶部加“已被 mili-tts 取代”注；`verification-log.md` | 文档 |
| 6 | 全量回归 + `npm run build:backend` + `npm run dist:win` + `node workshop/publish.mjs --pack-only` 校验；出 0.25.0 | 发版 |

---

## 7. 验证计划（至少）

- **引擎层**：`isInstalled` 全文件齐/少一个非空文件/0 字节 → true/false；`synthesize('linxi'/'suqing')` 返回 RIFF/WAVE、24 kHz 单声道、非 0 字节、两音色 WAV 不同；`rate` 变化时长变；`pitch` 变；2048 字长文本、单引号/括号/数字/英文混读不炸；timeout、`shutdown`（worker 被杀、无遗留进程/定时器）。
- **接口**：`/api/tts/voices` 清单没有 kokoro、有 `mili:linxi`/`mili:suqing` 且 available；`GET /api/tts/voices` `engines.mili.ready:true`；`PUT /api/config` 接受 `mili:linxi` 拒 `mili:xxx` 400、拒已下线的 `kokoro:*` 给明确 400/409；`POST /api/tts/preview {engine,voice}` 与 `/api/tts/audio/:rid` 200；`/api/tts/install` 应 404。
- **红线**：旧配置 `kokoro:zf_xiaoyi` → `voice_unavailable`（文案“Kokoro 已下线，请重选”），绝不出声、不回落 windows；缺 `tts-engines/mili` → `engine_unavailable` 不同回落；任何错误不自动换。
- **端到端**：`speak()` → `synthesizeById` 走 mili（真实一句 10 条之一），检查 LLM 回复字节不变（TTS 仍旁路、不阻流）；自动播放 204 静音、手动 200；缓存命中 `cached:true`；日志 `kind:'tts'` engine `mili` voice `mili:linxi`。
- **打包**：`npm run dist:win` 复制 `tts-engines/mili` 文件数/字节、`releases/tts-engines/kokoro` 不存在；`node workshop/publish.mjs --pack-only` 内容总大小 ~112 MB、文件列表正确；`--test` 便携版启动能拉到 wasm、能出音；无 npm 依赖新增（package.json 不变）；`node --check` 全过。
- **回归**：原 TTS 定向延长测试（0.19.2/0.20 的 409 不回落/混搭/缓存）改成 mili 基线重跑；`test:thinking-effort`/`test:knowledge`/`test:game-editor` 全过。
- **性能实测**（复测）：20 段试听页是事实：13.4–36.4 s 音频 382–1285 ms（27–34× 实时），与官方 16.8–17.7× 同向；worker 冷启动（wasm load+trunk+yomi）单次预计 ~百 ms~s级，measured 后定 `estimateMs`。内存目标 <200MB（官方 browser 72MiB）。

---

## 8. 风险/注意

1. **mili-tts 很新**（2026-12-28 首发布、12-31 就 v0.3.1）：pin 死当前文件哈希 + `files.json` 全清单/校验；不要自动拉最新；把 LICENSE/NOTICE 随包。
2. **wasm 运行时的 Node/Electron 兼容**：本次试听页是 Chromium 的 WebAssembly；0.25.0 已在 Node 24（`test:mili-tts`）跑通；Electron 44 的 Node 见 `--test` 冒烟。`package.json engines >=20` —— Node20 对 WASM SIMD 在支持，但 relaxed SIMD 视版本；**默认带 simd 版**，relaxed 仅当 `WebAssembly.validate` 通过才用（worker.js 本身就这么判断）。
3. **不要引第三方 npm**：wasm/glue 是静态资源（不是 node_modules 依赖），只放在 `tts-engines/mili/`，`src/tts/mili.js` 走 `node:fs` + `node:worker_threads` 读取；所有加载都走 path 校验。
4. **旧配置/红线**：见 §4.2；`kokoro:*` 一定要“报错提示重选”，不能默默变成 linxi；做成 explicit migration note。测试覆盖。
5. **`tts.rate`/`tts.pitch` 语义**：Kokoro 有 length_scale；mili 的 speed/pitch 是 `speed` 乘 default_speed(zh 0.98)、pitch 是 semitone。要定义换算；无法做就明确 UI 说“mili 暂不支持 pitch”。不要把现有 `tts.rate` 的全局默认 1.0 弄成 0.98。
6. **`maxChars=600`**：官方 demo `<textarea maxlength=400>` 只是 UI；`mili.read(text)` 可读分句，需实测 600 字（我们试过 152 字 OK）；若超出，用现有 `text.js` 截句兜底。
7. **文件大小/打包账**：删 Kokoro 的 159.2 MB 之后 `workshop/publish.mjs` 的 400MB 上限检查仍过（~112MB），原 254.7 数字在 docs 多处要改；不要忘记 `releases/tts-engines`、`workshop/release` 现场文件。
8. **许可证**：mili-tts 代码/权重 Apache-2.0 → 只需随包 LICENSE/NOTICE。与 NeuTTS（已否）不同，没有 commercial threshold。
9. **关门即退**：worker_threads 不是 child process，但同样必须在 server close / app stop 时 `terminate`（`mili.shutdown()`），不要留 timer（unref）。

---

## 9. 规模/工作量判断

- 新 `mili.js` + worker ~250–350 行；`engine/index/config/server` 改造 ~150 行；删 ~360 行 Kokoro 代码 + 12 个资源文件；UI ~80 行改。
- 预计 1 人 2–3 天（含 POC/回归/打包）。主要不确定性是 Node 跑 wasm 的打包细节，不是算法。
- 成果：语音引擎目录 159.2→约 16.6MB（或 13.0），整个包轻约 143MB；没有下载步骤（开箱即用），用户试听已认可。

---

## 10. 实施记录（0.25.0，2027-01-01）

- `tts-engines/mili/` 已下载：12 文件 16,614,224 B（含 files.json 重写为 linxi+suqing 两音色，加 checksums.sha256、LICENSE、NOTICE）：
  simd/relaxed 两套 wasm+glue、yomi Q4_1、trunk Q8、linxi/suqing 两个 `.film.gguf`。
- 新增 `src/tts/mili.js`（isInstalled / engineBytes / MILI_VOICES / synthesize / shutdown / reset，worker_threads 常驻 worker）
  + `src/tts/mili-worker.mjs`（Node 加载官方 web wasm；24 kHz PCM16 WAV，串行队列 / 120s 超时 / 8 条 LRU）；
  `scripts/build-backend.mjs` 增编 `dist/mili-worker.cjs`、`package.json` build.files 纳入该文件。
- Kokoro 全退场：删 `src/tts/kokoro.js` `install.js` `assemble.js` `scripts/split-tts-model.mjs` `tts-engines/kokoro/`；
  `engine.js/index.js/config.js/server.js/public/app.js/public/index.html/scripts/dist.mjs/workshop/publish.mjs` 相关块改写；
  `tts.voices.female` 默认 → `mili:linxi`；`tts.kokoro` 默认/校验删；旧 `kokoro:*` 给「Kokoro 引擎已下线，请重新选择音色」不静默替换。
- 验证：`npm run test:mili-tts` **20 项 ALL PASS**（默认/注册表/真合成 x2/缓存/旧值提示/HTTP /api/tts/voices/preview/config/install 404）；
  `npm run build:backend` 过（backend.cjs 417.3kb + mili-worker.cjs 7.0kb）；`npm run test:thinking-effort` 16 / `test:knowledge` 14 / `test:game-editor` ALL PASS。
  `npm run dist:win` 出 `releases/WorldApartNpcAgent-0.25.0-win-portable.exe` 100,095,728 B；`releases/tts-engines/mili/` 12 files 16.6 MB；
  便携版 `--test` 启动：`version=0.25.0 isTest=true dataDir=...\releases\data_test port=8790`，`/api/tts/voices` → `engines.mili.installed=true bytes=16598564 voices=mili:linxi,mili:suqing`，CloseMainWindow 正常退出。
- 两轮复核：第 1 轮修 worker 并发 init、`execArgv: []`、checksum 必填清单（14→19 项）；第 2 轮修 shutdown 排队残留、`tts.pitch` 半音换算（`12*log2`）、过时文档（19→20 项）。详见 `docs/verification-log.md` 0.25.0 条。
