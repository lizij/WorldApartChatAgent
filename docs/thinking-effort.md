# 思考强度设置（替代「禁用思考链」）· 方案评估

> 注：本文为 0.22.0 当时的方案评估快照。0.24.0 起 `upstream.reasoningEffort` 默认值改为 `low`（见 [formalize-features.md](formalize-features.md)）。
> 状态：**已实现（0.22.0，2026-12-25）** · 方案评估即实施依据
> 触发：`upstream.disableThinking` 经过实际体验没有用（2026-10-16 真机 A/B：禁用思考反而让 NPC
> 忽略 system 里的复杂规则），用户要求下线「禁用思考链」，重新设计为「模型的思考强度」设置。
> 复核：§7 记录 4 轮（含独立复核，≥2 轮）。
> 关联：[configuration.md](configuration.md) · [contributing.md](contributing.md) §2.9 ·
> [verification-log.md](verification-log.md) · [ui-polish.md](ui-polish.md)

---

## 0. 结论（推荐方案）

**删掉 `upstream.disableThinking` 的全部触点，换成 `upstream.reasoningEffort` 一档下拉：**

| `upstream.reasoningEffort` | 管理页文案 | 发往上游的请求体 |
| --- | --- | --- |
| `auto`（默认） | 跟随模型默认 | **不发送该字段** → 与今天的默认请求逐字节一致 |
| `low` | 低 · 更快 | 顶层 `reasoning_effort: "low"` |
| `high` | 高 · 默认档 | 顶层 `reasoning_effort: "high"` |
| `max` | 最高 · 更充分 | 顶层 `reasoning_effort: "max"` |

- **不提供「关闭思考」档（`none`）**。那只是把「禁用思考链」换个名字，不算下线；而且真机
  实测已证明禁用思考会让 NPC 忽略 system 的复杂约束（`docs/verification-log.md:25-28`）。
- **只动 NPC 对话请求（`info.type === 'npc'`）**。`prepareUpstreamBody` 同时被
  `server.js:1662`（`info.type !== 'npc'` 的 compressor / probe 分支）和 `server.js:2149`（NPC）
  调用 → 注入不能裸写在公用函数里，要带 `applyEffort: info.type === 'npc'` 的门（§3.2）。
  内部调用（摘要 / 请求重写 / 记忆改写 / 配角）的 `thinking:{type:'disabled'}` 共 7 处，保持
  原样——那不属于玩家可调的「模型思考强度」。
- **调用方优先（沿用红线）**：请求里自己带了 `thinking` 或 `reasoning_effort`（非 `null`）就
  一个字段都不加、不改。

一句话：**把「开/关思考」的二值开关，换成直接映射 DeepSeek `reasoning_effort` 的三档强度 +
一档「跟随模型默认」；默认档不发送任何字段，保证无感升级。**

---

## 1. 现状：`upstream.disableThinking` 的全部触点

2026-12-25 工作区快照（`package.json` 0.21.3）。grep `disableThinking` 共 6 个代码点 + 1 个 HTML：

| 文件:行 | 内容 | 新方案 |
| --- | --- | --- |
| `src/config.js:76-81` | `defaults().upstream.disableThinking: false`（含 5 行注释） | 删键删注释；改 `reasoningEffort: 'auto'` |
| `src/server.js:146-148` | `if (cfg.upstream.disableThinking && out.thinking === undefined) out.thinking = { type: 'disabled' }` | 改注入 `reasoning_effort`（见 §3.2） |
| `src/server.js:485` | `/api/status` 的 `upstream.disableThinking` | 改 `reasoningEffort` |
| `src/server.js:689` | `/api/config` PUT 白名单接收 `disableThinking` | 改 `reasoningEffort` + 枚举校验（非法 400） |
| `public/index.html:59` | 复选框「禁用思考链（thinking:disabled，最低延迟）」 | 改 `<select id="upReasoningEffort">` 四档 |
| `public/app.js:141` | `$('#upDisableThinking').checked = !!c.upstream.disableThinking` | 改回填 select |
| `public/app.js:198` | 保存时 `disableThinking: $('#upDisableThinking').checked` | 改提交 `reasoningEffort` |

还有 3 个容易被漏掉的地方（复核时点的）：

- `src/server.js:159-169` 的 `requestMeta(body)` 目前只记 `thinking: body?.thinking ?? null`，
  **没有 `reasoning_effort`** → 要加，否则日志详情看不到这次设了几档。
