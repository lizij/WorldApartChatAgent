# AGENTS.md — 《不问凡尘》外置 AI NPC 对话 Agent

一个 **Windows 桌面程序**：双击 portable exe 即在本进程内启动本地 OpenAI 兼容服务并打开管理窗口；
游戏把 NPC 对话请求发到本程序，本程序转发给真实 Provider（默认 deepseek-flash），
并为每个 NPC 维护**互相隔离的长期记忆**。关窗即完全退出，无后台残留。

不使用任何通用 agent 工具：身份识别、记忆注入、落盘、摘要全部是确定性代码，
模型每轮只做一次直出回复，真流式返回，响应速度与裸模型一致。

**版本号**：标准 semver 三位，**单一来源是 `package.json`**（禁止别处手写）；按
「破坏性变更→MAJOR / 新功能→MINOR / 修复·文档→PATCH」**每次有效交付递增一次**，
自动展示在 Electron 窗口标题、管理页顶部与启动横幅。完整规约见
[docs/contributing.md](docs/contributing.md)（版本号 / 代码约束 / 红线，改本项目前先读）。

---

## 0. 文档路由

| 我要做什么 | 看哪个文件 |
| --- | --- |
| 了解产品形态、运行原理与使用 | 本文件 §1–§2 |
| 改版本号 / 代码约束 / 提交前红线 | [docs/contributing.md](docs/contributing.md) |
| 开发 / 测试 / 打包 / 提交发布全流程 | [docs/dev-workflow.md](docs/dev-workflow.md) |
| 配置项（全部键、默认值与注意点） | [docs/configuration.md](docs/configuration.md) |
| NPC 识别、注入优先级与记忆摘要规则 | [docs/memory-rules.md](docs/memory-rules.md) |
| NPC 记忆与游戏设定知识库 · 完整设计（16 轮复核） | [docs/knowledge-base.md](docs/knowledge-base.md) |
| 管理接口与日志字段 | [docs/api.md](docs/api.md) |
| 语音朗读（TTS）方案、引擎选择与界面设计 | [docs/tts.md](docs/tts.md) |
| NeuTTS Mini 1 替换 Kokoro · 可行性评估 | [docs/neutts-mini.md](docs/neutts-mini.md) |
| mili-tts 替换 Kokoro · 完整方案评估（定案） | [docs/mili-tts.md](docs/mili-tts.md) |
| 游戏编辑器（世界/人物设定编辑）设计 | [docs/game-editor.md](docs/game-editor.md) |
| 游戏编辑器「视频管理」子 tab | [docs/video-manager.md](docs/video-manager.md) |
| NPC 视频数据调研（留影石 / 结缘） | [docs/npc-video-research.md](docs/npc-video-research.md) |
| 管理页排版与文案优化 · 方案评估 | [docs/ui-polish.md](docs/ui-polish.md) |
| 思考强度设置（替代禁用思考链）· 方案评估 | [docs/thinking-effort.md](docs/thinking-effort.md) |
| 实验性功能正式化 + 知识库归位 · 方案评估 | [docs/formalize-features.md](docs/formalize-features.md) |
| 历史验证证据、缺陷复盘与排障 | [docs/verification-log.md](docs/verification-log.md) |
| 目录结构、构建产物与文件职责 | 本文件 §3 |

---

## 1. 运行原理

```
游戏（NPC 对话，OpenAI 协议 /v1/chat/completions，SSE 流式）
   │  system（世界观/角色设定/当前场景/输出格式）+ 玩家发言
   ▼
本程序（127.0.0.1:8790，单进程：Electron 窗口 + 内嵌 HTTP 服务）
   ① Key 鉴权
   ② 确定性分类：NPC 对话 / 对话记忆压缩器 / 探测
   ③ NPC 对话：正则解析「## 角色设定 你是 XXX」→ 稳定 slug + sessionId
   ④ 读 data/npcs/<slug>/memory.md 与该 NPC 的 prompt.json，准备 system 注入
      （长期记忆 + 外置设定提示词；提示词独立于记忆开关，插在记忆之后、输出格式提醒之前）
   ④.5 【可选】请求重写：开启时先额外调用一次上游，逐条改写游戏下发的
      **全部 system 模块**，删除或改写与外置提示词/记忆冲突的描述
      （`## 输出格式` 逐字保留；单模块失败自动回退该模块原文）
   ⑤ 模型名映射（思考强度按配置，默认 low）+ 输出格式强化提醒 → 转发上游
   ⑥ SSE 真流式原样回传游戏（不缓冲），旁路 Tee 解析回复文本、思维链与 usage
   ⑦ 响应结束后异步（不阻塞玩家）：
      - conversations.jsonl 追加 player/npc 两条
      - state.json 更新（轮次、最近游戏状态）
      - 每 N 轮一次非流式短调用，合并压缩重写 memory.md
      - 空闲兜底：该 NPC 空闲超时且记忆仍有落后轮次时补压一次（后台每 5s 扫描）
   ⑦.5 【可选】语音朗读：日志经 SSE 推到管理页，页面按需请求
      `GET /api/tts/audio/<rid>` → 后端用 Windows 内置语音（WinRT）合成 WAV →
      页面 <audio> 播放。**不点播放就不合成**，回复路径与字节完全不受影响
   ▼
