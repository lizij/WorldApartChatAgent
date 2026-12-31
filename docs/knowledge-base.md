# NPC 记忆与游戏设定知识库 · 完整设计

> 状态：**已实现 P0（0.23.0 · 2026-12-26）**；**0.24.0 起列为实验性功能**（默认不启用）—— 世界书 + 私人人物卡 + 召回 + `src/knowledge/`；P1 ledger 未做。
> 本文为 NPC 记忆与游戏设定知识库的**唯一完整设计文档**（2026-12-26，合并此前两稿）。
> 复核：§10 记录 **16 轮**（含 3 次独立复核），第 4 轮「无阻塞确认」、第 5 轮「实施后复核」、第 6–7 轮「完整代码复核 + 回归复测」、第 8–10 轮「管理页 UI 复核 + 回归」、第 11 轮「检索名字复核」、第 12 轮「历史记录回放」、第 13 轮「重写顺序修正」、第 14 轮「召回调优」、第 15–16 轮「调优后复核 + 回归」通过。
> 关联：[memory-rules.md](memory-rules.md) · [configuration.md](configuration.md) · [contributing.md](contributing.md) · [game-editor.md](game-editor.md) · [api.md](api.md)

---

## 0. 一页速览

### 0.1 要满足的三件事

| # | 需求 | 对应层 | 数据来源 | 谁能查到 |
| --- | --- | --- | --- | --- |
| R1 | **公共知识**（世界观设定，每个 NPC 都知道） | `scope=public` | 游戏设定表：`tbsect` / `tbtown` / `tbnpcrace` / `tbnpcpersonality` / `tbnpcintimacy` / `tbnpcrelationlabel` … | 所有 NPC（不按 owner 过滤） |
| R2 | **私人知识**（人物设定，只本人知道） | `scope=private` + `owner=<slug>` | `tbnpcbasecfg` + `tbnpcaipersona` | 仅 `owner == 当前 NPC` |
| R3 | **自己的原文对话 + 近期记忆**（可「回忆」） | `scope=memory` + `owner=<slug>` | `conversations.jsonl` + `memory.md` + 记忆条目 ledger | 仅 `owner == 当前 NPC` |

**「都知道」=「任意 NPC 的检索都能命中」，不是「全量常驻 prompt」；`public` 只是“允许看”，不是“一定给它看”。**
**`private` / `memory` 是硬隔离：任何 SQL、任何 prompt 拼装都必须带 `WHERE scope='public' OR owner=:slug`。这是红线。**

### 0.2 总结构（一张图）

```
   游戏源文件（只读）: 405 张 Luban 表 / 233 模板 / 1743 人物
                    │ 白名单 + 结构化导入（loadCatalog + patch）
                    ▼
   ┌──── ① data/kb/kb.sqlite（scope=public / private，可整份重建）────┐
   │ kb_entry(id, scope, owner, kind, title, text, importance …)      │
   │ kb_alias(alias → entry_id)      kb_link(from → to, rel)          │
   │ kb_fts (FTS5 · trigram)                                          │
   └─────────────┬──────────────────────────┬────────────────────────┘
             scope=public                scope=private
             世界观设定                   该 NPC 的人物设定
             人人可检索                     owner=自己 才可检索
   ┌──── ② data/npcs/<slug>/memory.*（scope=memory）──────────────────┐
   │ memory.jsonl（真源）→ memory.db（FTS5） · conversations.jsonl     │
   │ 该 NPC 的对话 / 近期记忆 · owner=自己 才可检索                     │
   └──────────────────────────┬────────────────────────────────────────┘
                              │ 同一个 recall(slug, query) 门面（归一化打分后合并）
                              ▼ 每轮「回忆」：query → top-k → 800 字 system 块
                           NPC 本轮请求
```

**一句话：三档是同一套「设定卡片」抽象（`scope` / `owner` 两个字段）；物理分两库——public/private 在 `data/kb/kb.sqlite`，memory 在 `data/npcs/<slug>/memory.*`。每轮「回忆」= 同一个 `recall(slug, query)` 本地检索 top-k → 一小段 system 注入。**
**不用图数据库**：`kb_link` 一张表（`from_id, rel, to_id`）就够；节点就是卡片。

### 0.3 核心设计决定（10 条）

1. **不引任何依赖**：索引只用 Node 内置 `node:sqlite` + FTS5（已实测：Electron 44.6.0 → Node 24.21.0，SQLite 3.53.4；
   中文要 `tokenize='trigram'`，默认 `unicode61` 对整段中文 0 命中）。
2. **不是把设定全塞给模型**：知识库 = 卡片 + 本地检索。每轮只取 `top-k=5` / `800 字` 的命中卡片（0.23.6 调优后）。
3. **三档用同一个 `scope` 字段**：`public` / `private` / `memory`；**任何查询必须带 `(scope='public' OR owner=:slug)`**。
   （同套卡片抽象；**物理分两库**：public/private → `data/kb/kb.sqlite`，memory → `data/npcs/<slug>/memory.*`，见 §4.4）
4. **设定来源 = 游戏文件 + 游戏编辑器 patch**（生效值）：`loadCatalog` 已能读三张主表 + 常量；我们新读少量有文本的设定表。
5. **只做「有文字、可讲给 NPC 听」的表**：405 张里绝大多数是数值/配置表（不碰）；`tbaiprompttemplate` 233 条**按 templateKey 逐条白名单**
   （v1 只收 `rule.worldview` + `general_requirements` 两条；其余 231 条流程指令（含 `rule.chat_repeat_correction`）**不是知识**）。
6. **私人知识要拆两类**：事实类（`propPlot` 等）→ 可检索；演出指令类（`speakStyle`、`attitudeByIntimacy`）→ 不检索、按档位直接给。
7. **`hiddenPersona` / `hiddenTrigger` / `overDrive` / `designer_note` 等策划字段绝不入 prompt**（字段白名单）。
8. **长期记忆升级为 append-only ledger**（`memory.jsonl`，一条一件事，可无限增长）＋ 原 `memory.md` 常驻「核心状态卡」保留不变。
9. **「回忆」是每轮转发前自动做的一次本地检索**（不是 tool call；不调模型/网络）；**先算好并作为 `knowledgeText` 传给 `requestRewrite` 当对照**，最终注入仍在 `requestRewrite` 之后、memory block 之前。
10. **「可自更新」= 游戏文件变 → 指纹变 → 差量重建**（增 / `version+1` / `retired` + changelog）；**不用 LLM 改写 canon**。

---

## 1. 需求与验收（先写死“算不算做完”）