- `public/app.js:1782` 的详情 meta 行：`req.thinking ? 'thinking …' : 'thinking 默认'` →
  「思考强度」上线后「thinking 默认」会读不懂，改成展示 `reasoning_effort`。
- `docs/contributing.md:71-75` §2.9 的原文把「默认不干涉」写成硬规则，并点名
  `upstream.disableThinking:false` → 必须改写（见 §3.3）。

**顺带发现的旧逻辑漏洞（改造时一并修）**：`src/server.js:146` 只判断
`out.thinking === undefined`，**没有判断 `out.reasoning_effort`**。DeepSeek 规定 `thinking`
对象一旦提供就优先于 `reasoning_effort`——若调用方只带 `reasoning_effort` 而不带 `thinking`，
旧逻辑会硬塞 `thinking:{type:'disabled'}` 把它压掉，违反「调用方已带就不许覆盖」。
新判断要同时看两个字段（`== null`，因为 API 把 null 当未传）。

**内部固定 `thinking:{type:'disabled'}` 的 7 处（不在本次范围，保持不动）**：
`src/memory/summarizer.js:195,374` · `src/requestRewrite.js:586,748` ·
`src/memory/rewriter.js:66,87` · `src/cast/actor.js:160`。
（`src/server.js:1832` 的同名字段只是 costar 详情里的记录展示，不是请求。）

**另一个边界**：`prepareUpstreamBody` 并不仅服务于 NPC——`src/server.js:1662` 的
`info.type !== 'npc'` 分支（compressor / probe）也调用它。若把 `out.reasoning_effort` 写进
函数本身，游戏自己的记忆压缩器也会被注入 → 给函数加 `applyEffort` 开关，只有 NPC 分支
（`server.js:2149`）传 true。`compressor` 不在上面 7 个内部调用里。

---

## 2. 外部协议依据（DeepSeek 官方文档，2026-12-25 查阅）

<https://api-docs.deepseek.com/zh-cn/api/create-chat-completion/> ·
<https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/>

1. Chat Completions 的顶层字段 **`reasoning_effort`** 取值：`none` / `low` / `high` / `max`。
   「`none` 关闭思考模式；`low` / `high` / `max` 开启思考模式。默认强度为 `high`」。
   兼容别名：`minimal`→`low`，`medium` / `xhigh`→`high`，`ultra`→`max`。
2. `thinking: {type: 'enabled' | 'disabled'}` 是另一个开关；**提供该对象时 type 优先于
   `reasoning_effort`**。两者都不传 → 默认开启思考（effort 默认 `high`）。
3. 思考模式会忽略 `temperature` / `presence_penalty` / `frequency_penalty`（传了不报错也不生效）；
   `deepseek-flash` 的 `top_p` 只在思考模式生效（0.95~1.0）。
4. `max_tokens` 未设置时默认：非思考 8K / 思考 64K / `reasoning_effort=max` 时 128K。
5. Chat Completions **没有** `thinking_budget` 这种数值预算字段；Anthropic 格式的
   `thinking.budget_tokens` 官方明确「Ignored」。→ 不能用「思考预算（token 数）」做设计。
6. Anthropic 格式用 `output_config.effort`、Responses API 用 `reasoning.effort`；
   本工具只走 OpenAI 兼容的 `/chat/completions`，只用 `reasoning_effort`，不要混。

**结论：**「思考强度」在这个上游上就是 `reasoning_effort` 的 `low / high / max` 三档（`none`
即关闭）；不存在可用的数值预算。别把 `medium` 当独立档（官方映射到 `high`，是假档位）。

---

## 3. 方案取舍

| 候选 | 做法 | 评价 |
| --- | --- | --- |
| A 只把 `disableThinking` 改名 | 仍是布尔开关 | 不满足「下线」，且同样无效 → 否 |
| B 数值预算（token 数） | `thinking_budget: N` | Chat Completions 没有该字段（Anthropic 的 `budget_tokens` 也被忽略）→ 否 |
| C `thinking:{type:enabled/disabled}` + 强度 | 只能切换开关，没有强度 | 没有「强度」→ 否 |
| **D `reasoning_effort`：`auto` / `low` / `high` / `max`** | **直接映射官方字段** | **采用** |
| E 加一档 `none` = 关闭思考 | `reasoning_effort:"none"` | 等于旧开关换皮 + 已被实测否定 → 不提供 |
| F 每 provider 适配层 / 每 NPC 一个档 | 多套映射 | 过度工程，v1 不做；上游可自定义，统一发送这一通用字段即可 |
| G 加 `medium` / `xhigh` 等「更细档」 | 官方会归一为 high | 假档位 → 不暴露 |

