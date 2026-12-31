# 管理页排版与文案优化 · 方案评估

> 注：本文为 0.22.0 当时的方案评估快照。0.24.0 起一级 tab 为 7 个（新增「对话增强」），「实验功能」只放知识库。
> 状态：**已实现（0.22.0，2026-12-25）** · 方案评估即实施依据
> 范围：`public/index.html`、`public/style.css`、`public/app.js` 三个前端文件里的**全部 6 个一级 tab**
> （概览 / 记忆与提示词 / 实验功能 / 执行日志 / NPC 记忆 / 游戏编辑器）。
> 硬约束：运行时零第三方依赖、无构建（contributing §2.1）、不改后端接口 / 配置 / 数据 / 行为。
> 复核：§7 记录 4 轮（含独立复核，≥2 轮）。

---

## 0. 一页结论

**不改逻辑，做一轮「设计底座 + 逐页清理」的整修**：

1. **先补落差最大的一层：层级**。现在 `.card h2` 是 14px/700，和正文 14px 一样大，只靠粗体区分；
   全站 14 种字号、40 个不同色值、9 种圆角。→ 收成 6 级字号 + 一套语义色变量（§3.1）。
2. **统一同类控件**：按钮主次、表单行、勾选项、折叠区、空状态、聚焦态，6 个 tab 用一套（§3.2）。
3. **把「写给开发者/设计稿的话」改成「写给玩家的话」**：`thinking:disabled`、`stream_options.include_usage`、
   `存档 system 原文`、`状态码：started`、`0 轮 · 1970/1/1 08:00:00` 这类留在主标签/主文案里（§4
   有逐条对照表）。
4. **不推倒重来**：保留暗色、保留所有 `#id` / `data-*` / hash 导航 / localStorage 的记忆行为；
   无新依赖、无新路由、无新接口。

主要成本在 **逐页的 CSS/文案手改 + 人工截图复核**，不需要业务代码改动，风险低（§5）。

---

## 1. 现状取证（2026-12-25，0.21.3 测试档，1064×850 CSS px 浏览器实测）

已跑 `npm run start:test`（端口 8996）并用浏览器逐 tab 截图、读 computed style、看 console：

| 量 | 实测 |
| --- | --- |
| `public/style.css` | 27,386 B / 467 行 / 289 条规则（`{` 291 − 2 个 `@media`） |
| 颜色 | 硬编码 hex 出现 50 次 / **40 个不同色值**（含 `:root` 的 13 个；除 `:root` 外 37 次 / 27 个）；`:root` 共 13 个变量 |
| 字号 | **14 种**：10 / 10.5 / 11 / 11.5 / 12 / 12.5 / 13 / 14 / 15 / 16 / 18 / 22 / 24 / 42 px；≤11.5px 25 处 |
| 圆角 | 9 种（4/5/6/7/8/10/50%/999px/复合） |
| 层级 | `.card h2` = 14px/700，**与 body 14px 同大**；`.ge-title` 24px 全站仅游戏编辑器有 |
| 无障碍 | `aria-*` 仅 3 处（日志详情 aria-expanded）、`tabindex` 1 处、`:focus-visible` **0** 条、无 fieldset/legend |
| console | 只有 `GET /favicon.ico` 404（而且每次切 tab 都重报） |
| 规模 | index.html 静态 id 134 个（app.js 的 `$('#…')` 去重 162 个，其中 45 个只在动态模板串里）→ 一个都不能改名 |

**对比度实测（不是问题，不要返工）**：`--muted #8b93a7` / `--panel #171a21` = **5.66:1**，
正文 14.21:1、accent 7.21:1、黄 8.95:1、绿 7.86:1、红 5.86:1 —— 全部过 AA 4.5。
**结论：配色保留，只把它「按语义」入变量。**

---

## 2. 问题清单（按优先级）

### P0 · 一眼就出戏的（用户会直接把意思读错）