| # | 验收（端到端，测试档 data_test） | 断言 |
| --- | --- | --- |
| A1 | 公共知识可召回 | 新 NPC（无记忆）的请求里出现某 public 别名 → 注入块含对应卡；不相关的 query → 无注入（**低于 `knowledge.minScore` 不插**） |
| A2 | 私人知识不泄露 | A 的 `scope=private` 哨兵串 **永不出现在 B 的请求**；B 自己的 private 可命中 |
| A3 | 记忆可回忆 | 对话 → 摘要后 ledger 有条目；下一轮说相关词 → 命中该条（`scope=memory`） |
| A4 | 源数据白名单 | 只导入白名单表；数值表/`hidden*` 字段 **0 条进 kb**；`tbaiprompttemplate` 只收逐 key 白名单（`rule.worldview`、`general_requirements`） |
| A5 | 自更新 | 改游戏文件/**游戏编辑器 patch** → `kbFingerprint` 变 → 重建成功，changelog `{added,removed,changed}`；旧 id 变 `retired` |
| A6 | 零回归 | `knowledge.enabled=false`（且 ledger false）时请求体与现在**逐字节一致**；现有 `memory.md` / 摘要 / 水位 / 重写 / 共演 全不受影响 |
| A7 | 性能成本 | 本进程 SQL 无网络、**不增加模型调用**；连接常驻+prepared；最坏 +800 字（≈571 token）；**测冷启动首字节** |

---

## 2. 概念速成（给不熟知识库的人）

| 词 | 在这里是什么意思 | 怎么存 |
| --- | --- | --- |
| **词条 / 卡片** | 一条**原子**设定：题、正文、别名、出处 | `kb_entry` 一行 |
| **实体 / 别名** | 卡片的主角（门派、NPC、地点）及其所有叫法 | `kb_alias(alias → entry_id)`：`某门派` → `world:sect:3` |
| **关系 / 知识图谱** | 卡片之间的指针：`tbsect.master_npc_id → npc:N`、`npc.propRace → race:1` | `kb_link(from_id, rel, to_id)` 一行一条；**不需要 Neo4j** |
| **召回 / 回忆** | 每轮拿玩家这句话当 query，从索引里取最相关的 top-k **小**卡片（不是全部） | `kb_fts` 全文索引（FTS5 trigram） |
| **scope / owner** | 「谁能看」：public=人人、private=仅本人、memory=仅本人 | `kb_entry` 的两个列 |
| **出处 source** | 这条是哪张表哪一行哪一字段来的 —— 能追溯、能重算、能更新 | `source` 字段 + 行 `hash` |
| **fingerprint** | 全库数据的指纹（hash）；和上次比一下就知道「游戏文件变了没有」 | `kb_meta.fingerprint` |

**三条别搞混**：
- **「每个 NPC 都知道」=「任意 NPC 检索都能命中」**，不是「全部常驻 prompt」（会挤爆 token，且贵）。
- **`public` 只是“允许看”，不是“一定给它看”**：要 query 命中 + 在预算内才注入。
- **`private` / `memory` 是硬隔离**：`WHERE (scope='public' OR owner=:slug)` 必须在 SQL 层；**任何链接扩展也先过这个 filter**。

---

## 3. 数据源与导入

### 3.1 已实读（2026-12-26）

- 游戏根：`WorldApart_Data/StreamingAssets/yoo/DefaultPackage/DefaultPackage_1.0.json` → Luban JSON **405 张表**。
- `src/gameEditor/catalog.js`（loadCatalog）已有：`tbnpcbasecfg` **1743**×59、`tbnpcaipersona` **1159**×9、
  `tbaiprompttemplate` **233**（zh-Hans 22,304 字、最长 1,957）、`tbconstants.ainpc`（20 键）、`tbconstants`（485 键）。
- 另已实读有自然语言、可做「世界书」的候选表：

  | 表 | 行 | 类 | 关键文本字段 | 全语言量级 |
  | --- | ---: | --- | --- | ---: |
  | `tbsect` | 10 | 门派 | `sectName` `sectPrompt` `feature_text` `story_text` `region_text` `sectTagList` | ~10.8k |
  | `tbtown` | 15 | 城镇 | `townName` `townDesc` | ~3.6k |
  | `tbnpcrace` | 5 | 种族 | `raceName` `racePrompt` | ~7.4k |
  | `tbnpcpersonality` | 14 | 性格原型 | `personalityName` `personalityPrompt` `propHoverTip` | ~10.5k |
  | `tbnpcintimacy` | 8 | 亲密阶段口径 | `intimacyName` `intimacyPrompt` | ~4.8k |
  | `tbnpcrelationlabel` | 22 | 关系称谓 + 别名 | `label_1` `label_2` `aliases_1` `aliases_2` | ~3.4k |
  | `tbspace` | 2035 | 地点名 | `spaceName` | ~271k |
  | `tbitem` | 1731 | 物品名/描述 | `itemName` `itemDesc` | ~959k |
  | `tbskill` | 819 | 技能名 | `name` | ~74k |
  | `tbsectdisciple` | 10 | 谁属哪个门派（**关系边**） | `sect_id` `npc_id` | — |
  | `tbmemoriaentry` | 325 | 回忆条目标题（**不是**剧情事实） | `title` `locked_hint` | — |

### 3.2 不进知识库的（白名单之外一律不碰）

- **数值/配置表**（掉率、战斗权重、行为树路径、概率…）——不是给 NPC 讲的「设定」。
- **流程指令模板**：`tbaiprompttemplate` 233 条**不能按前缀一刀切**。实读前缀分布：hall 87 / chat 51 / field 18 / task 16 /
  relation 12 / director 12 / pet 12 / format 7 / state 6 / fresh 6 / fact 3 / rule 2 / `general_requirements` 1。
  → 用**逐 templateKey 白名单**（`src/knowledge/whitelist.js` 写死）：**v1 只收 `rule.worldview`（197 字）+ `general_requirements`（1957 字）**
  两条世界观规则；`rule.chat_repeat_correction`（282 字，回复纠正）是流程指令 → 排除；其余 231 条全是流程指令，
  继续由游戏原样下发，**不是知识**。`relation.*`（12 条：关系称谓/态度）v1 也不进公共书（若要用，`.name` 称谓另行评估）。
- **策划 / 实验字段**：`hiddenPersona` `hiddenTrigger` `overDrive`、`designer_note`、路径、ID 数字等 → **字段白名单**，绝不给 NPC。
- **玩家修改**：必须叠 `patchStore` 的**生效值**（`loadCatalog` 只读原版底座）；否则玩家改的设定进不了知识库。

### 3.3 人物设定（`scope=private`）的字段怎么拆

`tbnpcbasecfg` + `tbnpcaipersona` 有 **两类**，混在一起会出事：

| 类 | 字段 | 怎么用 |
| --- | --- | --- |
| **私人事实（knowledge）** | `npcName` `npcTitle` `gender` `age` `propRace` → `tbnpcrace`；`propPersonality` → `tbnpcpersonality`；`propPlot`（1667 非空，身世）；**`propSect` → `tbsect.id`（823 非空，真门派）**；`init_sect_position_id` → `tbsectposition.id`（550 非空，**宗门职位，不是门派**） | 走 `scope=private` 检索；只该 NPC 能命中 |
| **演出指令（style，不检索）** | `speakStyle`（1043 非空，≤8000 字）；`attitudeByIntimacy`（按 tier 的「当前关系下怎么说话」）；`daoCompanionAttitudeByIntimacy`；`daoCompanionGreeting` | 不是「知识」→ **不参加召回排序**；按当前关系档取一条，直接作演出指导 |

> 别把 `speakStyle` 这种每轮都要用的长文塞进 top-k 检索池 —— 会常年占满预算。
> `attitudeByIntimacy` 的 tier 如果当前上下文拿不到可靠数值 → **跳过，不要猜**。

---

## 4. 统一数据模型

### 4.1 卡片（逻辑）`kb_entry`

```jsonc
{
  "id": "world:sect:3",                 // 稳定主键 = 域:表:主键（tbsect.id=3）
  "scope": "public",                    // public | private | memory
  "owner": null,                        // private / memory 时 = NPC slug
  "kind": "world.sect",                 // world.sect / world.town / npc.profile / memory.promise …
  "title": "某门派",
  "text": "……一段设定（建议 ≤800 字；超长存全文、注入时截前 400）",
  "aliases": ["某门派", "某门"],          // 原名 + 别称（name / short_name / aliases）
  "importance": 5,                      // 0–10
  "source": { "table": "tbsect", "key": 3,
              "fields": ["sectPrompt","feature_text","story_text","region_text","sectTagList"],
              "hash": "…" },            // 一张卡=多字段拼的；hash 是这些字段拼起来的哈希
  "version": 1,
  "status": "active",                   // kb 卡：active | retired
  "updated_at": "…", "last_used_at": null, "use_count": 0,
  // ↓ 仅 scope=memory 的 ledger 卡：多了这些字段（见 §4.3）
  "section": "未了之事", "entityIds": ["world:sect:3"], "sourceLines": [21,22], "supersedes": null, "createdAt": "…"
}
```

### 4.2 全局库 `data/kb/kb.sqlite`（运行时派生，可整份重建）

```sql
CREATE TABLE kb_entry (id TEXT PRIMARY KEY, scope TEXT, owner TEXT, kind TEXT,
                       title TEXT, text TEXT, importance INT, source TEXT,
                       version INT, status TEXT,
                       updated_at TEXT, last_used_at TEXT, use_count INT DEFAULT 0);
CREATE TABLE kb_alias (alias TEXT, entry_id TEXT, PRIMARY KEY(alias, entry_id));
CREATE TABLE kb_link  (from_id TEXT, rel TEXT, to_id TEXT, PRIMARY KEY(from_id, rel, to_id));
CREATE VIRTUAL TABLE kb_fts USING fts5(text, title, tokenize='trigram');  -- rowid → kb_entry.rowid
CREATE TABLE kb_meta  (fingerprint TEXT, built_at TEXT, counts TEXT, schema_version INT);  -- fingerprint 唯一真源
```

- **链接（`kb_link`）只从数据里的外键自动建，不用 LLM 抽（0 幻觉）**：
  `tbsect.master_npc_id → npc`；`tbsectdisciple.npc_id ↔ sect_id`；`tbnpcbasecfg.propRace → tbnpcrace`；
  `tbnpcbasecfg.propPersonality → tbnpcpersonality`；**`tbnpcbasecfg.propSect → tbsect.id`（823 非空）**；
  `tbnpcbasecfg.init_sect_position_id → tbsectposition.id`（**不是门派，是宗门职位**）；`tbtown.sceneIdGroup → tbspace` 等。
  **链接扩展也要过 visibility filter**（public 卡 → 私有 NPC 卡不因扩展而泄露）。
- **别名表是检索第一抓手**：查询先 `indexOf` 扫 `kb_alias` 命中（中文无分词问题，直接 boost 最前）；没中再 `kb_fts MATCH`（trigram，<3 字 fallback `LIKE`）。
  **门槛**：别名 ≥2 字、非纯数字；按长度降序，最多取 20 个候选；别名列表**加载进内存缓存**（build 后重建，不是每轮扫表）。
- **`source.fields[]` 可多字段**（`sectPrompt`+`feature_text`+… 拼成一张卡）：`hash` = 这些字段拼起来的哈希，决定 `version+1`。
- **一个实体可多张卡**（同一门派的「简介」「门规」）→ 同 `owner`/`scope`、不同 `kind`。
- **状态枚举**：`kb_entry` 只有 `active | retired`（`superseded` 只属 ledger）；`tbmemoriaentry` 的「回忆」是游戏独立玩法，**别和 `scope=memory` 混叫**。

### 4.3 `scope=memory` 的 ledger（新）—— 把「摘要」升级成可查档案

| 文件 | 角色 |
| --- | --- |
| `data/npcs/<slug>/memory.md` | **不动** = 常驻核心状态卡（7 分区，≤5000 字，永远注入） |
| `data/npcs/<slug>/memory.jsonl` | **新** = 条目库（append-only 真源，可无限）；一行一条 |
| `data/npcs/<slug>/memory.db` | **新** = `node:sqlite` FTS5 索引，可从 jsonl 重建 |
| `data/npcs/<slug>/conversations.jsonl` | 已有 · 只追加 · 原文全量（可做 raw 检索） |

`memory.jsonl` 一行（继承现有 7 分区 `section`，不另造分类）：

```json
{"id":"m_000123","section":"未了之事","text":"她答应每月十五为玩家验一次修炼进度。","entityIds":["world:sect:3"],"importance":8,"status":"active","createdAt":"…","sourceLines":[21,22],"supersedes":null}
```

- 字段：`id` · `section`（现有 7 分区名）· `text`（≤60 字，沿用现有规范）· `entityIds`（指向 worldbook 实体）·
  `importance` 1–10 · `status` `active|superseded` · `sourceLines`（`conversations.jsonl` 行号，可点回原文）·
  `supersedes` · `lastUsedAt` / `useCount`（检索打点，下次加分）。
- **无限增长成立**：只增不删（被取代只改 `status`）；不再被 `fitMemorySections` 裁掉。
- **ledger 怎么产生（v1 确定性，不改摘要器输出契约）**：现有摘要 prompt 的最后一句是「只输出记忆正文。不要 JSON、代码块、解释或寒暄。」，
  且整段 text 会过 `effectiveMemoryChars` → 超限重试 → `fitMemorySections` → `writeMemory`。→ **不要**让摘要同一次输出 JSON。
  v1 做法：**摘要成功后拿新的 `memory.md` 按 7 分区逐行拆条**：`section` = 分区标题，`text` = 去掉 `1.` 编号的行；
  `id = m_ + hash(section + normalize(text))`（同文去重、幂等）；`importance` 先给默认（【未了之事】8，其余 5）；
  `entityIds` 用别名词典子串匹配；`sourceLines` 可空（v1 不强求，不扩摘要协议）。
  → 这样**摘要 prompt 一个字不改、5000 字上限不变、不另起模型调用**。
  可选 v2：`memory.ledger.llmExtract.enabled`（默认 false）另起一次独立抽取（才加调用）；否则绝不在摘要返回里塞 JSON。
- **失败/水位**：摘要成功才拆条；ledger 写失败只记日志，**不回退也不阻止 `lastSummaryLine` 推进**（ledger 可从 memory.md 重生成）。
  摘要失败 → 水位不推，照旧重试。**幂等**：同 normalized text 条目已存在 → no-op；变化 → 新条 `supersedes` 旧条。
- **老 `memory.md` 的每行可一次性导入 ledger**（section 取所在分区），不导也照常工作。
- **`conversations.jsonl` 原文** 可（可选）直接 FTS 索引当“原始对话回忆”兜底；不改原文件（只读）。
- **落盘串行**：ledger append 走现有 `src/locks.js` 的 `KeyedQueue`（contributing §2.10）；摘要失败不影响原文案。

### 4.4 三档的物理落点（一个逻辑视图，两处存储）

| 物理库 | 放什么 | 真源 |
| --- | --- | --- |
| `data/kb/kb.sqlite` | `scope=public` + `scope=private` | 游戏文件（+ patch）→ 可整份重建 |
| `data/npcs/<slug>/memory.jsonl` → `memory.db` | `scope=memory` | 对话 → 摘要/ledger（只追加） |

**`recall(slug, query)` 一个门面**：查两处 → 都变成统一 `RecalledCard {id, scope, text, importance, score}`。
**每库各自取 top-20 → 各库内把 BM25 min-max 归一到 0~1 → 合并 → 全局 top-k（总量 5，不是每库 5）/总 800 字**
（FTS5 BM25 来自两个索引、量纲不同，不能直接横比）。两处都带同样的 `scope`/`owner` 过滤；**绝不把别人 slug 的 memory 拿进来**。
`data/kb/` 走 `DATA_DIR` → 正式档/测试档自然隔离（`data_test/kb` 不吃 `data/kb`）。

---

## 5. 「回忆」= 每轮一次本地检索（核心算法）

不是让模型自己调工具（本项目回复路径只有一次模型调用、真流式，不能用 tool call）—— **每轮转发前自动回忆**：

1. **组 query** = 玩家最后一条 user 消息 + `state.lastGame` 的 场景/关系/名份 + 本轮任务名。
   （`extractGameState` **没有**任务名字段 → 另用 system 的 `## 任务：X` 正则取，可复用 `src/cast/plan.js` 的写法。）
2. **检索候选**：`kb_alias` 真子串命中（直接取 entry）+ `kb_fts MATCH`（trigram，BM25）top-20 → 合并去重；
   再（可选）1-hop `kb_link` 扩展（过 filter）→ **每库各自 top-20，库内归一分后再合并**（见 §4.4）。
3. **打分**：`score = 0.5×relevance + 0.25×importance + 0.25×memoryBoost`（初值可调）。
   - relevance = 库内 min-max 归一后的 BM25；
   - **recency 只作用于 `scope=memory` 的 ledger 卡**（它才有 `lastUsedAt` / `useCount`）——public/private 静态卡**没有时间列，就不给 recency 项**（别假装有）；
   - memoryBoost = recency 指数衰减 + useCount 加分（抄 Generative Agents / MemoryBank）。
4. **过滤（硬规则）**：`WHERE (scope='public' OR owner=:slug) AND status='active'`；**SQL 层就带**。
5. **门槛 + top-k**：低于 `knowledge.minScore`（默认 0.5）的**不插** → 全局 **top-k 默认 5**（总量，不是每库）
   → 按 `knowledge.recallMaxChars`（默认 **800 字**）截 → 拼一小段 system：`【你想起的一些事】…`
   （「回忆」口吻；**不出现「知识库/系统/规则」字样**）。
6. **无命中或全部低于阈值 → 不插**（0 成本）。**不调网络**（本进程 SQL，亚毫秒~毫秒级）；**不新增模型调用**。
7. 可选：命中的 `memory` 条目异步打点 `lastUsedAt/useCount`（下次 recall 加分，MemoryBank 的 S += 1）。
8. **首轮**：world/private 可召回（不是「记忆」，不受「首轮不注入记忆」限）；`memory` ledger 首轮无条目自然为空。
9. **不重复**：本轮 system 已给出/已注入的设定不再插；只补「记忆提到了、本轮 system 没给」的那点。
   **去重读的是 `requestRewrite` 之后的 `body.messages`**（rewrite 会删/改 system 原文；读原文会把「已被删」当「已给」），
   rewrite 的对照里含知识块（`knowledgeText` 已传入）；冲突仍按既有优先级判。

### 5.1 注入位置与优先级（关键）

现有序列（`server.js:2094-2140`）：`memory → prompts → cast → format`（**后插的离最后一条 user 更近**）。
**知识块（宝典/世界设定层）必须先插 —— 在 memory block 之前**（离 user 更远），否则会被读成高于长期记忆。

```
system(游戏原) → [新] 知识召回块 → 外置记忆块 → 外置设定块 → 共演块 → 格式提醒 → user
```

- 所有都是 `insertBeforeLastUser` 的**新增 system**，绝不改游戏原文（§2.9）。
- 优先级口径沿用：**本轮 JSON 输出格式（唯一底线）> 全局/个人提示词 > 长期记忆 > 游戏下发全部内容**。
  知识卡来自游戏设定 = 最底层；**不得声明高于长期记忆**；不复制粘贴 `## 输出格式` 的 JSON 结构。
- **`requestRewrite` 交互：先知识召回 → 再请求重写 → 再注入**：召回在 rewrite 之前算好，作为 `knowledgeText` 传给
  `requestRewriter.rewrite(...)`（prompt 加 `【游戏设定知识库（来自游戏源文件，供核对）】` 节；`CACHE_VERSION 3→4`；cache key 加
  `knowledgeHash`）；触发条件扩为 `(memoryText || promptsText || knowledgeText)`；仍**不写 `memoryText` 变量**，最终注入在 rewrite 之后。
- **多 NPC 共演**：B 的请求由 `runActor` 单独组装（`server.js:1884-1906`，`loadMemory(bCard.slug,800)`）→ 召回传 `owner=bCard.slug`；
  **实现要点：`buildActorMessages({...})` 现在没有 knowledge 入参 → 要加 `knowledgeText` 参数，`runActor` 里 `recall(bCard.slug, query)` 后传入**（预算同 `knowledge.recallMaxChars`，log 也标 `recall`）；
  A 看不到 B 的 private/memory；A 只拿 B 的公开台词。
- **预算互不吃**：`memory.injectMaxChars=5600`（≥5000+200，留 600 余量）→ **召回块用独立 `knowledge.recallMaxChars` 预算**（800 字，最坏 +800 字 ≈ 571 token @1.4 字/token），不改 `effectiveInjectChars` / `trimMemorySections`。
- **连接常驻**：一个 `DatabaseSync` 连接 + prepared statement 缓存（不在请求里 open DB / build）；`knowledge.enabled=false` 时整链路不查（0 操作）；A7 要测冷启动首字节。

---

## 6. 可自更新

- **真源是游戏文件**（不是手填）。每次 build 重新读 `loadCatalog` + 相关表 → 写 `data/kb/kb.sqlite`（可整份重建、可丢可生）。
- **fingerprint 判变**：**不能只用 `catalog.fingerprint`** —— 它只 hash 原版三张表文本（`catalog.js:89-96`），**不含 patchStore 生效值，也不含新纳入的表**。
  → 自算 `kbFingerprint = sha256(schema_version + 全部 kb_entry 的 (id, source.hash) + patch 签名)`（对**生效值** = base+patch、
  新表文本）→ 存 `kb_meta.fingerprint`（**唯一真源**，不再有 `data/kb/meta.json`）。
  启动/打开页面比一下：不同 → 后台重建（不阻塞请求）；相同 → 直接用。
- **差量更新**（按稳定 id 对）：新 id → 插；消失 → `status='retired'`（不硬删，可回溯）；`source.hash` 变 → `version+1`。
  写 `data/kb/changelog.jsonl` → 管理页显示 `{"added":12,"removed":3,"changed":5}`「知识库已更新：+12 −3 ~5」。
- **玩家在游戏编辑器的改动**：`patchStore` 生效值参与 build（覆盖原版）；**保存成功处要主动 invalidate**
  （发 `kbInvalidate()` → 下次请求触发 fingerprint 重算；不能只靠「等 fingerprint 自己变」——原版文本没变不会变）。
- **不造谣**：自动更新只做**确定性解析**（读表 → 分卡），**不用 LLM 改写 canon**；要 LLM 的只有可选 v2 的 ledger 抽取。
- **游戏更新容错**：表名/列/主键可能变 → 构建按表名+行 id 容错，找不到的字段 warning 不崩；`kb_meta.schema_version` 记版本。
- **无 daemon**：不新开服务、不轮询；如用定时器必须 `unref()` + `server.on('close')` 清（§2.7）。

---

## 7. 与现有产品的兼容性（逐条红线 → 满足方式）

| # | 既有约定（出处） | 新设计怎么保证 |
| --- | --- | --- |
| C1 | 优先级：JSON 输出格式 > 外置提示词 > 长期记忆 > 游戏下发内容（contributing §2.9） | 知识块属**游戏设定层** → **先插在 memory 前**、文案不声明高位；不碰 `## 输出格式` |
| C2 | 只新增 system，不改写原消息（§2.9） | 全部 `insertBeforeLastUser` 新增；原消息数组不重排不改字 |
| C3 | 真流式：原样直通不缓冲（§2.8） | 召回只在注入拼装（现有同步 build 阶段）本地 SQL；**不调网络**；在 upstream 前，不改响应流 |
| C4 | 零运行时第三方依赖（§2.1） | 只 `node:sqlite`（Node 内置，Electron 44.6.0 Node 24.21.0 实测）；无 npm 包；esbuild 照常 |
| C5 | 无 daemon / 单实例 / 关窗即退（§2.7） | 无新服务；build 为一次性函数，定时器必 `unref()` + close 清 |
| C6 | `data/` vs `data_test/` 隔离（§2.5） | `data/kb/` 走 `DATA_DIR`；两档互不读写（测试用 data_test） |
| C7 | 同 NPC 落盘走 KeyedQueue，`conversations.jsonl` 只追加（§2.10） | ledger append 走 `KeyedQueue`；原文件只读不改 |
| C8 | `data/npcs/<slug>/` 目录结构 | 新文件仅加 `memory.jsonl`/`memory.db`（scope=memory）；原文件不动 |
| C9 | `memory.md` / summarizer / `lastSummaryLine` 水位 / `everyTurns` / `idleFlush` 全保留 | 原样；ledger 只在同水位窗口顺带产出，失败不影响摘要 |
| C10 | `requestRewrite`：**重写 → 注入** | 召回在重写前算好并传 `knowledgeText` 作对照（新增 prompt 节、cache key knowledgeHash、CACHE_VERSION 4）；触发条件为 memoryText / promptsText / knowledgeText 任一非空；不写 memoryText；rewrite 后注入 |
| C11 | 多 NPC 共演：B 独立请求、拿不到 A 的私设（AGENTS §1） | B 的召回 owner=bCard.slug；A 只看 B 公开台词；不因 `kb_link` 跨到别人 private |
| C12 | 一轮最多 2 次发言调用；`multiNpc` 默认关 | 召回纯本地，**不新增模型调用** |
| C13 | 配置要过 PUT 白名单 / 枚举校验（server.js `handlePutConfig`） | 新键进 `defaults()` + 白名单校验；**默认 false → 关时逐字节一致** |
| C14 | 执行日志详情有 `injected` 标签（memory/prompt/cast/format） | 新增一种 label `recall` + 字数；`docs/api.md` 同步记 |
| C15 | 版本号单一来源（§1） | 新增功能 → 下次 MINOR；**本轮纯文档不升** |
| C16 | 安全：仅本机 `/api/*`；不改密钥；游戏文本不入仓库 | KB 全部本地 `data*/`；新 API 挂现有 `/api/*` 本机分支；不把游戏原文写进本文档/仓库 |

---

## 8. 配置 / 文件 / 分期

### 8.1 配置（建议；全默认关 = 无感升级）

| 键 | 默认 | 说明 |
| --- | ---: | --- |
| `knowledge.enabled` | `false` | 世界书/人物卡 + 召回的总闸（**不含** `memory.ledger`，见下表）；false 时全链路不查 |
| `knowledge.recallTopK` | `5` | 本轮最多几条（**全局总量**，不是每库 5）；v0.23.6 调优前为 8 |
| `knowledge.recallMaxChars` | `800` | 召回块字数预算（独立于 memory）；v0.23.6 调优前为 1200 |
| `knowledge.minScore` | `0.5` | 低于阈值不插；v0.23.6 调优前为 0.35（太松：55/55 都插） |
| `knowledge.worldbook.enabled` | `false` | 公共世界书（scope=public） |
| `knowledge.private.enabled` | `false` | 私人人物卡（scope=private） |
| `knowledge.worldbookTables` | 白名单 | **默认 6 张逐名**：`tbsect` `tbtown` `tbnpcrace` `tbnpcpersonality` `tbnpcintimacy` `tbnpcrelationlabel`；`tbspace`(271k)/`tbitem`(959k)/`tbskill`(74k) 二期再评估，**不进默认**；未知表拒绝。**v0.23.6 起 recall 端排除 `tbnpcintimacy`/`tbnpcrelationlabel`（演出口径/称谓标签 = 噪声）** |
| `memory.ledger.enabled` | `false` | 记忆条目 ledger（scope=memory，见 §4.3） |

**两个开关互不相干（真值表）**：

| `knowledge.enabled` | `memory.ledger.enabled` | 行为 |
| --- | --- | --- |
| false | false | 现状，逐字节一致（A6） |
| true | false | 只召回 public/private（世界书/人物卡），ledger 不产出 |
| true | true | 三档召回 + 摘要后拆 ledger |
| false | true | ledger 照常产出（先攒），但不做 recall、不加任何 system 字 → prompt 仍逐字节一致 |

### 8.2 文件

- `data/kb/kb.sqlite`（索引+卡片，含 `kb_meta.fingerprint`）· `data/kb/changelog.jsonl`（**不再有 `meta.json`**）
- `data/npcs/<slug>/memory.jsonl` / `memory.db`
- 代码（分期建）：`src/knowledge/build.js`（读白名单 → kb）· `src/knowledge/recall.js`（query/score/filter）· 接到 `server.js` 的注入
- **游戏文本不入仓库**（同 game-editor §3.1.10）：都在 `data*/`，本机读
- 同步文档：`docs/configuration.md` 新键、`docs/api.md` 的 `recall` 日志、`AGENTS.md` §3 目录树 `src/knowledge/`

**实现改动点（若排期）**：`server.js` 加 `knowledgeText`（独立变量，**别写 memoryText**）→ 在 memory 注入前 `insertBeforeLastUser`；
`buildActorMessages` 增 `knowledgeText` 入参、`runActor` 用 `owner=bCard.slug`；`config.js` `defaults()` + `handlePutConfig` 白名单；
`summarizer.js` 摘要成功后拆 ledger（不改 prompt）；gameEditor 保存后 `kbInvalidate()`；日志 `injected` 加 `recall`。

### 8.3 分期（如果排期）

1. **P0 · 世界书最小闭环**：白名单 6 表 → `kb_entry`/`kb_alias`/`kb_fts` + `recall()` → 注入块（先 public only）
2. **P0 · 私人人物卡**：`tbnpcbasecfg` + `tbnpcaipersona` → `scope=private owner=slug`；**跨 NPC 泄露负例测试必须过**
3. **P1 · 接上 personal memory**：ledger（scope=memory）并进同一 `recall()`；同套打分
4. **P1 · 自更新**：fingerprint → diff → changelog → game editor 保存后失效
5. **P2 · 链接/UI**：`kb_link` 1-hop；游戏编辑器「知识库」浏览/搜索面板（条目数、fingerprint、日志）

---

## 9. 风险与默认取舍

- **隔离泄露**：忘 owner 过滤 = 别的 NPC 读到私设 → SQL 级过滤 + 跨 NPC 负例测试。
- **「都知道」被读成「全常驻」**：public 全塞 prompt 会挤爆 token → 始终 top-k + 800 字预算；无命中不插。
- **同名/别名歧义**：一名字命中多张卡 → 候选取全，按上下文选；先不强行消歧。
- **游戏更新改表**：列删/改类型/主键变 → 容错 + schema_version + warning，不崩。
- **长文本切卡**：`sectPrompt` 746 字、`attitudeByIntimacy` 几 KB → 每卡 ≤800 字（超长全文 + 注入截 400）；`speakStyle` 8000 字单摆（style，不检索）。
- **`propPlot` 1667 非空**（~1000 字/个）→ 不能整份常驻 → 拆多张 profile 卡参与检索。
- **别动优先级**：都是游戏设定层 → 不能越过 `外置设定 > 长期记忆 > 游戏设定`。
- **别用 LLM 更新设定**：会幻觉 → 确定性解析。
- **`node:sqlite` 较新 API（Active development）**：本机已测；升级 Electron/Node 要回归。
- **中文分词必须 trigram**（实测：默认 unicode61 0 命中；trigram 1 命中）；<3 字 `LIKE` 兜底。
- **`requestRewrite` 开关被意外点亮**（见 C10）→ 召回不写 `memoryText` 变量（`knowledgeText` 是独立变量；第13轮已把它作为对照传入重写）。

**已定默认（不再等拍板）**：P0 同时做 public + private（用户的三条要求都做）；起步白名单按 §8.1 六张表；默认预算 5 条 / 800 字 / `minScore` 0.5（0.23.6 调优；可后续调）。

---

## 10. 复核记录（16 轮，含 3 次独立复核）

### 第 1 轮：与现有契约/代码逐条对照（重读源码）

- **发现 4 个兼容性坑**（已在正文改完）：
  1. **召回不能写进 `memoryText`**：`server.js:1954` 的 `c.requestRewrite.enabled && (memoryText || promptsText)` 会被它点亮 →
     本来没有外置内容的轮次会平白触发 requestRewrite。→ 独立 `knowledgeText` 变量 + 单独 `insertBeforeLastUser`（C10）。
  2. **注入顺序反了**：`server.js:2094-2140` 是「后插的离 user 更近」（memory → prompts → cast → format）→
     知识块（游戏设定层）必须**先插**、在 memory 之前，否则读成高于长期记忆（C1 / §5.1）。
  3. **多 NPC 共演的 B 是独立组装**（server.js:1884-1906，`loadMemory(bCard.slug,800)`）→ 召回要传 `owner=bCard.slug`，
     否则 B 能看 A 的私设（C11）。
  4. **预算不能混**：`memory.injectMaxChars=5600`（≥5000+200，留 600 余量）→ 召回用**独立** `knowledge.recallMaxChars`，不改 `effectiveInjectChars`（§5.1）。
- 事实修正：前稿把 `tbaiprompttemplate` 233 条全当「worldbook」→ 收紧为 `rule.*`（第 3 轮又纠为逐 templateKey 白名单，见 §3.2）；
  前稿的 `data/worldbook.json`/`world_entity` → **统一 `data/kb/kb.sqlite` 的 `kb_entry`**（本文 4.2）；
  前稿 `memory.ledger.retrieval*` → 统一为 `knowledge.recall*`（8.1）。
- 复核通过与事实一致：`memory.md`/`lastSummaryLine`/`everyTurns` 等现状；405 表、三张主表数字与 `docs/game-editor.md` 一致；
  Node 24.21.0 + `node:sqlite` + FTS5 + trigram 已实测。

### 第 2 轮：需求覆盖 + 安全边界复核

- **「public=每个 NPC 都知道」不能写成「全量常驻」** → §0/§2 明确「允许检索 ≠ 一定给看 ≠ 常驻」。
- **链接扩展的泄露**：`kb_link` 从 public 经 1-hop 走到 private NPC 卡 = 把别人的私设带出来 → §4.2/§5.1 规定
  **扩展结果再过同一个 visibility filter**；新增负例测试。
- **`attitudeByIntimacy` 不能进 top-k**：按 tier 的演出指令，每轮必用 → §3.3 归 style 不检索；拿不到可靠 tier 就跳过不猜。
- **字段白名单**：`hiddenPersona` 等绝不能入 prompt；未知字段默认不读；别名只从允许字段派生。
- **「首轮不注入记忆」没变**：world/private 首轮可召回（不是记忆）；`scope=memory` 首轮空 → 自然无注入。
- **重复**：本轮 system 或已注入块里有的不重复插（§5 第 9 条），免得吃预算/自相矛盾。
- 补了验收 A1–A7 与 C1–C16 两条矩阵（前稿只有零散描述）。

### 第 3 轮：独立复核（子代理只读报告 22 条：5 高 / 12 中 / 5 低）→ 已全部回写

**5 条高（照字面实现会做错）**：

1. **摘要器输出契约**：现有 system prompt 末句是「只输出记忆正文。不要 JSON、代码块、解释或寒暄。」，且 text 走 `effectiveMemoryChars`
   → 超限重试 → `fitMemorySections` → `writeMemory` → 不能要求同一次摘要再输出 JSON。
   → §4.3 改 **v1 确定性拆条**：摘要成功后从新 `memory.md` 逐行拆条（`section`、`normalize(text)` hash 去重、默认 importance、`entityIds` 词典匹配）；
   **摘要 prompt 不改、5000 上限不改、不额外调用**；ledger 失败只记日志不影响水位；可选 v2 独立 LLM 抽取默认关。
2. **「`tbaiprompttemplate` 只有 `rule.*` 是知识」是错的**：实读 233 条 = hall 87 / chat 51 / field 18 / task 16 / relation 12 /
   director 12 / pet 12 / format 7 / state 6 / fresh 6 / fact 3 / rule 2 / `general_requirements` 1；`rule.chat_repeat_correction` 还是流程纠正。
   → §3.2 改**逐 templateKey 白名单**：v1 = `rule.worldview` + `general_requirements`（共 2 条），其余 231 条全排除；`relation.*` v1 不进。
3. **三档「同库同表」矛盾 + ledger 字段装不进 `kb_entry`** → 全篇统一「逻辑一视图、物理两库」：0.2 图改两库；4.1 补 memory 专属字段；
   4.4 补统一 `RecalledCard` 与**跨库 BM25 归一**、`recallTopK` 是全局总量。
4. **`catalog.fingerprint` 不含 patchStore 生效值 / 新表** → §6 改自算 `kbFingerprint`（生效值 + 新表 + schema_version）；
   游戏编辑器保存后**主动 `kbInvalidate()`**；A5 加「改 patch → 重建」用例。
5. **`init_sect_position_id` 不是门派**（是 `tbsectposition.id` 的宗门职位，无 sect_id），且**漏了 `propSect`（823 非空 → tbsect.id）**
   → §3.3/§4.2 补 `propSect → tbsect`；`init_sect_position_id` 改称「宗门职位」。

**中/低已回写（摘要）**：`knowledge.minScore` 门槛（否则中文子串每轮凑满 8 条）；跨库打分归一 / recallTopK 全局总量；recency 只作用于
`scope=memory` 并给 `kb_entry` 加 `updated_at/last_used_at/use_count`；两个开关真值表；默认 6 表逐名（大表二期）；query 的「本轮任务名」
改 `## 任务：X` 正则（`extractGameState` 没该字段）；`buildActorMessages` 增 `knowledgeText` 入参；去重看 rewrite 后文本；
alias ≥2 字、≤20 候选、内存缓存；`source.fields[]` 多字段 hash；连接常驻 + 800 字≈571 token 的上限；`5600` 算术改正；
`kb_meta` 是 fingerprint 唯一真源（删 `meta.json`）；状态枚举/`tbmemoriaentry` 别混叫；changelog 字段名；docs 同步。
- 复核结论：**22 条已全部回写，无剩余阻塞**；默认项已定（§9），不需要用户再拍板。

