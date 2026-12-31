# 实验性功能正式化 + 知识库归位 · 方案评估

> 状态：**已实现（0.24.0，2027-01-01）· rev.3（2027-01-01）** · 基线 `0.23.7`
> 触发：用户要求把原 3 个实验性功能改成正式功能；补充：**游戏设定知识库也是实验性功能**，
> 要挪到「实验功能」里并默认不启用；几个 tab 的页面可能需要重新排版。
> 修订：rev.1 误把知识库列为「不在范围」、并建议把 `knowledge.worldbook/private.enabled`
> 按 release/data 设为默认 true —— **rev.2 作废这两条**。
> **rev.3（本轮）：用户反馈「tab 有点多，可以稍微再聚合下」→ 撤销 rev.2 的 8 个一级 tab 方案，
> 改为 7 个一级 tab：「对话增强」一页收原 3 卡（页内 3 节子导航）。§3 已重写。**
> 关联：[configuration.md](configuration.md) · [ui-polish.md](ui-polish.md) · [knowledge-base.md](knowledge-base.md) · [contributing.md](contributing.md)

---

## 0. 一页结论

**这轮是两个方向的搬家：原 3 个实验性功能「转正」、知识库「降回实验」：**

| 定性 | 功能 | 配置块 | 现在在哪 | 评估后去哪 |
| --- | --- | --- | --- | --- |
| 原实验性 → **正式** | 多 NPC 共演 | `multiNpc.*` | `#tab-labs` 第 1 卡 | **对话增强**（新一级 tab） |
| 原实验性 → **正式** | 请求重写 | `requestRewrite.*` | `#tab-labs` 第 2 卡 | **对话增强**（新一级 tab） |
| 原实验性 → **正式** | 语音朗读 | `tts.*` | `#tab-labs` 第 3 卡 | **语音朗读**（新一级 tab） |
| **补列实验性** | 游戏设定知识库 | `knowledge.*` | `#tab-memory` 的 `kb-card`（113-164 行） | **实验功能**（原 `#tab-labs` 页，只留它） |

**建议做五件事，不改任何功能逻辑：**

1. **原 3 个去实验化**：删 3 个「实验性」tag、改 tab 名与页头、确认弹窗、日志详情标题、
   7 处报错文案里对「实验功能」的引用（全量触点见 §1.2）；把 3 张卡按 §3 搬到新页。
2. **知识库改回实验性**：把 `kb-card` 从「记忆与提示词」页整张搬到原「实验功能」页；
   给它的 tags 加「实验性」；页头/文案同步；`knowledge.enabled` 默认已是 `false`（保持）。
3. **默认值对齐 release/data**：只对齐**非知识库**的 5 个差异（§2）；`knowledge.worldbook.enabled` /
   `knowledge.private.enabled` 在 release/data 是 `true`，但**不能抄成默认**（knowledge 是实验性、
   要求默认不启用，且它们现默认就是 false → 保持 false）。
4. **页面重排（再聚合）**：按 §3 的「7 个一级 tab」重排——只新增一个「**对话增强**」一级 tab，
   把原 3 张卡全收进这一页（页内 3 节子导航）；旧 `#labs` 仍是实验功能页（内容换成知识库）；
   `activateTab` 的 2 个按 tab 懒加载 hook 要跟着搬家。
5. **文档同步 + 版本**：活跃文档的「实验性」说法逐条改/知识库加实验标记；
   `docs/verification-log.md` 历史记录不改；`package.json` 0.23.7 → **0.24.0**（MINOR）。

主要成本在文案 + 前端搬版 + 人工截图复核；无后端行为改动，风险低。

---

## 1. 现状取证（0.23.7）

### 1.1 功能清单与当前位置

| 功能 | 配置块 | UI 位置 | 代码 |
| --- | --- | --- | --- |
| 多 NPC 共演 | `multiNpc.*` | `#tab-labs` 第 1 卡（175-239 行） | `src/cast/` |
| 请求重写 | `requestRewrite.*` | `#tab-labs` 第 2 卡（241-288 行） | `src/requestRewrite.js`、`src/rewriteCache.js` |
| 语音朗读 | `tts.*` | `#tab-labs` 第 3 卡（290-400 行） | `src/tts/` |
| 游戏设定知识库 | `knowledge.*` | **`#tab-memory` 的 `kb-card`（113-164 行，52 行）** | `src/knowledge/` |

- `public/index.html` 528 行：`#tab-labs`（167-401）= **235 行 / 44%**，是全站最大页；
  `#tab-memory`（84-165）= 82 行，其中 `kb-card` 占 52 行（去掉后记忆页只剩 2 张卡、约 30 行）。