| # | 现象（可复现） | 根因 |
| --- | --- | --- |
| U1 | 卡片标题与正文一样大，页面像一堵字 | `style.css:63` `.card h2{font-size:14px}`；`getComputedStyle` 与 body 同 14px |
| U2 | 「禁用思考链（**thinking:disabled**，最低延迟）」「请求上游返回 token 用量（**stream_options.include_usage**）」 | 把协议字段原样塞进主标签（`index.html:59-60`） |
| U3 | 「**存档 system 原文**」 | `system` 没解释；这是内部叫法（`index.html:79`） |
| U4 | 日志第一条：「**服务异常** server · **已启动** / 状态码：**started**」 | `app.js:1541` `KIND_LABELS.server='服务异常'` 把所有 `kind:'server'`（含正常启动）都叫异常；兜底分支 `app.js:2143-2151` 又把 `status` 原码印成「状态码」 |
| U5 | NPC 名录：**0 轮 · 1970/1/1 08:00:00** | `app.js:2281` 无条件 `new Date(n.lastSeen).toLocaleString()`，`lastSeen` 缺省 0 → 1970 |
| U6 | 游戏编辑器里同一屏出现**两个「游戏设置」**；且就在该页上写「还没有选择游戏目录。请到**「游戏设置」**选择…」 | `app.js:1045` 把 `#geTitle` 也换成「游戏设置」+ 左侧导航同名；`app.js:1066` 文案不判断当前 tab |
| U7 | 「当前：记忆上限 5000 字，注入预算 5600 字（**须 ≥ 上限，否则写得进、注入不到**）。」 | 把实现推理（`app.js:73`）直接给玩家看 |
| U8 | 一句 hint 拉满 1000+px，一行 120 多字 | `.hint` 无 max-width（`style.css:166`），宽屏下读不出行 |
| U9 | 勾选项散在三列里，与输入框同格、读不出是一组开关 | `#tab-memory` 的 `.grid.three` 同时塞 checkbox 与 number（`index.html:77-84`） |

### P1 · 一致性与可达性

| # | 现象 | 改法 |
| --- | --- | --- |
| U10 | 40 色 / 14 字号 / 9 圆角，改一处没人知道还有几处 | 走 §3.1 的 token；新增的只准用 token |
| U11 | 有 `input/textarea/select` 的 4 条 `:focus`（132/147/229/388 行），但 `button` / `.tab` 没有任何焦点样式；全站 0 条 `:focus-visible` | 统一 `:focus-visible{outline:2px solid var(--accent);outline-offset:2px}`；`.tab` 加 `aria-current`（由 `activateTab` 维护） |
| U12 | 保存按钮有的在 `.row.right` 有的在 `.card-foot`，位置不固定；有的卡片 2 个 primary | 每卡只留 1 个 `.btn.primary`，统一 `.card-foot` 右下 |
| U13 | 空状态只有一行灰字（「选择左侧 NPC 查看…」）；「游戏设置」页同一句 | 版式：居中 + 一句操作指引；改 §4 的文案 |
| U14 | 实验功能 3 张大卡中 `experimental` 标记 3 个，说明都藏在 `<details>` 默认折叠里；看不到前提 | 每卡顶部一句「一句话用途」；说明放进可见摘要；高级设置仍折叠 |
| U15 | 「上游 **Provider**」「`Base URL`」等中英混排无规律 | 表头改「上游模型服务」；`Base URL / API Key / Model ID` 三个**游戏里原名**保留（要对得上） |
| U16 | favicon.ico 404 每次切 tab 一条 console error | 加 `<link rel="icon" href="data:,">` 或内联 SVG |

### P2 · 可做可不做（本轮可不做）

- 折叠区 `<summary>` 的三角改成 chevron 动画；按钮 hover 过渡 120ms。
- 日志 chip 上加 count 徽标、详情底部「复制」按钮。
- NPC 详情绝长（多个 `<h4>`）做页内锚点/折叠。

---

## 3. 推荐方案：先底盘，后逐页

### 3.1 设计 token（`style.css` 开头追加，现有值逐步迁移）

| 类 | 建议值 | 替换现状 |
| --- | --- | --- |
| 字号 | `--fs-xs:12px` `--fs-sm:13px` `--fs-md:14px` `--fs-lg:16px` `--fs-xl:20px` `--fs-2xl:24px` | 14 种 → 6 级；**最小 12px**（删掉 10/10.5/11/11.5px） |
| 字重 | 400 / 600 / 700 只留三级 | 现在 500/600/700 混 |
| 间距 | `--sp-1:4` `--sp-2:8` `--sp-3:12` `--sp-4:16` `--sp-5:24` | 散落的 6/8/10/12/14/16/18 |
| 圆角 | `--r-sm:6px` `--r-md:10px` `--r-pill:999px` | 9 种 → 3 种 |
| 色 | 现有语义变量为主：`--bg/--panel/--panel2/--border/--text/--muted/--accent/--green/--red/--yellow`；**不要在 JS 里再写新 hex** | 40 个硬编码 hex → 全走 var（色值本身不动，已过对比度） |
| 层级 | `.card h2` → 16px/600；页头标题 20px；field label 13px；hint 12.5px | 修复 U1 |