### 第 4 轮：无阻塞确认（独立复核，2026-12-26）→ 通过

- 再读修后文档：上一轮 5 条高危均已回写且对源码一致 —— 摘要器双输出 → v1 逐行拆条（不改 prompt、不增调用）；
  `tbaiprompttemplate` 逐 key 白名单 2 条（233 = 2 + 231）；三档物理两库 + `RecalledCard` + 跨库 BM25 归一；
  `kbFingerprint` 含 patchStore 生效值 + `kbInvalidate()`；`propSect → tbsect.id` / `init_sect_position_id → tbsectposition.id`。
- 抽查引用一致：`server.js` 1954 / 1953-1987 / 1884-1906 / 2094-2140 行号；`memory.injectMaxChars=5600`；7 个分区名；
  `extractGameState` 无任务名字段（`src/cast/plan.js` 的 `## 任务：` 正则存在）；`buildActorMessages` 现无 knowledge 入参。
- **结论：无阻塞，可进入实施。** 三条核心要求（公共知识 / 私人知识 / 个人记忆可回忆）都有落点与 SQL 级硬隔离；§9 默认已定。

### 第 5 轮：实施后最终复核（独立，2026-12-26）→ 通过

- 代码↔设计对齐：`src/knowledge/whitelist.js`（6 表 + 逐 key 2 条）、`source.js`（YooAsset 读表）、`build.js`
  （`data/kb/kb.sqlite`；4529 条 = public 76 / private 4453；links 4318；aliases 3598）、`recall.js`
  （别名 + FTS5 trigram → 0.5/0.25/0.25 → minScore 0.35 → topK 8 / 1200 字；owner 过滤）、
  `service.js`（`/api/knowledge/status|rebuild|search`）。