真实 Provider（默认 https://api.deepseek.com → deepseek-flash）
```

### 关键设计点

- **快**：回复路径只有一次模型调用、真流式直通；异步摘要在回复结束后才发生。
  `upstream.reasoningEffort:"auto"`（不注入）时内容首字约 **3~5s**（reasoning 占 1000 字上下）；
  默认 `low` 档（是否生效由上游模型决定）。
- **思考强度**：`upstream.reasoningEffort` = `auto`（不发送，跟随模型默认）/ `low`（默认）/ `high` / `max`。
  仅当玩家显式设了 `low|high|max`、且请求里既无 `thinking` 也无 `reasoning_effort` 时，才在
  **NPC 对话**请求顶层补 `reasoning_effort`（DeepSeek：low/high/max 开启思考，默认 high）。
  调用方自带时**绝不覆盖**；不注入 compressor/probe；内部调用仍固定 `thinking:{type:"disabled"}`。
  游戏原始请求**从不带** `thinking`/`reasoning_effort`（351 条历史请求实测为 0）。
  **不要**为了压延迟而默认禁用思考：实测同一 system 下，禁用思考会让 NPC 忽略
  游戏在 system 里下发的复杂约束（世界观规则等），只按眼前一句话回复；开启思考才与裸模型一致。
  原 `upstream.disableThinking` 已下线（启动时自动清理旧键，不映射）。
- **回复格式兜底**：游戏侧多为 `stream:false`。模型偶发违约——把整段游戏 JSON 又塞进 `content`（双层 JSON）、
  `content` 里写了未转义的双引号、或输出被截断——这会让游戏把原始 JSON 当正文显示。
  非流式回包会先做确定性修复（`src/replyRepair.js`）再返回，日志记 `reply_repaired`；
  流式已逐字节发出，无法回改，只能记账。
- **隔离**：请求间无状态，每个 NPC 独立 slug / sessionId / 数据目录，不存在会话串扰。
- **外置设定提示词**：玩家可设**全局提示词**（对所有 NPC 生效）与**逐 NPC 个人提示词**
  （`data/npcs/<slug>/prompt.json = {useGlobal, text}`，兼容旧版 `style.json` 并自动迁移）。
  二者合为一条 system，插在最后一条 user 前（记忆之后、输出格式提醒之前），
  **独立于记忆开关**，首轮即生效。内容不限于说话风格，可写人物设定、世界观、口吻、
  称谓、尺度、长度、禁忌、剧情走向等一切方面。逐 NPC 可勾选"不叠加全局"。
  全局与逐 NPC 各限 4000 字。
- **优先级（重要）**：唯一不可覆盖的技术底线是**本轮 JSON 输出格式 / 必需字段 / 枚举取值**
  （否则游戏无法解析）；其下依次为 **全局/个人提示词 > 长期记忆 > 游戏下发的全部内容**
  （含角色设定、角色背景、世界观、表演尺度、时间地点场景）。注入文案与位置共同声明该层级。
- **多 NPC 共演（默认关闭）**：玩家用括号把另一位**已有档案与 intake** 的 NPC 拉进
  当前对话（`（章籽梦走进来）`、`章籽梦，你怎么看`、`（章籽梦离开了）`）。配角走**独立请求**：
  用 B 自己的 intake 角色卡、B 的长期记忆、本工具账本里的共享对话、双方提示词构造；
  主角的请求里只有“B 在场”与 B 的公开台词，**拿不到 B 的设定、记忆与心里活动**。
  一轮最多 2 次**发言调用**：谁被点名谁先跑，后者看到前者输出再生成；超出预算的反应
  顺延到玩家下一轮。B 的台词由系统插入 A 回复的 `content` 字符串内部（JSON 转义），
  仍是单条 JSON、真流式（只对插入点做局部缓冲）。**B 先跑失败 → 整轮作废、不落盘**；
  A 先说完后 B 失败 → B 缺席，不写任何“未接话”叙事。B 不产出 `emotion/control/intent`，
  不参与游戏结算，也不得声称赠物、交易、关系或任务结果。B 写自己的记忆默认开启。
  共演开启时请求重写同样覆盖 B 的世界规则与角色卡（姓名/身份硬校验，失败只回退 B）。
  **每个 NPC 需单独开启**（`data/npcs/<slug>/cast.json={enabled:true}`，默认关闭）：
  未开启的 NPC 不参与任何共演判定，括号里的名字/台词只作为事实与导演指令。
  调试可用显式指令 `/invite 名字`、`/add 名字`（入场）与 `/leave 名字`、`/remove 名字`（离场）
  （始终生效，优先于台词，remove/leave 优先，指令会从
  发给模型的玩家文本里剥离；剥离后为空时模型看到“（玩家没有开口）”）。
- **请求重写（默认关闭）**：开启后，NPC 对话在注入之前先额外调用一次上游，
  **逐条重写游戏下发的设定类 system 模块**（真实请求通常拆成多条，且可能与历史消息交错），
  删除/改写与外置提示词、长期记忆冲突的描述；**事实类模块原样透传、不参与重写**：
  `【相关经历】`、`【人物关系】`、`【任务接取】`、`【任务交付】`、`【好感变化】`、
  `【交情变化】`、`【赠出礼物】`、`【结交】` 是游戏已结算的事实，改写会让摘要与结算自相矛盾。
  契约边界收窄为 `## 输出格式` 里的 **JSON 结构**（字段名/层级/枚举取值）必须逐字保留；
  同一模块里的字段说明、`## 本轮会话状态`、`【本轮关系交互】`、`【先核对事实，再回应】`、
  `【经历使用规则】`、`【回应本轮诉求】` 都是普通规则，可随外置设定删改。
  每模块独立校验（输出格式结构一致、长度 30%~150%；非 `## 输出格式` 模块允许整模块删空，
  删空即从请求里移除该条 system），失败只回退该模块；
  枚举漏值/字段缺失会先用原 schema 自动补回（结构被改则仍判失败；补回后与原文等价时
  记为 noop，不算「修复格式」）；解析失败、上游报错或客户端断开时全部回退原文，不影响游戏请求。
- **执行日志详情**：每条请求可在管理页点击展开，查看最终发送给上游的完整 messages
  （标注游戏原始 / 游戏重写后 / 外置记忆 / 外置提示词 / 格式提醒 / 历史对话 / 玩家本轮）、思维链、
  完整回复与 token 总数；开启请求重写时另有「请求重写」区块（原始/重写后 system、
  行级增删、耗时、额外 token）。主日志只保留轻量摘要。请求详情落盘到
  `logs/details/YYYY-MM-DD.jsonl`，保留 14 天；内存只缓存最近 100 条，更早的按 `rid`
  从磁盘读取。流式精确 token 需开启 `upstream.includeUsage`（默认开启），否则按字符估算
  并在界面标 `≈`。