### 3.2 组件规则（全站统一，改 CSS 不拆 DOM）

1. **卡片**：`.card` 18px 内边距，标题 `.card-head > h2`（可带 tags）；正文 `.stack` 间距 12；
   底部 `.card-foot` 右对齐。现有的 `.card-head/.switch/.fold/.card-foot` 已在实验功能页落地，
   **把这套搬到概览/记忆页**，而不是另起一套。
2. **表单行**：用 `.field`（label 在上、控件在下）；同一网格 `.grid.two/.three` 只放同构的数值输入；
   一组 checkbox 用 `.checks` 纵向排，不塞在数字格里（U9）。
3. **按钮**：primary 每卡至多一个（保存）；`.btn.sm` 只用于「复制」「▶ 播放」等小动作；
   所有 focus 走 `:focus-visible`（U11）。
4. **折叠区**：`<details>` 默认收起高级设置；但**说明/前提不折**（U14）。
5. **空状态**：居中 + 一句「做什么」+ 一个主按钮（如「去「游戏设置」选择目录」）。
6. **响应式**：沿用 780/980 断点；每页在 1440×900 与 1064×850 都要无横向滚动。

### 3.3 逐页改动（按落地顺序）

1. **全局壳**：`topbar` 标题 16→18（左）；`.tab` 加 hover/focus 与 `aria-current`；加 favicon(U16)；
   每 tab 最上面加**页头**（`h2` 20px + 一句 12.5px 灰字说明）——现在页面只有卡片标题、没有页级标题。
2. **概览**：两卡。左卡补「把这三项填进游戏」一句（现在末尾只有一句 hint）；「数据目录（测试档为 data_test/）」→「数据存放位置」；右卡
   「上游 Provider」→「上游模型服务」；`thinking:disabled` / `stream_options.include_usage` 两行按 §4 改
   （思考强度控件的换法见 `thinking-effort.md`）。
3. **记忆与提示词**：把散在 `.grid.three` 的 3 个 checkbox 拆进 `.checks`；数字输入补齐单位「（字）」；
   U7 那句照 §4 改写；「优先级」一段改成语义化的短列表。
4. **实验功能**：每卡加一行「这个功能做什么」；「缓存机制」的 90 字 hint 拆两句；
   说明/调试指令从折叠里提到卡片上半；给 3 张卡加 `锚点小导`（可选）。
5. **执行日志**：U4 的 `服务异常`→`程序`（`KIND_LABELS.server` 改显示名，日志原文不动）；
   通用兜底分支（`app.js:2143-2151`）中文状态优先、原始 `status` 只在 hover 的 `title` 里；
   微调 `.badge-code` 弱化（现 10px 太抢眼）。
6. **NPC 记忆**：U5 的 `lastSeen<=0` 显示「还未对话」；空状态改版（U13）；详情小标题层级改 `--fs-md`。
7. **游戏编辑器**：U6 两处（重复标题 / 自指文案）；`ge-title` 24→20 与全站页头一致；
   「游戏设置」页的主标题改「游戏目录」避免与左导航同名。

---

## 4. 文案对照表（直接可替换；「先说人话」）

**原则**：① 主标签只说读者要懂的事；② 协议/实现名放括号、tooltip 或直接删；③ 写结果不写机制；
④ 一句话 ≤60 字，超了拆；⑤ `Base URL` / `API Key` / `Model ID` 是游戏里就写的三样，**必须原样保留**。