- 红线回归：`knowledgeText` 独立变量不写 `memoryText`；先插 memory block 之前；不传 `requestRewriter`；
  `buildActorMessages` 增 `knowledgeText`；`knowledge.enabled=false` 全链路短路。
- 实测：`node --check` 全过；`npm run build:backend` 423.2kb；`npm run test:knowledge` **14 项 PASS**（含假上游 E2E）；
  `npm run test:thinking-effort` **16 项 PASS** 无回归；`data_test/kb/kb.sqlite` 已构建 4529 条（fingerprint 61b3ac49…，2141ms）。
- **结论：实施后复核无阻塞，P0 可交付。**

### 第 6 轮：完整代码复核（2026-12-26）→ 发现并修掉 5 个真 bug

1. **fingerprint 不含 `kb_link` 拓扑** → 只改 `tbsect.master_npc_id`（不在 source.fields）时指纹不变、不重建。→ 指纹加 link 三元组哈希。
2. **retired 旧条目每轮重复 `removed++`** → 差量计数不幂等。→ `p.status==='retired'` 不再计数仍保留；revived 当 changed。
3. **`knowledge.worldbookTables` 配置没有生效**（build 固定用 DEFAULT）→ service.rebuild 传入 build，build 按 allowed 过滤（全量表仍读，private 的 race/personality/sect 名称映射不能断）。
4. **`node:sqlite` 顶层静态 import** 会让声明支持 Node>=20 的环境加载 server 就崩 → 新增 `src/knowledge/sqlite.js` 延迟 `createRequire('node:sqlite')`；`npm run build:backend` 后 CJS 仍可加载。
5. **`patchedZh` 用 `!== undefined` 判断**会把 patch 里的 null 变成字符串 'null' → 改 `typeof === 'string'`。