- **降级**：记忆层任何异常都退化为纯透传（warnings 落日志）；摘要失败只记日志；
  上游错误返回标准错误 JSON。
- **端口顺延**：`server.port` 被占用（残留进程 / 其他工具）时，启动自动在 `+1…+19`
  （8790–8809）内找空闲端口，**把实际端口写回 `config.json`** 并记
  `kind:"server", status:"port_fallback"`，管理页概览显示醒目提示（要求改游戏 Base URL）。
  只对 `EADDRINUSE` 降级，其他绑定错误照旧抛出；换过的端口不会自动切回 8790。
- **上游超时**：`upstream.connectTimeoutMs`（默认 15s）与 `requestTimeoutMs`
  （默认 300s，兼流式空闲超时）可在管理页「上游 Provider」直接改；若超时来自游戏端
  自己的 HTTP 客户端，调大这里无效。

---

## 2. 使用

### 普通使用（portable exe）

双击 `releases/WorldApartNpcAgent-<version>-win-portable.exe`：

- 自动在 **exe 同级 `data/`** 写配置/记忆/日志；首次启动自动生成 API Key。
- 窗口打开管理页，顶部 7 个 tab：**概览**（游戏连接信息 + 上游 Provider）、**记忆与提示词**、
  **对话增强**（请求重写 / 多 NPC 共演 / 语音朗读）、**实验功能**（游戏设定知识库）、**执行日志**、
  **NPC 记忆**、**游戏编辑器**（保存均即时生效）。
  停留的 tab 会记在本地（`localStorage` + `#hash`），刷新后回到上次页面，也可直接用 `#enhance`、`#labs`、`#npcs` 等直达。
- 游戏中填写页面顶部三项：Base URL（`http://127.0.0.1:8790/v1`）、API Key、Model ID
  （任意模型名都会被映射到配置的上游模型）。
- 重复双击只聚焦已开窗口（单实例）；关窗即退出。

**测试档（同一 exe，数据隔离）**

- 启动时带 `--test` 参数（或设环境变量 `WFC_TEST=1`）→ 数据目录改用 exe 同级 **`data_test/`**；
  不带参数 → 正式档 `data/`。两档**完全隔离**：各有独立的 `config.json`（各自 API Key）、
  `npcs/`（NPC 记忆与会话历史）、`logs/`，互不影响。
- 标题栏与管理页概览会显示 `[测试档]` 标识，概览页「数据目录」一栏可确认当前落在哪个目录。
- 同一时间只有一个实例（单实例锁），所以先关掉正式档再启动测试档。
  （CLI 与桌面窗口不同名，可同时存在；两者端口冲突时后者会自动顺延并写回自己的 `config.json`。）

### 开发

> 环境要求、启动命令、本地验证方式、打包出包、提交与 CI 发布的完整流程，统一见
> [docs/dev-workflow.md](docs/dev-workflow.md)。本节只保留速查：
>
> - `npm start` / `npm run start:test` / `npm run dev:desktop` / `npm run dist:win`
> - 调试一律用测试档 `data_test/`，禁止污染正式档 `data/`
> - 国内网络/沙箱打包前必须设 electron 与 electron-builder 的镜像变量（详见该文 §3）

### 配置项（`data/config.json` 或 `data_test/config.json`，也可在页面编辑）

> 全部键、默认值与注意点见 [docs/configuration.md](docs/configuration.md)。页面保存即时生效（端口类需重启）。
>
> 三条最容易踩的：`upstream.reasoningEffort` 默认 `low`（想跟随模型默认选 `auto`）；`maxMemoryChars` 必须与 `maxTokens` 匹配（中文约 1.4 汉字/token，调大不会让记忆变长）；`requestRewrite` 与 `multiNpc` 默认关闭，开启后 token 与延迟明显增加。

---

## 3. 目录结构