| 现在（出处） | 改成 |
| --- | --- |
| 禁用思考链（thinking:disabled，最低延迟） `index.html:59` | （见 `thinking-effort.md`：换成「思考强度」下拉） |
| 请求上游返回 token 用量（stream_options.include_usage） `index.html:60` | 让上游返回 token 用量（括号里字段挪到 title） |
| 存档 system 原文 `index.html:79` | 保存游戏设定原文 |
| 数据目录（测试档为 data_test/） `index.html:43` | 数据存放位置（测试档：data_test） |
| 当前：记忆上限 5000 字，注入预算 5600 字（须 ≥ 上限，否则写得进、注入不到）。 `app.js:73` | 记忆最多 5000 字，注入上限 5600 字 |
| 优先级：本轮 JSON 输出格式（不可更改）> 全局/个人提示词 > 长期记忆 > 游戏设定（…） `index.html:95` | 冲突时按此顺序：输出格式 > 提示词 > 记忆 > 游戏设定 |
| 上游 Provider `index.html:51` | 上游模型服务 |
| 服务异常 · 已启动 / 状态码：started `app.js:1541,2149` | 程序 · 已启动（原始 status 只在 hover 里） |
| 0 轮 · 1970/1/1 08:00:00 `app.js:2281` | 还未对话（lastSeen 无效时不打日期） |
| 还没有选择游戏目录。请到「游戏设置」选择 WorldApart.exe 所在的文件夹。`app.js:1066` | 选择 WorldApart.exe 所在的文件夹，开始编辑（已在设置页时不再自指） |
| 按单个 system 模块建指纹（模块原文 + 外置设定/记忆 + 模型参数 + 上游地址）… `app.js` | 同一段设定没变就直接复用上次结果，只重写改过的段 |
| `## 输出格式` 的 JSON 结构逐字保留 `index.html:211` | 保留「输出格式」的结构不变（原文术语只在括号注） |

> 逐条落地前先全量 grep 原句（可能由 template string 生成），**只改显示文案，不改任何 `data-*`、
> `id` 或作为程序判据的字符串**（如 `kind`、`status`）。

---

## 5. 分步实施与验收

**批次**（可独立提交、每批都过同一套验收）：

1. **B1 底盘**：`:root` token + focus-visible + 字号层级 + favicon。纯 CSS，风险最低。
2. **B2 概览 + 记忆**：U2/U3/U7/U9 + 页头。
3. **B3 日志 + NPC + 编辑器**：U4/U5/U6。
4. **B4 实验功能 + 剩余文案**：U14、缓存说明；全量扫一遍。

**版本**：按 contributing §1，这是有效改动，必须同步递增 `package.json` 的 `version`（UI/文案属 PATCH；与 thinking-effort 同批交付时取最高位 MINOR，单一来源仍是 package.json）。

**验收**（全部手测，无单测框架，见 dev-workflow §2；验证结论必须回写 `docs/verification-log.md`，并在 AGENTS.md §6 摘要补一行）：

- [ ] 6 tab × 1440×900 / 1064×850 截图，无横向滚动、无「标题=正文大」；
- [ ] `node --check public/app.js`；index 134 个静态 id + app.js 动态模板产生的 45 个 id 全在（脚本两类都扫，不能只查 index）；
- [ ] 浏览器 console 除 favicon 外 0 error（本项还应顺手把 favicon 修掉）；
- [ ] 文案 grep：`thinking:disabled`、`stream_options.include_usage`、`存档 system 原文`、`状态码：`
      在主标签/主文案里为 0（`.code`/`title` 里的原字段允许）；
- [ ] 逐 tab 点一遍：tab 开关、hash 记忆、localStorage 恢复、保存提示仍在；
- [ ] 对比度不低于现状（§1 的 6 组数字）；键盘 Tab 有可见焦点；
- [ ] `git diff` 只碰 `public/index.html`、`public/style.css`、`public/app.js`（+ 文档），**无后端改动**。

**风险与不做**：不用 CSS 框架/在线字体/图标库（零依赖）；不换暗色主题；不改 DOM 结构除非必要
（所有 id 不动）；不把 js 里的业务字符串（kind/status 等）一起改；改 CSS 只**追加覆盖**，不整段重写
（防 980/780 断点回归）；不扩大到改后端或配置。

---

## 6. 待用户拍板

1. 配色是否就保留现在的暗色（保色值、只收变量）？（推荐：是）
2. 是否同意加「页头（页级标题 + 一句说明）」？（推荐：加）
3. 是否同意删/改长期说明文案（如「优先级」那句）——喜欢看详情的人可能会找原文？可把原文进 tooltip。

---

## 7. 复核记录（4 轮，含独立复核）

### 第 1 轮：现状取证复核（重读文件 + 浏览器实测）

- 用正则重算 `style.css`：**字号 14 种**（初稿写 12 种，漏 10.5/12.5）→ 已改 §1；
  颜色 40 个不同值（50 次）、圆角 9 种、289 条规则、467 行，复算一致（口径见 §1）。
- 初稿把「暗色对比度不足」当 P0 项 → 逐对算：muted/panel 5.66、accent 7.21、text 14.21，
  **全部过 AA** → 删掉该缺陷，改成「配色不要返工，只入变量」。这是本轮最大的一处纠偏。