另按独立复核（20 条报告）补修：LIKE 兜底改为按词拆（原 query 带 `\n` 整串恒 0 命中）；`writeDb` 改 `.bak` 原子换库；
`readOldRows/readKnowledgeMeta` try/finally 关连接（防 Windows 占锁）；`recall` 的 `{error}` 进 warnings；`minScore:null` 不再被 `Number()`→0；
alias 命中按长度排序且 ≤20 候选；changelog 无变化不写；`service.invalidate()` 置 `dirty` 并在 status 回 `stale`；PUT 接受 `worldbookTables`；
`public/app.js` 的 `originLabel` 补 `recall: 知识回忆` + CSS。**未修（非阻塞）**：自动 fingerprint 比较/懒重建仍只有 dirty 标记；
同步 rebuild 会阻塞 event loop（数据量 ~2s，需异步化）；「已给设定去重」未实现；`memoryBoost` 等 P1 ledger 项未做。

### 第 7 轮：回归复测（2026-12-26）→ 通过

- `npm run test:knowledge` **14 项 PASS**（新增第 14 项：worldbookTables=tbsect→12 条 active public、retired 不重复计数、无目录 ok:false）；
- `npm run test:thinking-effort` 16 项 PASS；`npm run test:game-editor` ALL PASS；`node --check` 全过；`npm run build:backend` 423.2kb 可 require；
- 重 build `data_test/kb/kb.sqlite`：4529 条，fingerprint `61b3ac49…`（含 link 后的新指纹），`added 0`。