```
WorldApartProject/
├─ package.json               # type:module + electron-builder（仅 win portable）；version 是版本号单一来源
├─ AGENTS.md                  # 本文件（总览与文档路由）
├─ docs/                      # 分工文档：contributing / dev-workflow / memory-rules / configuration / api / verification-log / multi-npc
├─ electron/main.cjs          # Electron 主进程：起后端、开窗、单实例、关窗即退、便携 data/ 或 data_test/
├─ scripts/
│  ├─ build-backend.mjs       # esbuild: src/app.js → dist/backend.cjs（asar 内 CJS 单文件）
│  └─ dist.mjs                # portable 打包包装（备份/恢复 releases/data 与 data_test；同步 tts-engines）
├─ tts-engines/               # 预置语音引擎（约 159MB，**入库**）；出包同步到 releases/，工坊发布一并携带
├─ workshop/                  # Steam 工坊发布（整个目录 gitignore）
├─ public/                    # 管理页（原生 HTML/CSS/JS，无框架）
│  ├─ index.html  ├─ app.js  └─ style.css
├─ src/
│  ├─ app.js                  # 应用装配（CLI 与 Electron 共用）：start()/stop()
│  ├─ index.js                # CLI 入口：横幅（含测试档标识）、信号处理
│  ├─ config.js               # ConfigStore（热更新）、默认值、env 路径、--test 档位
│  ├─ server.js               # HTTP：游戏 API（Key）+ 管理 API（本机）+ NPC 编排 + 静态页
│  ├─ identify.js             # 请求分类、slug 归一化、游戏状态提取（纯正则）
│  ├─ upstream.js             # 上游转发：SSE 真流式直通 + Tee 捕获、非流式、超时
│  ├─ requestRewrite.js       # 请求重写：改写游戏 system、校验、行级 diff
│  ├─ cast/                   # 多 NPC 共演
│  │  ├─ plan.js              # 指令解析结果 → 在场状态 → 谁先开口
│  │  ├─ stage.js             # 括号入场/离场、正文点名、在场状态机
│  │  ├─ registry.js          # 名字/别名 → slug 名册（60s 缓存）
│  │  ├─ card.js              # 从 intake 抽取配角角色卡；A 是否认识 B
│  │  ├─ actor.js             # 配角独立请求、输出清洗
│  │  └─ merge.js             # 台词 JSON 转义 + 流内插入（content 内）
│  ├─ locks.js                # 按 NPC 串行队列
│  ├─ log.js                  # 环形缓冲（SSE 推送）+ 按天 JSONL
│  ├─ tts/                    # 语音朗读（Windows 内置语音 + 内置 mili-tts 神经语音 + DeepSeek 云端）
│  │  ├─ text.js              # JSON 兜底解包 → 去 markdown → 按模式抽取 → 按句截断
│  │  ├─ voice.js             # 系统语音枚举（10min 缓存）、音色解析、逐 NPC 设置、性别判定
│  │  ├─ synth.js             # Windows：PowerShell + WinRT 合成（并发 2 / 20s 超时 / LRU / 可 kill）
│  │  ├─ mili.js              # mili-tts：worker_threads + 官方 web wasm（单并发 / 120s 超时 / LRU）
│  │  ├─ mili-worker.mjs      # mili-tts worker_threads 入口：加载 wasm bundle（simd/relaxed）
│  │  ├─ cloud.js             # 云端引擎：DeepSeek TTS / 流式 WAV 修复 / 磁盘缓存
│  │  ├─ engine.js            # 引擎注册表：统一音色 ID `<引擎>:<音色>`、清单聚合、按 ID 派发
│  │  ├─ util.js              # 共用：临时目录、WAV 校验、数值归一化
│  │  └─ index.js             # 门面：清洗 → 按音色 ID 派发 → 合成；失败只报错，不换音色
│  └─ memory/
│     ├─ store.js             # 每 NPC 数据目录、state、对话追加、原文快照、逐 NPC 提示词
│     ├─ inject.js            # 长期记忆 / 外置设定提示词注入文本组装
│     └─ summarizer.js        # 异步长期记忆压缩
├─ dist/backend.cjs           # 构建产物（gitignore）
└─ releases/                  # portable exe 与其同级 data/、data_test/（gitignore）
```

运行时数据：**正式档目录名 `data/`，测试档 `data_test/`**（CLI 与便携版同样规则）。
开发态位于项目根，便携版位于 exe 同级；两档结构一致、内容完全隔离。
**语音引擎不在这里**：mili-tts 运行时与模型（约 16.6 MB，`tts-engines/mili/`）放在 **exe 同层的 `tts-engines/`**，
由正式档与测试档共用（见 [docs/mili-tts.md](docs/mili-tts.md)）。

> **启动即检测**：程序启动时检查 `tts-engines/mili/` 的 `files.json` 列出文件是否齐备；
> 齐备则 `miliInstalled=true`、无需任何下载；缺任一文件视为未安装，此时若配置仍是 mili，
> 朗读会报错跳过而**不**改用系统语音（选定的音色不得被替换，见 [docs/tts.md](docs/tts.md) §19）。
> 启动横幅与管理页都会显示引擎状态。`tts.voices.female` 默认 `mili:linxi`、`mili:suqing` 也可选。
>
> **预置分发**：源码根的 `tts-engines/`（**已入库**，约 16.6 MB）+ `npm run dist:win` 会自动同步到
> `releases/tts-engines/`（exe 同层）；`node workshop/publish.mjs` 再把它一并打进工坊内容包，
> 玩家订阅后开箱即可用 mili-tts，无需联网下载。

```
data/  或  data_test/
├─ config.json
├─ rewrite-cache-exact.json   # 机制 1 全局 LRU 缓存（默认 1000 条，防抖落盘）
├─ logs/YYYY-MM-DD.jsonl      # npc / compressor / probe / summary / idle_flush / memory_write / memory_edit / config / server / auth / tts（tts 成功只落盘，不进执行日志）
├─ logs/details/YYYY-MM-DD.jsonl # 请求详情（完整 prompt / 思维链 / 回复 / usage），保留 14 天
├─ tmp/tts/                   # 语音合成临时目录（job.json / *.wav，用完即删；启动首次使用时清空）
└─ npcs/<slug>/
   ├─ state.json              # slug/sessionId/名称变体/轮次/摘要水位/最近游戏状态
   ├─ memory.md               # 长期记忆（摘要器重写；回复前注入）
   ├─ prompt.json             # 该 NPC 个人提示词 {useGlobal,text}（可选；回复前注入）
   ├─ voice.json              # 该 NPC 语音设置 {enabled,gender,rate,pitch,voice}（可选；缺失=跟随全局）
   ├─ aliases.json            # 玩家可编辑的别名 {names:[]}（可选；共演点名识别用）
   ├─ cast.json               # 是否允许作为配角参与共演 {enabled:true}（可选；缺失=关闭）
   ├─ stage.json              # 共演在场状态 {sceneKey,onStage,updatedAt}（可选）
   ├─ conversations.jsonl     # 该 NPC 的完整会话历史（每轮玩家/NPC 各一条，只追加）
   ├─ backups/memory-<时间戳>.md # 「AI 修改记忆」保存前的时间戳备份（全部保留，可手工回滚）
   └─ intake/<时间>.md         # system 原文快照（首见或内容变化时）
```

---

## 4. NPC 识别与记忆（摘要）

- **识别**：解析 `## 角色设定` 得角色名 → 归一化（剥品阶/外观前缀、`~心境`、尾随数字）→ 稳定 slug；mod 全名按 `## 角色背景`「以原名开篇」校正，只在候选名含数字时生效。
- **注入**：只新增 system，绝不改写游戏原文；仅当该 NPC 已有真实记忆时注入，首轮不注入。
- **优先级**：本轮 JSON 输出格式/必需字段（唯一底线）> 全局/个人提示词 > 长期记忆 > 游戏下发全部内容。
- **摘要**：七分区「状态卡」模板（身份与称呼/关系/经历与进度/未了之事/赠予往来/习惯与忌讳/同场），
  一行只写一件事 ≤60 字、【经历】【未了】用编号；**禁**「她已认下/应下/受住/放话」这类复述前缀与
  「于是/随后/接着/又」这类过程连接词；`{GIFT}` 必须换成真名。旧「玩家所述，未经证实」分区已删除。