- 现状的「实验性」标签只贴在原 3 张卡上（`index.html:173,244,293`），**知识库卡上没有任何实验标记**
  （它的 tags 是「本地」「不额外调模型」，`index.html:116`）——这就是「之前忘了」的那个缺口。
- 知识库的默认值现状：`defaults()` 的 `knowledge.enabled=false`、`worldbook.enabled=false`、
  `private.enabled=false`（**全关，已是默认不启用**）；release/data 是 `enabled=false` 但
  `worldbook.enabled=true`、`private.enabled=true`。→「默认不启用」只需保持 `knowledge.enabled=false`
  （不改）；**两个子开关不能跟着 data 变 true**（否则「默认全关」的读法就破）。
- 别把 `src/gameEditor/index.js:18-20` 的「隐藏人设（实验）/隐藏触发（实验）/特殊指令（实验）」
  当实验功能——那是**游戏原字段名**，无关，不能动。

### 1.2 「实验」字样的全量触点（转正必须清理的 28 行）

**用户可见（必须改）：**

| 位置 | 现在 | 改成 |
| --- | --- | --- |
| `public/index.html:25` | tab 文字「实验功能」 | 不变（继续留给知识库） |
| `public/index.html:169` | 页头 `<h2>实验功能</h2>` +「多 NPC 共演、请求重写、语音朗读——会增加额外 token 或时间，按需开启。」 | 改成知识库实验页的说明 |
| `public/index.html:173,244,293` | 3 张卡各一个 `<span class="tag warn">实验性</span>` | 删 tag（「额外 token」可留） |
| `public/app.js:361` | 确认弹窗「多 NPC 共演是实验性功能，开启后：…」 | 「多 NPC 共演开启后：…」 |
| `public/app.js:2027` | 日志详情 `<h5>请求重写（实验性）· …</h5>` | 去掉「（实验性）」 |
| `public/app.js:1710` | `engine_not_installed: '…请先在「实验功能」里下载'` | 改「语音朗读」页 |
| `src/server.js:922,930` | 「请先在「实验功能」里下载」/「「实验功能 → 音色 → 云端引擎」」 | 改「语音朗读」页路径 |
| `src/tts/index.js:120,135` | 「请到「实验功能 → 音色」重新选择」等 | 改「语音朗读」页 |
| `src/tts/cloud.js:209,218` | 「请到「实验功能 → 音色」…」 | 改「语音朗读」页 |

**新增实验性标记（知识库）：** `public/index.html:116` 的 tags 加 `<span class="tag warn">实验性</span>`；
`docs/configuration.md` 的 knowledge 行加「**实验性**」；`docs/knowledge-base.md` 顶部状态行加「**实验性功能**」。

**注释（随改）：** `src/config.js:130,147` · `src/requestRewrite.js:2` · `src/server.js:826,856,2066` ·
`public/app.js:189,719,2390,2417`。

**文档（活跃文档要改）：** `AGENTS.md`（§1 原理图 49/59、§2 93/108/147、§3 201/202/211、§6 331）·
`README.md:8,21,109` · `docs/configuration.md:21,24,31` · `docs/memory-rules.md:25,128` ·
`docs/multi-npc.md:6,18,588,726` · `docs/tts.md:17,136,274,424,448,552,1054,1075,1076` ·
`docs/ui-polish.md:5,73,101,120,163` · `docs/knowledge-base.md:278,319` · `docs/contributing.md:67`。
`docs/verification-log.md` 的条目是历史记录，**不要改写**。

> 数量：`src/` + `public/` 共 31 行命中「实验」，其中 3 行是 gameEditor 的原字段名（不动），
> 其余 28 行属于原 3 个功能的转正清理。知识库要**新增** 1 个「实验性」tag（不是清）。
> 改文案时**不能改任何 `id` / `data-*` / 程序判据字符串**（`kind`、`status` 等）。

### 1.3 搬家会踩到的 hook（别漏）

- `public/app.js:1560`：`if (key === 'memory') loadKnowledgeStatus()` → **改挂 `labs`**（知识库搬过去）。
- `public/app.js:1561`：`if (key === 'labs') loadTtsEngines()` → **改挂新的「对话增强」tab**（语音朗读
  并回该页的第三节了，不是新一级 tab）。
- `public/app.js:198`：`loadConfig()` 里也会 `loadKnowledgeStatus()`（无妨，保留）。
- `data-tab` 值是 `localStorage`（`wfc.tab`）+ `location.hash`（`#labs`）的键：**`labs` 继续是原
  `#tab-labs` 的 id**（它现在展示知识库），不需要别名；新增的唯一 tab 用新 key（建议 `enhance`）。