### 第 8 轮：管理页 UI 复核（2026-12-26）→ 通过

- 用户反馈「界面看不到变化 / 测试结果看不懂 / 排版一团糟」→ 管理页「记忆与提示词」tab 加「游戏设定知识库」完整卡片：
  `.switch` 总开关、两条范围勾选、`<details>` 高级设置（3 个数字）、状态条（绿/黄点）、重建/保存、测试检索结果卡（显示标题 · 相关度 · 字数 · 预览 · id）。
- `recall.js` 的 `items` 增带 `title` + `preview`（search API 出人类可读结果，不再只给 `0.7 world:sect:2 200 字`）；
  `app.js` 重写状态文案（`已建 4,529 条：世界书 76 条 · 人物卡 4,453 条`，去掉 `指纹/链接` 等看不懂的词）、空失败文案。
- 浏览器实测（browser skill）：reload 后 0 console error；切「记忆与提示词」见新卡片；搜索「焚天宗」→ 命中 1 条：
  **焚天宗 · 相关度 0.7 · 200 字** + 预览 + `world:sect:2`；三开关可保存并回显（data_test）。
- `node --check public/app.js` 通过；`npm run test:knowledge` 14 PASS。

### 第 9 轮：UI 改后回归复核（2026-12-26）→ 通过