- **兜底**：水位触发 + 空闲 `idleFlushMs` 补压；超限先回喂重试、仍超限按板块预算压缩
  （七分区全保留，只裁刚好需要的字数；砍掉 >8% 才告警）。
  摘要窗口按 `state.lastSummaryLine`（`conversations.jsonl` 非空行水位）切片，**只喂新对话**，
  不再「取最近 N 条」重复摘要同一段；注入裁剪按分区优先级，身份与关系最后才动。
- **游戏事实解析（2026-11 更新）**：新版游戏不再下发 `## 过往要事`，改为按轮下发
  `【任务接取】`/`【任务交付】`/`【相关经历】`/`【人物关系】`/`【好感变化】`/`【交情变化】`/
  `【赠出礼物】`/`【结交】`。程序把它们归为「事实」：请求重写原样透传、快照哈希排除、
  摘要器当「已确认事实」喂入。`state.pendingFacts` 会跨轮缓存最近的任务事实与结算事件，
  直到摘要成功消费后清空（否则只在任务轮出现的事实会漏进记忆）。
- **重写缓存**：`cache.mode=exact` 时按**单个 system 模块**建指纹（模块原文 + NPC + 外置设定/记忆 +
  模型参数 + 上游地址）复用已校验结果；只有变化的模块才重写，全部命中时不再调用上游。
  `mode=none` 与未加缓存逐字节一致。
- **解析红线**：真实 system 是 CRLF——换行后的空白只用 `[ \t]`、取值只用 `[^\r\n]`、跨行写 `\r?\n`。

> 完整规则（归一化与 mod 校正细节、摘要六分区与归类边界、空闲兜底、超限重试、缓存机制 1、游戏请求格式备忘）见 [docs/memory-rules.md](docs/memory-rules.md)。

---

## 5. 管理接口（仅本机，无需游戏 Key）

游戏侧 `POST /v1/chat/completions`、`GET /v1/models`（需 API Key），`GET /health` 免鉴权；管理侧提供状态、配置、SSE 日志、日志详情、NPC 记忆/提示词/别名/共演在场、语音朗读（语音清单/按 rid 合成/试听/逐 NPC 音色）与记忆改写等接口，均只接受本机访问。

> 完整接口清单、参数与日志字段见 [docs/api.md](docs/api.md)。

---

## 6. 已验证情况（摘要）

- 33 条真实游戏请求回放全部通过（14 个 NPC 正确隔离建档）；连续会话异步摘要、portable exe、档位隔离、真机接游戏均实测。
- 0.6.x 起逐版本复盘：请求重写（全部 system 模块、格式校验、整模块删除）、多 NPC 共演（插入/兜底/在场状态）、纯文本回复包 JSON、`{GIFT}` 意图修正等，均有假上游端到端或真机日志回归。
- 0.16.0：端口被占用时自动顺延并写回配置（含打包 exe 实测）、上游超时改为管理页可配。
- 0.17.0：适配游戏 2026-11 大更新（`## 过往要事` → 事实模块、`## 输出格式` 模块变厚）；
  事实模块原样透传、重写契约收窄到 JSON 结构、模块级重写缓存、快照哈希降噪、
  回复修复改为动态字段扫描；模块级 49 项 + 端到端 27 项 + 摘要 10 项 + 启动冒烟 6 项回归通过。
- 0.17.1：真机跑 0.17.0 后复核——重写只处理设定模块（`skippedFacts=6`）、模块级缓存 3/5 轮全命中、
  总耗时中位 19801ms → 1887ms、快照由每轮 1 份降为 5 轮 1 份；修掉一轮内同名结算事件
  （两条 `【好感变化】`/两条 `【赠出礼物】`）丢标签、以及 0.17.0 旧格式与新版并存导致的
  摘要事件重复；`scripts/dist.mjs` 改为只补回缺失文件，不再用备份覆盖运行期写入。
  打包 exe 以 `--test` + 假上游跑通真机链路（21 项：事实模块不透传、注入顺序、缓存命中、状态落盘）。
  正式交付版本号为 **0.17.2**（0.17.1 的中间产物被同一版本号的多次构建覆盖过，故统一升位后重新出包）。
- 已知结论：中文约 1.4 汉字/token；调大 `maxMemoryChars` 不会让记忆变长；开启思考才与裸模型一致（见 0.22.0 思考强度）。
- 0.18.0：新增**语音朗读**（Windows 内置 WinRT 语音，离线免费、零新增依赖）。默认关闭；
  开启后管理页自动朗读新到的 NPC 回复，执行日志每条可点 ▶ 手动朗读。文本清洗 / 性别判定 /
  音色解析 / 合成链路 / 四个管理接口 / 逐 NPC 音色 均有模块级与端到端回归（详见
  [docs/tts.md](docs/tts.md) 与 [docs/verification-log.md](docs/verification-log.md)）。
- 0.19.0：新增可选 **Kokoro 离线神经语音引擎**（sherpa-onnx + Kokoro-82M int8，Apache-2.0）。
  可选 **晓晓 / 小艺（女）+ 云希（男）**，实测 159.2 MB、安装 106 秒、国内 hf-mirror 可下。
  装到 exe 同层 `tts-engines/`（两档共用），管理页点一下下载并显示进度；默认引擎仍是 Windows。
  代价：合成比播放慢（24 字约 6.7 秒）。端到端 22 项回归通过。
- 0.19.1：**引擎归入「音色」**——不再单独成卡片，并入「语音朗读」卡片的【音色】小节；
  男/女声下拉随引擎换表，Windows 与 Kokoro 两套音色配置各自独立保存、切换互不覆盖。
  同时修掉 4 个缺陷：`/api/status` 缺 Kokoro 音色导致重载后回退、首屏并发把引擎重置为 windows、
  切页重复枚举系统语音、未开实验页就进 NPC 页时缺 Kokoro 音色下拉。回归 34 项通过。