- 搬迁只搬 `.card` 节点：所有 `id` / `data-*` / app.js 的 `$('#…')` 一个都不能改名。
- 文案里所有「实验功能 → 音色」的老路径要跟着变（§1.2 表）。

---

## 2. 默认值对齐（`src/config.js:defaults()` vs `releases/data/config.json`）

逐键比对（`deepMerge` 后平铺，2027-01-01）：**只有以下键不同**（rev.2 已把 knowledge 两项归到
「不能抄」）:

| 配置键 | 现默认 | release/data 现用 | 处理建议 |
| --- | --- | --- | --- |
| `requestRewrite.cache.mode` | `'none'` | `'exact'` | **改为默认 `'exact'`**（请求重写） |
| `multiNpc.coStarWritesMemory` | `false` | `true` | **改为默认 `true`**（多 NPC 共演） |
| `tts.voices.female` | `'windows:Microsoft Huihui'` | `'deepseek:stella'` | **改为默认 `'deepseek:stella'`**（语音朗读） |
| `upstream.reasoningEffort` | `'auto'` | `'low'` | 可对齐（全局设置） |
| `upstream.includeUsage` | `false` | `true` | 可对齐（全局设置） |
| `knowledge.worldbook.enabled` | `false` | `true` | **不抄**——知识库是实验性，保持默认 false |
| `knowledge.private.enabled` | `false` | `true` | **不抄**——同上 |
| `server.apiKey` | 随机生成 | 具体值 | 不照抄（运行期自动生成） |
| `upstream.apiKey` | `''` | 真实 Key | 不照抄（密钥） |
| `prompts.global` | `''` | 用户长文提示词 | 不照抄（个人内容） |
| `gameEditor.gameRoot` | `''` | 本机 Steam 路径 | 不照抄（机器路径） |
| `knowledge.defaultsVersion` | （normalize 写 2） | 2 | 内部迁移标记，不是设置 |
| `migrateFromLocalAIProxy` | — | `true` | 遗留键，代码无引用，忽略 |

**必须保持不动的三个总开关（你的要求①）：** `requestRewrite.enabled`、`multiNpc.enabled`、
`tts.enabled` 在 release/data 里是 `true`，但**默认值仍是 `false`**。`knowledge.enabled` 两边
都是 `false`（已经是默认不启用，不动）。

**「其他具体设置」的范围（要你拍板）：**

- **窄口径（只算原 3 个正式功能的块内）** → 改上表前 3 行。
- **宽口径（除不可抄的 4 项 + 知识库两项外，其余差异都当默认）** → 改前 5 行。
- 建议按**宽口径的 5 项**（不含 knowledge 子开关）：这些都是普通可迁移偏好，`deepMerge` 只在缺键
  时才吃默认，老安装里 ConfigStore 已把旧默认写盘，不受影响。

**要留意的连带影响：** `upstream.reasoningEffort:'low'` 与 AGENTS.md「默认不干涉思考（auto =
不发送）」的现行表述冲突，文档相关句要一起改（`AGENTS.md` §1、`docs/configuration.md:10`）；
`upstream.includeUsage:true` 原文标注「个别游戏端可能不兼容额外用量数据包」；
`tts.voices.female:'deepseek:stella'` 是云端音色（默认 TTS 关无影响，开 TTS 时 `mode:auto` 复用
DeepSeek 上游的 Key，否则要独立配）。

---

## 3. 页面重新排版（rev.3：再聚合，6 → 7）

### 3.1 结论：只新增 1 个一级 tab「对话增强」，原 3 卡收回同一页

现在的 6 个一级 tab：概览 / 记忆与提示词 / 实验功能 / 执行日志 / NPC 记忆 / 游戏编辑器。
rev.2 的「拆成 对话增强 + 语音朗读 两个新 tab → 8 个」用户反馈太散。**rev.3 改为只新增 1 个一级
tab「对话增强」**，把原 3 张卡全收进这一页（页内 3 节子导航），一级 tab 6 → **7**：

| # | 一级 tab | 页面内容 | 变化 |
| --- | --- | --- | --- |
| 1 | 概览 | 连接信息 + 上游模型服务 | 不动 |
| 2 | 记忆与提示词 | 记忆设置、外置设定提示词（剩 2 卡，约 30 行） | **移走知识库卡**（52 行） |
| 3 | **对话增强**（新，`data-tab=enhance`） | 原 3 张卡全收：请求重写 / 多 NPC 共演 / 语音朗读（页内 3 节子导航） | 仅此一个新 tab |
| 4 | 实验功能 | **游戏设定知识库** `kb-card` 整张搬来（只此一张） | 原 3 卡搬走；页头说明重写 |
| 5 | 执行日志 | 不变（只是详情里「请求重写（实验性）」的文案去实验） | 文案 |
| 6 | NPC 记忆 | 不变 | — |
| 7 | 游戏编辑器 | 不变 | — |