### 3.1 配置形状

- 键名：**`upstream.reasoningEffort`**（跟上游字段同词，查文档能对上）。不叫 `thinkingLevel`
  / `thinkingBudget`（后者根本不是预算）。
- 值：字符串枚举 **`'auto' | 'low' | 'high' | 'max'`**，默认 `'auto'`。
  - `auto` = 不发送该字段（＝"跟随模型默认"，DeepSeek 当前即 high，但不写死，上游换模型也不失配）。
  - 不设对象/嵌套（只有一个值，单下拉）。
  - 在 `src/config.js` 导出 `REASONING_EFFORTS = ['auto','low','high','max']` 供
    `handlePutConfig` 校验（与 `REWRITE_CACHE_MODES` 同一写法）。
- 不做 per-NPC 档位（本轮）；不改 `servedModel` 一类别的配置。

### 3.2 注入规则（`src/server.js` 的 `prepareUpstreamBody`）

```js
function prepareUpstreamBody(body, cfg, { applyEffort = false } = {}) {
  ...
  const effort = cfg.upstream.reasoningEffort;
  if (applyEffort && effort && effort !== 'auto' && out.thinking == null && out.reasoning_effort == null) {
    out.reasoning_effort = effort;   // 顶层字符串，不加 thinking:{type:'enabled'}
  }
}
```

- `applyEffort` 只在 NPC 分支 `server.js:2149` 传 true；`server.js:1662` 的 compressor / probe
  分支传 false（**别让游戏自己的记忆压缩器也带上档位**）。
- 只在**两者都为 null/undefined**时补；调用方自带 `thinking` / `reasoning_effort` → 完全不改。
- 不额外发送 `thinking:{type:'enabled'}`：官方说 `reasoning_effort` 取 low/high/max 本身就开启
  思考；多发一个对象反而会按官方「thinking.type 优先」的规则压过档位。
- 不用 `reasoning_effort:'none'` 做「关闭」：见 §0 第一条。
- 上游不支持该字段时可能被忽略或报错：在管理页提示「是否支持由上游模型决定」；**不做自动重试
  / 自动降级**（悄悄回退会把问题藏起来，失败照常进日志）。

### 3.3 优先级（必须写进 contributing §2.9 的规则原文）

守恒不变：**调用方已带 `thinking` / `reasoning_effort` 时任何情况下都不得覆盖**。
新规则表述建议：

> 默认（`upstream.reasoningEffort === 'auto'`）不得向上游注入任何思考参数。仅当玩家显式选了
> `low|high|max`，且请求里既没有 `thinking` 也没有 `reasoning_effort`（非 null）时，才可在
> 请求体顶层补 `reasoning_effort`。调用方自带上述字段时一律原样放行。内部调用继续固定
> `thinking:{type:'disabled'}`，不受本设置影响。

---

## 4. 逐文件改动清单（实现时照此改）

| 文件 | 改动 |
| --- | --- |
| `src/config.js` | `defaults().upstream`：删 `disableThinking`（76-81 行）→ 加 `reasoningEffort: 'auto'`；导出 `REASONING_EFFORTS`；`ConfigStore` 构造函数加旧键清理（见 §5） |
| `src/server.js:144-148` | `prepareUpstreamBody` 按 §3.2 改（加 `applyEffort` 开关；调用点 1662 传 false、2149 传 true）；删旧 `thinking:{type:'disabled'}` 注入 |
| `src/server.js:485` | `/api/status.upstream` 换成 `reasoningEffort: c.upstream.reasoningEffort` |
| `src/server.js:689` | `handlePutConfig`：`reasoningEffort` 白名单 + 非枚举 → 400；删 `disableThinking` 行 |
| `src/server.js:159-169` | `requestMeta` 加 `reasoning_effort: body?.reasoning_effort ?? null`（现有 `thinking` 保留） |
| `public/index.html:59` | 复选框 → `<label>思考强度 <select id="upReasoningEffort">` 四档；下方一行 hint |
| `public/app.js:141,198` | 回填/保存 `upReasoningEffort`（`.value`）；保存时不再传 `disableThinking` |
| `public/app.js:1782` | 详情 meta：显示「思考强度 low / 跟随默认」；原来的 `thinking …` 行保留为原字段展示 |
| `docs/contributing.md:71-75` | §2.9 按 §3.3 改写 |
| `AGENTS.md:67-74,171`（改前先重 grep；本轮插入 2 行文档路由后行号） | 删「禁用思考链/disableThinking」相关句；§1 改「思考强度」段；§2 易错三条更新 |
| `docs/configuration.md:10` | 删 `upstream.disableThinking` 行 → 写 `upstream.reasoningEffort` |
| `docs/verification-log.md` | **历史条目不改**；实现后新增 0.22.x 验证条目 |