- `node --check public/app.js`；`npm run test:knowledge` 14 PASS；`test:thinking-effort` 16 PASS；`test:game-editor` ALL PASS；`npm run build:backend`；`npm run dist:win` 出 0.23.2。
- 浏览器 reload 后新卡片实际渲染：绿点「已建 4,529 条：世界书 76 条 · 人物卡 4,453 条」；搜「焚天宗」→ 结果卡「焚天宗 · 相关度 0.7 · 200 字」+ 预览 + `world:sect:2`；0 console error。
- **结论：UI 改后无阻塞，0.23.2 可交付。**

### 第 10 轮：横向撑满修复复核（0.23.3，2026-12-26）→ 通过

- 用户截图：知识库卡片右侧大片空白 → 根因 `.kb-card { max-width: 980px }` 卡死宽屏。已改 `width: 100%`（与其它 `.card` 同宽）。
- 浏览器实测（1064 视口）：`kb-card` 宽 1013 = 上一张 card 1013；pane 1064；scrollWidth 1064 无横向溢出（改前被封 980）。
- `node --check public/app.js`；`test:knowledge` 14 PASS；build:backend；`dist:win` → 0.23.3。
- **结论：0.23.3 可交付。**

### 第 11 轮：检索「赤瑶」查无结果复核（0.23.4，2026-12-26）→ 已修

- 数据实查：KB 里没有「赤瑶」。`tbnpcbasecfg` 的 NPC 名是 **赤遥**（遥，owner=赤遥，有 profile/background 2 张 private 卡）；`tbquest.taskGroup` 的「筑基-寻找赤瑶（10min）」是游戏原文的错字（瑶，21 处）。
- 第二个原因：`/api/knowledge/search` 的测试检索原来不带 slug（owner=空）→ 只搜得到公共世界书，**永远看不到私人人物卡**。
- 修复：测试检索框加 **「NPC 名（可选）」**输入；server 在没填 slug 且公共无命中时，把搜索词当 NPC 名试一次（仅本机管理页，不影响对话路径 owner 过滤）；空结果文案补「注意同音字，例如 赤遥 不是 赤瑶」。
- 实测：`q=赤遥` 无 slug → 命中 `npc:191401:profile`（0.65）+ `npc:191401:background`（0.525）；`q=赤瑶` → 空+提示；浏览器 0 console error。
- **结论：0.23.4 可交付。**

### 第 12 轮：历史记录回放（2026-12-26，只读）→ 效果与噪声