**「对话增强」页内怎么排**：仿游戏编辑器 `.ge-shell` 的左侧子导航（3 个按钮：请求重写 ｜
多 NPC 共演 ｜ 语音朗读，一次只显示一卡）；也可用页顶 3 个锚点 + 三卡上下排。**每节就是原卡
原样搬（id 全不动）**。这样原 235 行的巨页不重新堆起来，也避免新增 2 个一级 tab。
「语音朗读」不再单列一级 tab，归入「对话增强」的第三节（原卡含引擎、云端、朗读参数 3 fold 全保留）。

**为什么这样分**：转正的三项都是「让本轮对话更丰富」的增强项——请求重写（改写冲突设定）、
多 NPC 共演（配角接话）、语音朗读（把回复读出来），归一个页内子导航即可；「实验功能」留给
真正还没转正的知识库（单一卡片 + 「实验性」tag + 页头「还在验证中的功能，可能随时调整」）。
7 个 tab 在 1064px 下绰绰有余（`.tabs` 现有 `overflow-x:auto` 兜底）。

**要跟着改的**：§1.3 的 `activateTab` 两个 hook（`memory→labs`；`labs→enhance`，因为语音朗读
并回「对话增强」页了）；`#labs` 的 hash/localStorage 值保持原意（原页现在展示知识库）；新增
`enhance` 一个 key；搬 `.card` 节点不动 id；`#tab-memory` 页头/说明去掉知识库相关字样。
验收用 1440×900 与 1064×850 截图无横向滚动 + 全量 id 扫描（见 §4）。

### 3.2 备选（如果想压到 6 个、一个都不多）

- **方案 B「对话设置」大页（6 个 tab 不变）**：不新增一级 tab，把原「记忆与提示词」改名
  「对话设置」，页内左侧子导航 3 节：记忆与提示词 / 对话增强 / 语音朗读。顶部仍是：
  概览 / **对话设置** / 实验功能 / 执行日志 / NPC 记忆 / 游戏编辑器。
  更聚合，但要把现有「记忆与提示词」页改成子导航容器，改动和 hash 路由都更大。
- **方案 C（不推荐）**：rev.2 的 8 tab 拆分（对话增强 + 语音朗读 各自一级）——已经反馈太散；
  更次的「塞回已有页」也不做。
- 无论哪种：**搬整个 card 节点、所有 id/data-* 不改**；tab 切换、`localStorage`、
  `location.hash` 直达（含旧 `#labs`）要回归；`node --check public/app.js`；console 0 error。

### 3.3 逐个 tab 的「重排」清单（方案 A′ 7-tab 落地）

| tab | 改什么 |
| --- | --- |
| 概览 | 无 |
| 记忆与提示词 | 删 113-164 的 `kb-card` 整块（含 `kbSearch` 等 id 要搬到新处）；页头描述去掉知识库；剩两张卡可收紧间距（可不动） |
| 对话增强（新） | 新 `<section id="tab-enhance">`，把 #tab-labs 的 175-400 三张卡都搬来；页内加左子导航 3 节（请求重写 / 多 NPC 共演 / 语音朗读）；新 nav 按钮放 `记忆与提示词` 之后；pane-head 新写 |
| 实验功能 | 原 3 卡删；113-164 的 `kb-card` 搬来；`index.html:169` 页头改「游戏设定知识库——还在验证中的功能（实验性）」；`index.html:116` 加「实验性」tag |
| 执行日志 | 详情 h5 去掉「（实验性）」（app.js:2027） |
| NPC 记忆 | 不重排（多 NPC 共演 now 正式，相关提示文字顺手检查） |
| 游戏编辑器 | 无 |

---

## 4. 实施拆分与文件清单（确认后照此做）