- `getComputedStyle` 证实 `.card h2` 与 body 同为 14px；`.ge-title` 24px 全站唯一 → 保留 U1、U6。
- `aria-*` 实测 **3 处**（`app.js:1983,1992,2178`，都日志详情）不是 0 → 已改表。
- U4 根因：`app.js:1541` 的 `server:'服务异常'` + `1497` 注释本身已承认会误导（只特判了
  `port_fallback` 1499 行），普通 `started` 走 2143 的 `else` 把 `status` 印成「状态码：started」→
  三处都要改，不是单改 label。
- U5：`app.js:2281` 的 `${new Date(n.lastSeen).toLocaleString(...)}` 无条件拼 → 0 时是 1970；
  `__test_npc__` 的 `lastSeen` 缺省。不能靠改数据，改显示（`lastSeen>0` 才打）。
- U6：`app.js:1045` 把 `#geTitle` 设成「游戏设置」且左导航同字；1066 的文案不判当前 tab →
  确认「同屏两个游戏设置」复现。

### 第 2 轮：约束与误伤复核（改哪里不会崩）

- 初稿提「给所有 `<label>` 加 `for=`」→ 现在是 label 包 input 的隐式关联（55 个 label 都包住了），
  再加 `for` 需 134 个 id 全对；改为**只在改版时新增控件**才用 `for`，不动现有。
- 确认改 `KIND_LABELS.server`（app.js:1541）**只改显示**：日志文件里的 `kind` 仍是 `server`，
  `matchFilter` 的 `data-kind` 比较走 `kindOf(rec)` 不受影响，filter chip 也不动 → 安全。
- 清点 id：index.html 静态 id 134 个且唯一；app.js 去重 `$('#…')` 162 个，其中 45 个只存在
  动态模板串里（如 `memEditPrompt`、`npcAliases`、`geNpcEditArea`）→ 不能把 134 当全量；
  「一个都不能改名」的硬禁保留，校验脚本要连模板串一起扫。
- `:focus-visible` 新增是追加 CSS：已在 `style.css` 底部（无 960 媒体查询），并确认现行
  `input:focus`（132 行）不会被覆盖冲突 → 可加；`aria-current` 只需 `activateTab()` 里一行。
- 初稿把「上游 Provider」等中英混排列成问题 → 但 `Base URL/API Key/Model ID` 是游戏端字段原文，
  改全中文会让玩家对不上 → 只在 §4 明确「这三项必须原样」，其余改中文。
- 补充：`style.css` 有两组同名规则重复（`.ge-npc-cover`、`.ge-detail-ava` 各 2 次）→ 列入整理
  但不改行为（后声明覆盖）。

### 第 3 轮：验收与一致性复核

- 验收缺「逐 tab 行为回归」→ 补：tab 开关/hash/localStorage/保存提示（§5 第 5 项），因为
  `activateTab` 用 `.tab` 的 data-tab，改样式不能碰 data 属性。
- 最后扫词：初稿漏了 `数据目录（测试档为 data_test/）`（index.html:43）与 `上游 Provider`；
  已补进 §4 表，并给「括号里留原字段的规矩」。
- 补最小字号：现有 10/10.5/11/11.5px 共 25 处；统一 `--fs-xs:12px` 后要确认没有靠 10px
  塞进窄格的地方（`ge-badge` 10px、`.badge-code` 10px）→ 标注在 §3.1「最小 12px」，
  并留 P2 过渡。
- 复核结果：§1 数字、§2 出处行号、§4 对照句均已重读核对；未决 3 项在 §6。

### 第 4 轮：独立复核（子代理读源码，2026-12-25）

- 重算：`style.css` 467 行 / **289** 条规则（原 261 出自正则漏算）→ 已改 §1 与第 1 轮；
  `:root` 13 个变量（原写 14）；硬编码色值 50 次 / 40 种含 `:root`（除 `:root` 37 次 / 27 种）；
  圆角 9 种（补 50%）；≤11.5px 25 处 → 全部改表。
- U11 纠偏：不是「只有 input:focus」——现有 4 条 `:focus`（132/147/229/388 行），缺的是
  button / .tab；`:focus-visible` 0 条 → 改 §2 U11。
- `aria-*` 第三处是 `app.js:2178`（2177 是 tabindex）；「上层 Provider」→「上游 Provider」。
- id 纠偏：index 静态 134 唯一，app.js `$('#…')` 162（45 个只在动态模板）→ 改 §1/§5/第 2 轮
  的「一一对得上」说法与验收脚本说明。
- 补两条文档约束：contributing §1 版本号递增；dev-workflow §2 验证结论回写 verification-log。