- 样本：`releases/data/logs/details/2026-12-24.jsonl` + `2026-12-25.jsonl` 的 **55 条 NPC 请求**；
  逐条 `extractGameState(system) → buildRecallQuery → recallKnowledge(slug)`，与「当时的真实请求（无知识块）→ 实际回复」对照。
- 全量：**55/55 有命中**（默认 minScore 0.35 太松）；**15 条**有原 system/历史里没有的新内容，**40 条**只是重复已给设定（0 差别）。
- 10 条对照表（详见回复）：有新增的（兔娘 profile ×3、`world:intimacy:0 陌生` 等）和没新增的（寒玥/梅青禾等）都在；
  噪声明显（`world:intimacy:0 陌生` 与已亲密剧情相悖；`world:sect:8 九劫雷狱` 乱入）→ **待做「本轮已有去重 / 门槛调优」**。
- 结论：机制能工作（能多知道设定），但**当前默认还偏噪**，不要把 15/55 当稳定收益。不进代码。

### 第 13 轮：请求重写顺序修正（0.23.5，2026-12-26）→ 通过

- 用户指出「理论上应先加入知识库、再触发请求重写」：原实现是 rewrite 在 recall 之前、且 `knowledgeText` 不传给 `requestRewriter`（旧 §5.1/C10 的保守写法）→ 确认应在 **step 1.5 先召回 knowledgeText → 再 rewrite**。
- 改动：`server.js` 把知识召回提前到 `requestRewrite.enabled` 之前；trigger 条件扩为 `(memoryText || promptsText || knowledgeText)`；`requestRewriter.rewrite({...knowledgeText})` 新入参；
  `requestRewrite.js` SYSTEM_PROMPT 加「【游戏设定知识库（来自游戏源文件，供核对）】」说明、user 内容加该节、`CACHE_VERSION 3→4`、cache key 加 `knowledgeHash`。
  （仍不写 memoryText、不改变优先级：知识块同源、不是外置设定；rewrite 后注入顺序仍是 知识→记忆→提示词→共演→格式。）
- 验证：`RequestRewriter` 假 fetch 捕获请求，`messages[1].content` 含「游戏设定知识库」+ 知识正文；`node --check` / 既有回归全过。
- **结论：0.23.5 可交付。**

### 第 14 轮：知识库召回调优（0.23.6，2026-12-26）→ 通过

- 用 55 条历史回放定位噪声：原默认 55/55 命中、总 11801 字（均 214.6/条）→ 真正新信息 15 条里多数是 `world:intimacy:0 陌生` 等通用口吻/相悖噪声。
- 调优（`src/knowledge/recall.js`）：① 排除 `world.intimacy` / `world.relationlabel`（演出口径/称谓标签，非知识）与 `npc.style`；② 新增 `contextText` 去重（本轮 system+memory+prompt 已有文本 → 跳过；norm 去 HTML/标点）；③ FTS 纯词法碎片命中，必须 title 命中 query 才留；④ alias 命中就跳过 FTS/LIKE；⑤ alias 索引按 db mtime 内存缓存 + LIKE prepared 复用；⑥ 默认收紧 `recallTopK 8→5` / `recallMaxChars 1200→800` / `minScore .35→.5`。
- 复测 55 条：**命中 55→3**（只剩 3 条兔娘人物卡：0.65、68 字），**注入总量 11801→204 字**；平均 recall **9.36→5.7ms**。
- 回归：`test:knowledge` 14、`test:thinking-effort` 16、`build:backend`/`node --check` OK。
- **结论：0.23.6 可交付。**

### 第 15 轮：0.23.6 调优后独立复核（2026-12-26）→ 5 处已修（→ 0.23.7）

- 独立复核结论：无阻塞；3 中 4 低全部处理：
  1. `normalizeKnowledge` 在 `ConfigStore.update()` 里也会跑 → 用户设回 `8/1200/.35` 被立刻改回 5/. 修：加一次性 `defaultsVersion:2` 标记、只在构造时迁移、update 不再调用；
  2. `contextText` 取的是 rewrite 前 `info.system` → 开重写时原文被删仍当“已给”→ 去重误删。修：rewrite 后（2.5）按最终 `body.messages` 重算 context 再召回；
  3. 共演 B 的 context 只传 bMemory（且 bPrompt 晚读）→ 改先读 bPrompt，context 含 memory/world/rendered/global/prompt；
  4. alias 命中在 context 去重之前就跳过 FTS → 把 context 去重前移到候选构建，去重后没存活候选仍可跑 FTS；
  5. context 去重只用前 80 字 → 比完整 norm text；另修 app.js 回填/保存的旧默认与 minScore 空值→0、补 relationlabel/npc.style 断言。
- 相关小修：`recall.js` 头注释默认值 5/800/.5、aliasIndexCache 加 size 比较。
- 复核：`node --check`、`test:knowledge` 14、`test:thinking-effort` 16 PASS。

### 第 16 轮：调优后回归复测（2026-12-26）→ 通过

- 同一 55 条历史回放复测：命中 3/55、注入 204 字、avg 5.5ms（热态 1.5ms）与第14轮一致；无新增噪声；
- `test:knowledge` 14 PASS、`test:thinking-effort` 16 PASS、`node --check`、`build:backend` 全过；
- **结论：0.23.7 调优复核通过，可交付。**
---

## 11. 为什么自建（调研摘要，2026-12-25）

- **主流 agent 记忆层**：Mem0（mem0ai，Apache-2.0，~69.5k★；8 个 runtime deps、向量库、2026 起开源 SDK 移除 graph）、
  Zep / Graphiti（要 Neo4j/FalkorDB）、Letta（要换 agent runtime）、Memobase / memU（Docker+PG+Redis/Python 框架）
  → **全部撞本仓库红线**（零依赖、单进程、无守护）→ 只能借数据模型。
- **轻型本地可抄**：Anthropic 官方 memory MCP server（entity/relation/observation JSONL 知识图谱）；anamnesql（单 SQLite 时序 KG、零运行时依赖、证据回链）；
  Basic Memory（Markdown + wikilink）；SillyTavern World Info（keyword 触发 + recursion + budget）；FlashLore（lore 图 + 经历图）；
  Generative Agents（recency + importance + relevance）；MemoryBank（Ebbinghaus 遗忘）。
- **结论**：自建「卡片库 + `node:sqlite` FTS5 + 别名索引 + entity link」。无 embedding、无外部服务。

### 来源

- Mem0 对比：<https://dawnloop.ai/blog/mem0-vs-zep-vs-letta> · <https://agentscamp.com/guides/comparisons/mem0-vs-zep-vs-letta>；<https://github.com/mem0ai/mem0>
- Graphiti：<https://github.com/getzep/graphiti>；Letta：<https://github.com/letta-ai/letta>
- Anthropic memory MCP server：<https://github.com/modelcontextprotocol/servers/blob/main/src/memory/README.md>
- anamnesql：<https://github.com/jd1378/anamnesql>；Basic Memory：<https://github.com/basicmachines-co/basic-memory>
- SillyTavern World Info：<https://docs.sillytavern.app/usage/worldinfo.md>
- FlashLore：<https://doi.org/10.1109/cog67430.2026.11778698>；Generative Agents：<https://arxiv.org/abs/2304.03442>；MemoryBank：<https://arxiv.org/abs/2305.10250>；MemoryRepository：<https://doi.org/10.1109/access.2024.3393485>
- 本仓库：`src/memory/store.js`·`summarizer.js`·`inject.js`、`src/config.js`、`src/server.js`、`src/gameEditor/catalog.js`·`promptLabels.js`·`index.js`、`docs/memory-rules.md`·`configuration.md`·`game-editor.md`·`contributing.md`