| 批 | 改动 | 文件 | 备注 |
| --- | --- | --- | --- |
| P1 | defaults 改 5 个可对齐值 + 注释去实验 | `src/config.js` | 只改 `defaults()` 字面量；不加迁移（deepMerge 只补缺键） |
| P2 | 原 3 功能文案去实验化（§1.2 的 28 行） | `public/index.html`、`public/app.js`、`src/server.js`、`src/tts/index.js`、`src/tts/cloud.js`、`src/requestRewrite.js` | 不碰 id/判据 |
| P3 | 页面重排（7 tab）：拆 `#tab-labs`、建 `#tab-enhance`（原 3 卡全收 + 页内 3 节子导航）、kb-card 搬到 #tab-labs | `public/index.html`、`public/app.js`（activateTab hook）、`public/style.css` | 见 §3.3；id 全保留 |
| P4 | 文档同步 | 上述活跃文档 + knowledge-base 加实验标注 | `verification-log.md` 只追加 |
| P5 | 版本 + 出包 + 验证记录 | `package.json` 0.23.7→0.24.0、`docs/verification-log.md`、`AGENTS.md` §6 | `npm run build:backend` → `npm run dist:win`；既有回归脚本全跑 |

- 版本：**0.24.0（MINOR）**——定位与界面改版（向后兼容），不是 bug 修复；同批文档按 contributing §1
  「同批取最高位」。
- 无数据库/数据目录/配置结构改动（除 defaults 字面量）；无 MAJOR。
- 既有回归：`npm run test:knowledge`（14）、`npm run test:thinking-effort`（16）、
  `npm run test:game-editor`（13 组）应全过（默认值只动 `defaults()`，跑前复核断言）。
- 验证证据回写 `docs/verification-log.md`，`AGENTS.md` §6 摘要补一行（惯例）。

---

## 5. 待你拍板

1. **「其他具体设置」按宽口径的 5 项**（含 `upstream.reasoningEffort='low'`、`upstream.includeUsage=true`）
   还是只改原 3 个功能块内的 3 项（`requestRewrite.cache.mode`、`multiNpc.coStarWritesMemory`、
   `tts.voices.female`）？→ 建议 5 项。
2. **页面按方案 A′（7 个一级 tab：只新增一个「对话增强」页，原 3 卡全收、页内 3 节子导航；
   「实验功能」只放知识库）**，还是方案 B（「对话设置」大页、一级 tab 仍 6 个）？→ 建议 A′。
3. 知识库的两个子开关 `worldbook.enabled` / `private.enabled`：按「默认不启用」**保持 false**
   （不抄 release/data 的 true）？→ 建议保持 false（rev.1 的「照 data 抄」已撤销）。
4. 新 tab 名称「对话增强」是否合适？确认 MINOR（0.24.0）并照常出 portable exe 吗？

---

## 6. 复核记录

- rev.3 改动（2027-01-01，本轮）：按用户「tab 有点多，可以稍微再聚合下」反馈，撤销 rev.2 的
  8 个一级 tab 方案（对话增强 + 语音朗读 各列一级），改为 **7 个一级 tab：只新增一个「对话增强」
  页，原 3 卡全收、页内 3 节子导航（请求重写 / 多 NPC 共演 / 语音朗读）**；§1.3 的 hook 从
  `labs→tts` 改回 `labs→enhance`，`enhance` 为唯一新 key；§3.3、§4 P3、§5 已同步。
- rev.2 改动（2027-01-01）：把「游戏设定知识库」从 rev.1 的「非实验、不在范围」改为 **实验性功能**，
  移入 `#tab-labs` 并默认不启用；撤销 rev.1 将 `knowledge.worldbook/private.enabled` 按 data
  设为 true 的建议（改为不抄）；重排 §3 为 6→8 个一级 tab 的按主题归位方案，并补 §1.3 的
  `activateTab` hook 与 §3.3 逐 tab 清单。
- rev.1 结论仍有效：原 3 个实验性功能 = `multiNpc` / `requestRewrite` / `tts`（§1.1 已保留）；
  28 行「实验」文案触点与默认值 diff 的数字已与 0.23.7 快照重新核对。
- **实施后复核（0.24.0，2027-01-01，2 轮）**：
  - 第 1 轮（自查）：对照 §1.2 触点表与 §4 清单逐项核 —— 旧「实验性」用户可见文案全清（只剩 gameEditor 3 条原字段名与知识库「实验性」tag）、5 个默认值改对且 3 个 enabled 仍 false、`knowledge.worldbook/private` 未误抄；`node --check` 全过，`test:thinking-effort` 16 / `test:knowledge` 14 / `test:game-editor` 13 组全过；browser skill：7 个一级 tab、`#enhance` 3 节子导航、hash/localStorage 全部正常，0 console error、无横向溢出；id 149→150（仅 `tab-enhance`）无丢失无重复。
  - 第 2 轮（独立复核，subagent）：未发现阻塞缺陷；提出 3 处低严重度遗留（`src/server.js` 2 条旧默认注释、`docs/thinking-effort.md` / `docs/ui-polish.md` / `docs/multi-npc.md` 旧口径），已全部修复（注释改正、旧方案文档加「0.22.0 当时快照」注记）并复验。