- 0.19.2：**红线「选定的音色不得被替换」**——修掉 5 处静默换音色（引擎缺失改走 Windows、
  Kokoro 失败回退、系统语音名失效顶替、Kokoro 音色名失效顶替、下拉框显示成第一个）。
  现在音色或引擎取不到就报错跳过本条朗读（409 `voice_unavailable` / `engine_unavailable`），
  只在用户从没选过音色时才按性别自动挑。严格性 24 项 + 正常路径 14 项回归通过
  （见 [docs/tts.md](docs/tts.md) §19）。
- 0.20.0：**云端引擎 + 统一音色 + 性别判定修复**。
  · 音色统一为 `<引擎>:<音色>`，男声可用本地、女声可用云端，**混搭不再需要额外结构**；
    `tts.engine` 与 `tts.kokoro.voice*` 退休并自动迁移（`voice.json` 旧裸值一并升级）。
  · 新增 **DeepSeek 云端引擎**（`stella` 海星 / `tide` 暗潮）：上游 Provider 是 DeepSeek 时
    **自动复用**其地址与 Key，否则用独立配置；结果缓存在 `data/npcs/<slug>/tts-cache/`
    （文件名只含 hash，不含台词）。云端失败**不回落本地**。
  · 修掉「流式 WAV」的坑：DeepSeek 返回的 `RIFF`/`data` 长度是 `0xFFFFFFFF` 占位，
    不修则播放器一律拒收。
  · **性别判定修复**：改用游戏下发的 `- **身份**：女` 字段（21/21 覆盖），
    删掉不可靠的代词词频——旧算法把李清月、索雅都误判成男声。
  · 验证：云端 22 项 + 混搭 22 项 + 真实 DeepSeek 9 项 + 性别 21 项，全通过。
- 0.21.0：**新增「游戏编辑器」v1（世界设定 + 人物设定）**。管理页第 6 个 tab「游戏编辑器」→
  `src/gameEditor/` 现场解析当前游戏 YooAsset Luban bundle 作原版基线（tbnpcbasecfg 1743 /
  tbnpcaipersona 1159 / tbaiprompttemplate 233），读/写 `local.ai-timeout` 的 4 个 patch，逐字段
  diff / 原版对照 / 恢复原版 / 备份；接口 `/api/game-editor/*`；配置 `gameEditor.gameRoot`。
  设计/复核记录见 [docs/game-editor.md](docs/game-editor.md)。
- 0.21.1：**游戏编辑器界面改版 + 目录选择器**。按旧版 AI 编辑器截图重排：左栏导航 + 人物卡片网格 +
  双栏人物详情（字段/语言下拉、字数、原版对照）、世界设定双栏；游戏目录改用 Electron 原生目录选择器
  （`electron/preload.cjs` → `window.wfc.pickDirectory`），删掉文本输入框与 legacy 自动读。
- 0.21.2：**游戏编辑器：人物头像 + 世界设定中文名 + 文案复核**。`src/gameEditor/portrait.js` 从
  HeadPortrait bundle 的 DXT5 Texture2D 解出 PNG（`GET /api/game-editor/portrait/:id`；无图回退首字）；
  `promptLabels.js` 给 233 个世界设定模板中文名（旧 23 沿用旧 exe，新 210 按内容起名，列表不再露 key）；
  新增「游戏设置」tab 放游戏目录选择（原左下 ge-dirbox 移入右主区），全页去掉 catalog 指纹/字段等术语；
  修 `bundleCache` 按头像路径缓存导致每张 1.35s 的慢加载（改按 bundle 缓存 → 12–15ms/张）。
- 0.21.3：**兼容 2026-12 游戏的 `StyleCorrection` 括号旁白判定**。`NpcModel.StyleCorrection` 用
  `^\s*[（(][^）)]{1,40}[）)]` 判 `content` 以括号开头 → 自动追加「（系统提示，不是玩家发言）…」重答。
  ① 非流式确定性兜底：`replyRepair.relocateLeadingBracketReply` 把 content 开头连续的括号段挪到正文末尾
  （只换位置不改字），`warnings: style_bracket_moved`；流式回不去只记 `style_bracket_leading_stream`。
  ② requestRewrite 提示词补「`content 只写说出口的台词，不写括号旁白…` 与外置设定括号描写冲突」的
  典型删改例句，`CACHE_VERSION` 2→3。模块级 18 项 + 假上游端到端 2 轮全过。
  已出包：`releases/WorldApartNpcAgent-0.21.3-win-portable.exe`（100,087,765 B，2026-12-25）。
- 0.22.0：**思考强度设置（替掉禁用思考链）+ 管理页排版/文案优化**。`upstream.disableThinking` 下线 →
  `upstream.reasoningEffort`（`auto` 默认 / `low` / `high` / `max`，仅 NPC 对话、调用方优先、旧键自动删）；
  `scripts/test-thinking-effort.mjs` 16 项 PASS。管理页加设计 token / 页头 / 焦点态 / 白话文案（详见
  [docs/ui-polish.md](docs/ui-polish.md)）。方案与 4 轮复核见 [docs/thinking-effort.md](docs/thinking-effort.md)、
  [docs/ui-polish.md](docs/ui-polish.md)。
  已出包：`releases/WorldApartNpcAgent-0.22.0-win-portable.exe`（100,088,719 B，2026-12-25）。
- 0.22.1：澄清 `style_bracket_moved` 的 warning 中文文案（避免被读成“游戏又判了”）；0.22.0 的
  StyleCorrection 修复已由 12-25 日志复核有效。已出包：
  `releases/WorldApartNpcAgent-0.22.1-win-portable.exe`（100,087,056 B，2026-12-25）。