**管理页文案（建议定稿）**

- 标签：`思考强度`
- 选项：`跟随模型默认`（`auto`）· `低（更快）` · `高（默认档）` · `最高（更充分）`
- hint：`选「跟随模型默认」时不向上游发送该参数。档位越高，思考越久、越耗 token，也更可能守住复杂设定。是否生效取决于上游模型。`
- 日志详情头：`思考强度 低`；未设：`思考强度 跟随模型默认`

---

## 5. 迁移与兼容

- **旧键怎么处理：直接删，不映射到任何新档位。** `ConfigStore` 构造里（`deepMerge` 前后）做：
  若 `user.upstream` 里有 `disableThinking` → `delete` 并 `migrated = true`（`persist()` 会把新
  `this.cfg` 整个写回，旧键自然消失）。`== true` 的玩家升级后回 `auto`（模型默认=high）——
  因为实测该开关没用、且没有任何等价档（`low` 仍是「开思考」），**不假装迁移成 low**。
  不需要额外提示弹窗（用户本来就没感觉它有效）；文档/更新说明写明「已下线」即可。
- **默认值必须仍是「什么都不发」**：`auto` 走「不添加」，保证 0.21.x 的默认请求体逐字节一致
  （下游一切解析、缓存、请求哈希都不受影响）。
- 删除的 `/api/status.upstream.disableThinking` 只被同包 HTML/JS 消费（全仓 grep 无别的调用方），
  随包一起换，不保留兼容字段——「下线」就要删干净（单来源）。
- 版本按 `contributing.md` §1：新增可选设置属于新功能 → **MINOR**（参考 0.20.0 的 `tts.engine`
  退休+迁移也按 MINOR）。与《管理页排版与文案优化》同批交付时取最高位。
- 不改数据目录、不改 `state.json`/任何 NPC 文件。

---

## 6. 验收（实现后逐条跑）

1. **纯函数表**（直接调 `prepareUpstreamBody`）：`auto` → 除 model 映射外没有任何新增键；
   `low|high|max` → 顶层恰好多一个 `reasoning_effort`，无 `thinking`。
2. **不覆盖调用方**：body 带 `thinking:{type:'enabled'}`（设置 max）→ 原样；带
   `reasoning_effort:'low'`（设置 max）→ 原样 low；带 `thinking:null` → 视为未设，可以补。
3. **配置往返**：`GET /api/config` 有 `upstream.reasoningEffort` 且无 `disableThinking`；
   `PUT` 保存后 `/api/status.upstream.reasoningEffort` 一致；非法值（如 `'medium'`、`'none'`）→ 400。
4. **迁移**：fixture `{"upstream":{"disableThinking":true}}` 启动后旧键消失、`reasoningEffort==='auto'`，
   再读不再变（幂等）。
5. **日志详情**：`requestMeta.reasoning_effort` 有值，详情头显示「思考强度」。
6. **假上游端到端**：抓请求体：auto 与原请求一致；low 有顶层 `reasoning_effort:'low'`；流式不受
   影响（不改转发链路）。
7. **内部调用回归**：7 处 `thinking:{type:'disabled'}` 仍在（grep/断言）。
8. **grep 收尾**：`disableThinking` 在 `src/` `public/` 为 0；仅 `docs/verification-log.md` 历史条目
   与本文档引用保留。4 个文档改动齐全。`node --check public/app.js` 通过。
9. **浏览器**：上游卡片出现「思考强度」下拉，切换+保存+刷新回显；无新增 console error。

---

## 7. 设计文档复核记录（4 轮，含独立复核）

### 第 1 轮：现状与契约复核（重读源码）

- 重 grep `disableThinking`：代码 6 点（`config.js:81`、`server.js:146/485/689`、
  `app.js:141/198`）+ `index.html:59`，与 §1 表一致；`handleGetConfig` 用 `...c.upstream`
  **隐式**把 `disableThinking` 带给了页面 → 只删 defaults 不够，要处理 `user.upstream` 的残留键。
- **发现初稿漏洞**：`prepareUpstreamBody` 只判 `out.thinking === undefined`，没判
  `out.reasoning_effort` → 若调用方只带 `reasoning_effort`，旧逻辑会塞 `thinking:disabled`
  压过它（违反红线）。已把 §3.2 的判断改为 `out.thinking == null && out.reasoning_effort == null`
  并在 §1 末段记这条旧漏洞。