- 0.23.0：**游戏设定知识库 P0**（`src/knowledge/`）：从游戏源文件构建 `data/kb/kb.sqlite`
  （4529 条：public 76 / private 4453，links 4318，aliases 3598）；逐 key 白名单（`rule.worldview` + `general_requirements`）
  与 6 张世界书表；`node:sqlite` FTS5 trigram 召回（别名 + BM25 + importance → topK 8 / 1200 字 / minScore 0.35，
  owner 硬隔离，注入在 memory 之前、独立 `knowledgeText`）；`/api/knowledge/status|rebuild|search`；
  `npm run test:knowledge` 14 项 PASS。详见 [docs/knowledge-base.md](docs/knowledge-base.md)。
  已出包：`releases/WorldApartNpcAgent-0.23.0-win-portable.exe`（100,094,036 B，FileVersion/ProductVersion 0.23.0，2026-12-26）。
- 0.23.1：管理页「记忆与提示词」tab 补「游戏设定知识库」卡片（3 开关 + 预算 3 项 + 状态/重建/测试检索）；`public/app.js` 加 `loadKnowledgeStatus` + handlers、`origin-recall` 标签；浏览器实测通过。已出包：`releases/WorldApartNpcAgent-0.23.1-win-portable.exe`（100,095,426 B，2026-12-26）。
- 0.23.2：知识库卡片排版/文案重做（.switch 总开关、高级设置折叠、状态条、结果卡片）；`recall` items 带 title+preview（搜索结果显示「焚天宗 · 相关度 0.7 · 200 字」）；浏览器实测通过。已出包：`releases/WorldApartNpcAgent-0.23.2-win-portable.exe`（100,095,577 B，2026-12-26）。
- 0.23.3：修知识库卡片横向没撑满（`.kb-card` 去掉 `max-width:980px` → `width:100%`）；浏览器实测宽 = 其它 card、无横向溢出。已出包：`releases/WorldApartNpcAgent-0.23.3-win-portable.exe`（100,093,753 B，2026-12-26）。
- 0.23.4：修「赤瑶搜不到」：正名是 **赤遥**（遥，游戏 quest 原文错字）；搜索框加「NPC 名（可选）」+ server 无 slug 无公共命中时把 q 当 NPC 名再试。已出包：`releases/WorldApartNpcAgent-0.23.4-win-portable.exe`（100,094,655 B，2026-12-26）。
- 0.23.5：修「请求重写顺序」：知识召回提前到 `requestRewrite` 前并传 `knowledgeText` 作对照（trigger 条件加 knowledgeText；SYSTEM_PROMPT/cache key/CACHE_VERSION 4）。已出包：`releases/WorldApartNpcAgent-0.23.5-win-portable.exe`（100,096,454 B，2026-12-26）。
- 0.23.6：知识库召回调优：排除 intimacy/relationlabel 噪声、contextText 去重、FTS 须 title 命中、alias 缓存+跳查询、默认 5/800/0.5；55 条回放命中 55→3、注入 11801→204 字、avg 9.36→5.7ms。已出包：`releases/WorldApartNpcAgent-0.23.6-win-portable.exe`（100,096,492 B，2026-12-26）。
- 0.23.7：召回调优后复核补丁：`normalizeKnowledge` 一次性 `defaultsVersion:2` 迁移（update 不再改回用户值）、rewrite 后重算 context 再召回、B context 全量、context 去重前移+全文比较、app 默认值 5/800/.5、补断言。已出包：`releases/WorldApartNpcAgent-0.23.7-win-portable.exe`（100,096,060 B，2026-12-26）。
- 0.24.0：**实验性功能正式化 + 知识库归位**：原 3 个实验性功能（多 NPC 共演 / 请求重写 / 语音朗读）转正式并集中到新「对话增强」一级 tab（页内 3 节子导航）；游戏设定知识库移入「实验功能」页（加「实验性」tag、默认不启用）；默认值按 release/data 对齐 5 项（reasoningEffort low / includeUsage true / requestRewrite.cache.mode exact / coStarWritesMemory true / tts.voices.female deepseek:stella）；7 个一级 tab。`test:thinking-effort` 16（改默认断言）/ `test:knowledge` 14 / `test:game-editor` 全过，浏览器实测通过。已出包：`releases/WorldApartNpcAgent-0.24.0-win-portable.exe`（100,097,285 B，FileVersion/ProductVersion 0.24.0，2027-01-01，SHA-256 72489071…DB933A）。 便携版 --test 冒烟通过。
- 0.25.0：**mili-tts 内置引擎替换 Kokoro**：`src/tts/mili.js` + `src/tts/mili-worker.mjs`（worker_threads + 官方 web wasm，`mili:linxi` 林溪 / `mili:suqing` 苏晴，24 kHz，16.6 MB）；`tts.voices.female` 默认 `mili:linxi`，Kokoro 下线（旧 `kokoro:*` 提示重选，不静默换音色）；删 `tts-engines/kokoro` 与 `/api/tts/install`。`npm run test:mili-tts` 20 项 ALL PASS。已出包：`releases/WorldApartNpcAgent-0.25.0-win-portable.exe`（100,095,728 B，2027-01-01）。
- 0.26.0：**游戏编辑器「视频管理」子 tab**：`src/gameEditor/videoCatalog.js` + `/api/game-editor/videos`、`/api/game-editor/video/:id`（Range 206）、`/api/game-editor/video-thumb/:id`；第 4 个 ge 子 tab 按 NPC 卡列 **466 位 / 749 个视频**（留影石 143 + 结缘 26 + NPC 场景 580；`npc_0` 剔除，3 条柳秀娘缺视频）；预览留影优先官方 Photography 缩图 480×240 PNG，其余前端 canvas 首帧；`<video controls>` 可播可拖。`npm run test:video-manager` 4 项 PASS + browser 实测 0 error。已出包：`releases/WorldApartNpcAgent-0.26.0-win-portable.exe`（100,100,545 B，FileVersion/ProductVersion 0.26.0，2027-01-02，SHA-256 8B4741C6…3A3D21）。
- 0.26.1：**修视频没声音 + 视频管理页头文案**：mp4 无音轨 → 接 Wwise `cine_<dir>_<段号>.wem`，`videoAudio.js`+vendor ww2ogg(-ts) 转 Ogg，`/api/game-editor/video-audio/:id`（168 视频/211 音轨，front `<audio>` 与 currentTime 同步）；`geRenderStatusCopy` 视频 tab 用只读视频库文案。`test:video-manager` 5 项 PASS。已出包：`releases/WorldApartNpcAgent-0.26.1-win-portable.exe`（100,171,729 B，FileVersion/ProductVersion 0.26.1，2027-01-02，SHA-256 E3964E80…3CCC29）。
- 0.26.2：**修视频管理原生音量控件置灰**：弹层底部自绘 `#geVideoMute`/`#geVideoVolume` 滑杆（`geVideoVolumeUpdate/Input/MuteClick`，`geVideoLastVolume`），`volumechange` 同步 `<audio>` 音量；CSS 藏原生置灰控件。`test:video-manager` 5 项 PASS。已出包：`releases/WorldApartNpcAgent-0.26.2-win-portable.exe`（100,173,780 B，FileVersion/ProductVersion 0.26.2，2027-01-02，SHA-256 DF42DB02…B2DDC）。
- 0.27.0：**整套播放控件统一自绘**：去 `<video controls>`，弹层自绘 `.ge-video-controls`（播放/时间/进度条/音量/倍速/全屏，`geVideoUpdateUI/PlayClick/ProgressInput/RateChange/FullscreenClick`，键盘 Space/←→/m/f）；`test:video-manager` 5 项 PASS。已出包：`releases/WorldApartNpcAgent-0.27.0-win-portable.exe`（100,173,624 B，FileVersion/ProductVersion 0.27.0，2027-01-02，SHA-256 57143DC0…A31D1）。
- 0.28.0：**视频库分页 + 返回保留滚动**：视频管理 NPC 列表 `videoPageSize=24` 分页（`#geVideoPrev`/`#geVideoPage`/`#geVideoNext`，`geVideoGoPage`），搜索回第 1 页；`videoScrollTop` 记住列表滚动，`geBackToVideoList` 还原。`test:video-manager` 5 项 PASS。已出包：`releases/WorldApartNpcAgent-0.28.0-win-portable.exe`（100,174,878 B，FileVersion/ProductVersion 0.28.0，2027-01-02，SHA-256 39F5BA7C…EBC6）。
- 0.28.1：**修全屏铺满 + 视频库分页数量自适应**：`:fullscreen` 下 `.ge-video-modal-box` 100vw×100vh 铺满、video 取消 88vw/80vh 改 `flex:1 1 0`+`object-fit:contain`；`geVideoAutoPageSize()` 按列数×3 动态页大小（856 宽 12/页、1920 宽 27/页）。`test:video-manager` 5 项 PASS。已出包：`releases/WorldApartNpcAgent-0.28.1-win-portable.exe`（100,175,314 B，FileVersion/ProductVersion 0.28.1，2027-01-02，SHA-256 0EEF93A2…75F9）。
- 0.28.2：**全屏改沉浸式**：`:fullscreen` video 绝对铺满 100vw×100vh（`object-fit:contain`），控件/标题条/关闭改底部浮层；`geVideoFsWake/Stop`+`.ge-video-fs-idle` 2.2s 无操作自动隐藏（mousemove 唤醒）。`test:video-manager` 5 项 PASS。已出包：`releases/WorldApartNpcAgent-0.28.2-win-portable.exe`（100,174,561 B，FileVersion/ProductVersion 0.28.2，2027-01-02，SHA-256 D741448C…54B5）。

> 逐条验证证据、修过的缺陷与排障手册见 [docs/verification-log.md](docs/verification-log.md)。

---

## 7. 红线（简版）

1. **版本号不跳过**：有效改动必须按 [docs/contributing.md](docs/contributing.md) §1 递增 `package.json`
   的 `version`（单一来源，禁止别处手写）；纯文档同步并入原批次、不递增；重出 exe 后仓库版本须与产物一致。
2. 不提交密钥与运行数据：`data/`、`data_test/`、`node_modules/`、`dist/`、`releases/`、`.eb-cache/`
   一律不进仓库（`data*/config.json` 含上游真实 API Key）。
3. 不引入运行时第三方依赖（`src/`、`public/` 只允许 `node:*` 与浏览器原生 API）。
4. 不破坏真流式：转发不缓冲；落盘与摘要只能发生在响应结束之后。
5. 不破坏「关窗即退出 / 单实例 / 关服必须 `closeAllConnections()`」语义。
6. 不让测试档与正式档数据互相污染。
7. 日志与接口中的密钥一律掩码；管理接口仅监听本机。
8. **不得擅自结束进程**（见下）。

### 7.1 操作纪律：禁止擅自强制关闭进程

**这条约束 AI 代理自身，不针对程序行为。**权威说明见
[docs/contributing.md](docs/contributing.md) §3；本节是展开说明。

- **禁止**用 `Stop-Process -Force`、`taskkill /F`、`kill` 等任何方式在后台强制结束
  本程序的 exe 或其它任何进程；**也不得**通过脚本、计划任务、包装命令等间接手段绕过。
- **只读查询不受限**：`Get-Process`、`netstat`、`wmic process` 等仅用于判断状态的查询可以照常使用。
- **确需关闭某个进程才能继续时，必须先停下来征求同意**：说明是哪个进程、为什么挡住下一步、
  需要用户做什么（自己关窗口，或明确授权代关），**等到用户明确确认后才动手**，
  且只关用户点名的那一个。
- 冒烟测试、重新打包、端口占用排查等场景最容易触发这条：宁可先问，
  也不要为了"顺手清干净"去杀进程——用户可能正开着程序在用。

> 红线完整说明、代码约束 12 条与版本号对应表见 [docs/contributing.md](docs/contributing.md)。