- **补漏**：初稿只列了配置和按钮，漏了 `requestMeta()`（`server.js:159-169` 只有 `thinking`）
  与 `app.js:1782` 的详情行 → 已补入 §1 与 §4。
- 核对内部 7 处 `thinking:{type:'disabled'}`：`summarizer.js:195,374`、`requestRewrite.js:586,748`、
  `memory/rewriter.js:66,87`、`cast/actor.js:160`；`server.js:1832` 只是 detail 展示字段，不算请求。
- 修正：初稿把「默认档就是 high」写成"必须发送 high 才默认" → 改为 `auto=不发送`（默认行为
  本来就不传，须逐字节一致）。

### 第 2 轮：上游协议 + 取舍复核（查 DeepSeek 官方文档，2026-12-25）

- `reasoning_effort` 的枚举、默认 high、别名映射与 `thinking.type` 优先级已逐条核（§2）；
  补了 `thinking` 对象优先于 `reasoning_effort` 的后果 → §3.2 规定永不发 `thinking` 对象。
- **推翻初稿的 `medium` 档**：官方 `medium→high`，不是独立档 → 只剩 low/high/max 三档，
  §3 表 G 行写明不暴露（否则是假档位）。同删 `minimal/xhigh/ultra`。
- **推翻「数字预算」的初稿念头**：Chat Completions 无 `thinking_budget`，Anthropic
  `budget_tokens` 被官方标 Ignored → §2 第 5 条写明不能用 token 数做「强度」。
- 补边界：`max_tokens` 的默认随 effort 变（64K→max 128K）、思考模式忽略 temperature →
  记为「不主动改 max_tokens / 不替用户改温度」的注记（§2 第 4 条）。
- 键名：初稿写 `thinkingEffort` → 改 **`reasoningEffort`**（与上游/文档同词）。
- 最终确认：`reasoning_effort` 同时是 OpenAI 兼容的通用字段；不支持的上游可能忽略 → UI hint 写
  「是否生效由上游决定」，不做自动重试。

### 第 3 轮：迁移、文档与验收闭环复核

- 迁移初稿写「旧键放着不管也行」→ 不成立：`ConfigStore.persist()` 会把 deepMerge 后完整默认
  整棵写回，`handleGetConfig` 还会 spread 出去。改为在构造函数里 `delete user.upstream.disableThinking`
  + `migrated=true`；`update()` 不会复现（defaults 已无此键）。且**不把 true 映射成 low**（不等价）。
- 把 `docs/contributing.md:71-75` 的旧硬规则列入必改（否则与 §3.3 的自相矛盾）；
  `AGENTS.md:67-74,171`、`docs/configuration.md:10` 同列。历史 `verification-log` 的两处
  （25-28、491）**不改**（留档）。
- 验收补 4 条：`auto` 逐字节不变的对照、非枚举 400、`requestMeta` 断言、内部 7 处回归。
  （初稿缺这些）
- 补版本判定：新增可选设置 = MINOR；与 UI 文案批同批取最高位；不改数据目录。
- 复核结果：正文已按上列修正；无剩余阻塞，**待用户拍板**的 3 件在 §8。

### 第 4 轮：独立复核（子代理读源码 + 官方文档，2026-12-25）

- 抓到一个关键漏洞：`prepareUpstreamBody` 在 `server.js:1662` 的 `info.type !== 'npc'` 分支
  （compressor / probe）和 `server.js:2149` 的 NPC 分支都调用 → 原「只动游戏对话路径」与
  §3.2 的写法不成立（compressor / probe 也会被注入）。已改 §0/§1/§3.2/§4：加 `applyEffort`
  开关，只有 NPC 分支传 true；同时删掉「压缩器」这个不存在的内部 7 处成员。
- 补 `config.js:76-80` 是 5 行注释（非 4 行）；「见 §0 第二条」→「第一条」；AGENTS 行号按
  已插入的 2 行文档路由改成 67-74 / 171。
- 复核 DeepSeek 协议条款与 §2 一致；其余 12 组 file:line 引用准确。
- 复核后：正文按上列修正，无剩余阻塞。

---

## 8. 待用户拍板

1. 档位是否就定 `auto / low / high / max` 四档（**不提供关闭档**）？
2. 旧 `disableThinking: true` 的配置**直接回 `auto`、不映射到 low**，可以吗？
3. 配置键名 `upstream.reasoningEffort` 有没有意见？
