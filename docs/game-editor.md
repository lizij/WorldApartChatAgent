# 《不问凡尘》游戏编辑器 设计文档

> 产品名称：**游戏编辑器**（本文件为长期设计文档）
> 文档日期：2026-12-24 · 状态：**已实现（v1）**
> 来源对象：Steam 工坊条目 `4209920/3808285511` 的 `WorldApart.AI.Editor.exe` 0.4.7（经典版）
>
> **第一版（v1）范围：世界设定 + 人物设定 两类游戏设定的编辑**；后续版本再把 `游戏编辑器` 扩展到其他设定类。
> 命名：**「人物」** 对应旧版编辑器的「人物」；**「世界」** 对应旧版编辑器的「全局提示词」
> （避开本项目现有 `prompts.global` 的「全局提示词」命名冲突）。
> 复核：本文档已按 §7 的流程复核 3 轮（游戏目录 / 旧编辑器目录 / 当前工程文件 + 脱敏）。
> 2027-01-02 新增第 4 个子 tab「视频管理」（只读）：见 [video-manager.md](video-manager.md)。

## 0. 产品定位与结论摘要

**游戏编辑器**：给《不问凡尘》玩家改游戏设定的桌面工具（本项目管理页内第 6 个 tab）。
**第一版（v1）提供两类设定编辑：世界设定（旧版「全局提示词」）、人物设定（旧版「人物」）**；
设计上可按同一框架扩展其他设定类。本版不包含请求工作台/代理/世界书等。

**可行性结论：可行，而且不需要逆向旧 exe。**

旧编辑器改人物其实只有一件事：往游戏自带的 `local.ai-timeout` Mod 里写 4 张 Luban 表的
`*.patch.json`（稀疏 upsert）。游戏每次启动都会加载这些补丁，跟版本检查无关。
它翻脸的原因是：exe 里**内嵌了一份 0.64.7594682 的整库目录**（1706 个人物 + 23 个提示词模板）
和版本指纹；游戏更新后 `global-metadata.dat` 的 SHA-256 对不上，
它就提示「游戏版本不匹配，未写入文件。」。**已写过**的补丁不在它的管辖内，所以还在生效。

当前游戏（Steam build 27613939）的 Luban 表可以直接从安装目录的 YooAsset 包里读出来，
作为新的「原版基线」：**tbnpcbasecfg 1743 行 / tbnpcaipersona 1159 行 / tbaiprompttemplate 233 条模板**。
建议在现有管理页加第 6 个「游戏编辑器」tab（v1 内分「人物设定」「世界设定」两页，简称「人物」「世界」），后端新增 `src/gameEditor/`：
现场解析当前游戏数据 → 读出已有补丁 → 逐字段 diff → 编辑 → 校验 → 备份 → 原子写入。
不需要旧目录、不用第三方库、不改存档。

---

## 1. 旧编辑器怎么工作（现场调查）

### 1.1 它的身份与落点

- 位置：`steamapps\workshop\content\4209920\3808285511\WorldApart.AI.Editor.exe`（0.4.7，随目录带
  `Classic-README.md`、`web\` 前端、WebView2 DLL）。
- 同目录还有新版的 `LingShu.exe`（灵枢）；README 里同样写明「内置人物目录与立绘来自本机游戏
  0.64.7594682」——**两套编辑器都是 0.64 的旧目录**，都不能改当前游戏。
- `Classic-README.md` 写的适配版本是 **0.64.7594682（Steam build 27276721）**，当前 appmanifest 的
  `buildid` 是 **27613939**、`LastUpdated`=1798036389（2026-12-23 22:33），确实更新过。

### 1.2 它到底写了什么

全部落在用户目录（**不在游戏安装目录**）：

```
%USERPROFILE%\AppData\LocalLow\Nuverse\WorldApart\Mods\local.ai-timeout\
├─ mod.json                             # schemaVersion 5 / modId local.ai-timeout / priority 0 / units []
├─ tables\tbconstants.patch.json        # {table, keyFields:["initialSpaceId"], upsert:[{initialSpaceId:100, CHAT_API_TIMEOUT_SECONDS:180}]}
├─ tables\tbnpcaipersona.patch.json     # 按 npcId：说话风格 / 态度阶段 / 开关…
├─ tables\tbnpcbasecfg.patch.json       # 按 id：propPlot（背景）等
├─ tables\tbaiprompttemplate.patch.json # 按 templateKey：旧版「全局提示词」/ 新版「世界」模板
└─ editor-backups\<yyyyMMdd-HHmmss-fff>\   # 每次保存前的全量备份（mod.json + tables/ + transaction.json）
```

patch 文件格式（旧编辑器与现行游戏都认）：

```json
{ "table": "tbnpcaipersona", "keyFields": ["npcId"],
  "upsert": [ { "npcId": 100131, "speakStyle": {"zh-Hans": "…", "zh-Hant": "…", "en-US": "…"} } ] }
```

- `upsert` 是**稀疏覆盖**：每行只带要改的字段/语言；按 `keyFields` 与当前表行合并。
- 还有两个注册表开关（`HKCU\Software\Nuverse\WorldApart`，REG_BINARY，换行分隔的
  UTF-8 列表）：`MOD_ENABLED_ENTRIES_V2_h2913630511` 里要有 `local.ai-timeout:tables`；
  `MOD_DISABLED_PACKAGES_V1_h2297876066` 里不能有它。
  本机的 `MOD_ENABLED_ENTRIES_V2…` 里确实有 `local.ai-timeout:tables`，disabled 列表为空 → **补丁还在启用**。
- `editor-backups` 现有 **50** 个目录，最新 `20261021-005006-763-0b57db`；
  每个 `transaction.json` 记了变动前的 `PrefsBase64`（启用项原值）、`FilesExisted`，用于回滚。

### 1.3 旧编辑器开放的字段（复刻范围）

从 exe 的界面字符串可读到的字段白名单：

| 表 | 字段 | 备注 |
| --- | --- | --- |
| `tbnpcaipersona` | `speakStyle` | 3 语言，最大 8000 字 |
| `tbnpcaipersona` | `hiddenPersona` / `hiddenTrigger` / `overDrive` | 标「实验」；不改开关，只是文字 |
| `tbnpcaipersona` | `usePersonalIntimacyAttitude` | 布尔开关 |
| `tbnpcaipersona` | `attitudeByIntimacy:-1,0,1,2,3,4,5` | 旧目录里压平为 `attitudeByIntimacy:<tier>`；表里实际是 `[[tier,{lang…}],…]` |
| `tbnpcaipersona` | `daoCompanionAttitudeByIntimacy:4,5` | 同上，道侣阶段 |
| `tbnpcbasecfg` | `propPlot` | 只有背景（「仅背景」人物唯一可改的） |
| `tbaiprompttemplate` | `templateText` | 23 个旧版「全局提示词」模板（新版叫「世界」），3 语言，最大 24000 字（`AINPC_PROMPT_MAX_CHARS`） |
| `tbconstants` | `CHAT_API_TIMEOUT_SECONDS` | 回复等待 30–1800 秒 |

校验规则（exe 字符串）：模板中的 `\{[A-Z][A-Z_0-9]*\}` 占位变量**必须保留**（少一个就拦截保存）；
`timeout` 必须 30–1800 的整数；`usePersonalIntimacyAttitude` 只接受 true/false。

### 1.4 为什么现在提示「游戏版本不支持」

exe 里内嵌了一份 `catalog` JSON（约 4.1 MB），开头是：

```json
{"MetadataHash":"5c9bc2b62bd398eddad0739c2519c0e8b265e7955b6e3aeaa90f09e505e0ef1b",
 "Version":"0.64.7594682",
 "Npcs":[ …1706 条… ], "Prompts":[ …23 条… ],
 "ImportVersions":{"f912…":"0.35.7370692", "b500…":"0.38.7394395", "bec4…":"0.55.7502726",
                    "b816…":"0.59.7546613", "5149…":"0.60.7568465"},
 "CompatibleVersions":{}}
```

- 编辑器用 `SHA256.ComputeHash` 读 `WorldApart_Data\il2cpp_data\Metadata\global-metadata.dat` 的指纹，
  与 `MetadataHash` 对照。**当前该文件的 SHA-256 = `d21a6604a418b013143b46ed5df1c82081599cb8a8ffe8a11cda7ee86664ffd7`**，
  既不是 `5c9b…`，也不在 `ImportVersions` 的 5 个旧值里。
- 它的报错原文：「游戏版本不匹配，未写入文件。」「游戏目录或版本不匹配，请在“安装与备份”中检查。」
  UI 状态是「需要选择匹配版本的游戏 / 版本匹配 · <版本>」。
- `ImportVersions` 只用于**旧预设/人物方案的导入**（旧版 `Preset` 里的 `MetadataHash` 就是这张表：
  手头旧 `世界书-AI预设.json` 的 `MetadataHash` 是 `b500…` → 0.38.7394395）。
- **不要走「改旧 exe 里的哈希让它过」这条路**：它的整份 catalog 是 0.64 的快照（1706 人物 / 23 模板），
  即使骗过校验，也看不到当前的 1743 人物 / 233 模板，还会继续脱节。

### 1.5 为什么旧改动还在

- 补丁文件仍在原处（`local.ai-timeout`，mtime 2026-10-21 00:50:06），**注册表启用项也还在**。
- 游戏加载这些文件走的是 `Game.Mod.ModTablePatch` 那一套，和 exe 的版本检查无关 → 旧改动照常生效。
- 当前磁盘上的旧改动（也是「已自定义」状态）：

| 补丁 | 内容 |
| --- | --- |
| `tbnpcbasecfg.patch.json` | 4 行：`100111`、`100121`、`190102`、`100131` 的 `propPlot`（实际只有 `zh-Hans` 与当前原版不同） |
| `tbnpcaipersona.patch.json` | 2 行：`190102` `usePersonalIntimacyAttitude:true`；`100131` 的 `speakStyle` + `attitudeByIntimacy` |
| `tbaiprompttemplate.patch.json` | 6 个 key：`general_requirements`、`task.chat`、`task.topic`、`rule.worldview`、`state.chat_boundary`、`state.chat_relation_actions` |
| `tbconstants.patch.json` | `CHAT_API_TIMEOUT_SECONDS: 180`（`initialSpaceId:100`） |

对照截图里带「已自定义」徽标的 纪澜之 100111 / 纪小蝶 100121，和这份补丁吻合。

> 旧编辑器自己的资料库 `%LOCALAPPDATA%\WorldApart.AI.Editor\studio.json`（+`.bak`）还在：
> 当前 `studio.json` 是空壳（Plans/Entries 空），但 `.bak`（35,988 B）里还留着 1 个旧方案
> （NpcId 100131，37 个 Values，MetadataHash 还是 0.35 的 f912…）。**这是可选迁移源，不必须。**

---

## 2. 当前游戏数据盘点（新「原版」基线）

### 2.1 表数据在哪

Luban 表不在 `data.unity3d` 里（全文搜 `tbnpcaipersona` 找不到），在 **YooAsset 的 DefaultPackage** 里：

```
WorldApart_Data\StreamingAssets\yoo\DefaultPackage\DefaultPackage_1.0.json   ← 明文 manifest
  AssetList: {AssetPath:"Assets/Luban/Data/tbnpcaipersona.json", BundleID:6}
  BundleList[6]: {BundleName:"defaultpackage_assets_luban_data.bundle",
                  FileHash:"5958bb48a45ad9209f0d4193d1e8c2f2", FileSize:33389310, Encrypted:true}
  → 实际文件 <...>\DefaultPackage\5958bb48a45ad9209f0d4193d1e8c2f2.bundle
```

该 bundle 文件头 24 字节是 YooAsset 自己的包壳，然后才是标准 UnityFS：

```
A1BNDLHP | 02 00 00 00 | 18 00 00 00 | e6 7a fd 01 | 00 00 00 00   （共 24 字节）
UnityFS\0 | ver 8 | "5.x.x" | "2022.3.43f1" | … | flags 0x243 → 块压缩 = LZ4HC(3)
  compressedBlocksInfoSize = 8515, uncompressedBlocksInfoSize = 21661
```

- 实测：**795 个对象 = 794 个 TextAsset + 1 个 AssetBundle**。每张表有 `.json`（文本）和 `.bytes`
  两个同名 TextAsset；**用 .json 那份直接 `JSON.parse` 即可**（没有压缩/加密，文本 UTF-8）。
- 设计前验证用 UnityPy 1.25.4 读取成功（`UnityPy.load(去掉前 24 字节的 bundle)`）；
  仓库实现不应引入依赖，见 §3.2 的零依赖解析方案。

### 2.2 当前 vs 旧内嵌目录（差异，全部已实测）

| 表 | 旧 catalog（0.64.7594682） | 当前游戏（2026-12-24） | 差 |
| --- | ---: | ---: | --- |
| `tbnpcbasecfg` | 1706 个 Id | **1743** 行 × 59 列 | 新增 86 个 id，消失 49 个，交集 1657 |
| `tbnpcaipersona` | 1157 人有记录（`BackgroundOnly=false`） | **1159** 行 | +2；1159 行全部在 base 中，584 个仅背景 |
| `tbaiprompttemplate` | **23** 个 templateKey | **233** 个 templateKey | 新增 210，旧 23 个全在、无缺失 |
| `tbconstants.ainpc` | 无（旧目录没有） | 1 行 × **20** 个新常量 | 全是 `AINPC_*` |
| `tbconstants` | 只用到 `CHAT_API_TIMEOUT_SECONDS` | 485 个常量，该键仍在，默认 30 | 兼容 |

- **旧编辑器所有可编辑列在当前表里都还在**（`propPlot`、`speakStyle`、`hiddenPersona`、`hiddenTrigger`、
  `overDrive`、`usePersonalIntimacyAttitude`、`attitudeByIntimacy`、`daoCompanionAttitudeByIntimacy`、
  `templateText`、`CHAT_API_TIMEOUT_SECONDS`）——老补丁能被继续吃下，新编辑器也有基线可对。
- 当前 `tbnpcaipersona` 的列（9）：`npcId, speakStyle, hiddenPersona, hiddenTrigger, overDrive,
  usePersonalIntimacyAttitude, attitudeByIntimacy, daoCompanionAttitudeByIntimacy, daoCompanionGreeting`。
  **多了 `daoCompanionGreeting`**（3 语言字典，2 行非空）——旧目录没有，这次必须补上。
- 当前数值分布：`attitudeByIntimacy` 有 157 行（旧 156）、`daoCompanionAttitudeByIntimacy` 8 行（旧 5）、
  `usePersonalIntimacyAttitude` true 18 行、`hiddenPersona` 非空 2、`hiddenTrigger` 1、`overDrive` 3。
  形状是 `[[tier, {zh-Hans,zh-Hant,en-US}], …]`（不是旧 catalog 的压平 `…:0` 形式）。
- 新 210 个模板按前缀：`hall.*` 87、`chat.*` 51、`field.*` 18、`task.*` 13、`director.*` 12、
  `pet.*` 12、`fresh.*` 6、`format.*` 4、`state.*` 4、`fact.*` 3。多为群聊/家宴/擂台等新玩法。
- `tbconstants.ainpc`：`AINPC_PROMPT_MAX_CHARS=24000`（旧编辑器的 24000 上限）、
  `AINPC_PROMPT_MEMORY_MAX_CHARS=2000`、`AINPC_CUSTOM_MAX_TOKENS=4000` 等 20 项。
- 改动规模：`tbnpcbasecfg` 有 59 列（旧目录只有 `propPlot` 是「可编辑」的；别的新增列可不碰）。

---

## 3. 可行性评估

| 维度 | 判断 | 依据 |
| --- | --- | --- |
| 机制是否还能用 | ✅ 高 | 补丁是纯 JSON 文件；注册表启用项还在、旧补丁确实仍被游戏读（§1.5）；表列未破坏旧字段 |
| 数据能不能拿到 | ✅ 高 | 已从 YooAsset 包实读出 794 TextAsset，3 张目标表可完整 parse（§2.1） |
| 版本门能不能绕过 | ✅ 不需要绕 | 不走旧 exe 的 `MetadataHash` 校验；自己从当前游戏数据生成基线 |
| 工作量 | 中 | 难点在 UnityFS+LZ4 解码（~300 行）与 UI；不涉及注入/反汇编 |
| 长期可维护 | ⚠️ 中 | 游戏每次更新都可能改表列/表名/包结构 → 自动解析 + 清晰报错，不能写死任何旧目录数字 |

**结论：技术上完全可行，建议作为独立功能（MINOR）排期做。**
**不要做**的路径：改旧 exe 的哈希 / 继续用旧目录（0.64 的 1706/23 已与当前 1743/233 对不上）；
直接手改 JSON（没有原版基线、没有 diff、无法回滚）。灵枢（LingShu）同样绑 0.64，不解决。

### 3.1 已确认的「坑」（设计必须吸收）

1. **「原版」必须取当前游戏数据**。旧 catalog 的 1706 已过时；拿它当原版会把新字段/新人都看成空。
   同时要保留「旧补丁里被删掉的 49 个 id」：当前表查无此 id → UI 显示「已失效的旧补丁」，允许清理。
2. **`attitudeByIntimacy` 的形态**：表里是 `[[tier, {lang…}], …]`，不是按 tier 的平铺字段。
   编辑某一段后要按原数组顺序写回整段数组（保持原元素不变，只改文字）。
3. **换行符原样保留**：旧 `rule.worldview` 是 `\r\n`，而当前表原文可能是 `\n`；
   diff 展示可以归一，**保存时必须逐字复制用户值**，别先 trim/替换。
4. **未知字段/语言不得丢**：patch 里可能连着旧工具留下的未识别字段；读取后要无损写回（透传）。
5. **空值语义**：`attitudeByIntimacy` 为空数组 → 该 NPC 没有该阶段（不要补空字符串造字段）。
6. **旧 `tbnpcbasecfg` patch 的 `propPlot` 只有 zh-Hans 不同**（另两种语言等于原版）——
   比较时按语言分别判「已自定义」。
7. **写补丁前必须确认游戏没在运行**（旧错误文案：「请先完整退出《不问凡尘》，再保存或禁用」）；
   但**不能杀进程**（AGENTS.md §7.1 红线），只能检查并拒绝，让用户自己关窗口。
8. **旧补丁/其他工具冲突**：写前比较文件 mtime/内容指纹；若变了→中止并提示重新读取（旧编辑器也是这么做的）。
9. **`data_test/` 隔离**：编辑器改的是游戏外部 `%USERPROFILE%` 下的真实 Mod 目录；
   测试必须把它指向临时目录（例如环境变量覆盖），不能真写用户游戏补丁。
10. **版权**：游戏文本来自本机游戏数据，**不入库、不外发**，只在本机读；导出的预设也留给用户自己。

### 3.2 可用数据（只读验证）——供实现参考

```text
tbnpcbasecfg.json 大小 17,997,588 字；tbnpcaipersona.json 1,984,593 字；tbaiprompttemplate.json 164,560 字
当前 global-metadata.dat: 42,936,312 B，SHA-256 d21a6604a418b013143b46ed5df1c82081599cb8a8ffe8a11cda7ee86664ffd7
（若用版本）：appmanifest buildid 27613939；旧 0.64.7594682 对应 27276721
bundle FileHash 5958bb48a45ad9209f0d4193d1e8c2f2、文件大小 33389310、压缩块信息 8515/21661、对象 795
```

---

## 4. 推荐实现方案

### 4.1 总体形态

不新建进程、不复刻旧 exe 的 WebView2。**挂在现有管理页里加第 6 个 tab「游戏编辑器」**
（v1 内分「人物设定」「世界设定」两页）。`public/index.html` 原有 5 个 tab 的 `data-tab` 体系
（已加第 6 个按钮 + `section#tab-editor`）；`public/app.js` 的 `TAB_NAMES` 从页面 `.tab` 元素动态
收集；`activateTab` 已补 `editor` 分支 `geOnShow()`（§7 第 2 轮复核确认）。后端仍然用现有的
`node:http` 手写路由（`src/server.js` 的 `/api/*` 分支，本机限定）——不引任何依赖、不新开端口。

**命名约定（避免与现有 `prompts.global` 的「全局提示词」重叠，必须照此做）**：tab 内两个
子页叫 **「人物设定」**（简称「人物」，对应旧版「人物」）和 **「世界设定」**（简称「世界」，
对应旧版「全局提示词」）。新版 UI 文案、接口路径、文档一律不把该页叫「全局提示词」；
提到旧编辑器原名时写成「旧版「全局提示词」（新版「世界」）」。接口路径用
`/api/game-editor/world`，模块内导航用 `world`。

实际实现（v1）：

```
src/gameEditor/
├─ lz4.js          LZ4 block 解码（UnityFS block，无第三方依赖）
├─ unityFs.js      UnityFS 头 + LZ4HC 块 + SerializedFile v22 → TextAsset
├─ catalog.js      DefaultPackage manifest → bundle → 当前原版基线（counts / fingerprint）
├─ patchStore.js   local.ai-timeout 的 4 个 patch 读 / 写 / 备份 / 原子写
└─ index.js        createGameEditorService：status / npcs / world / save / preview / backups
```

配置（`data/config.json`，新增一小节）：

```json
"gameEditor": { "gameRoot": "" }
```

`gameRoot` 为空时**不自动探测**（按要求：不直接读取、不提供文本输入框）。管理页「游戏编辑器」左栏的
**「选择游戏目录…」** 按钮 → Electron 原生目录选择器（`dialog.showOpenDialog` via `ipcMain.handle
'wfc:pick-directory'` + `electron/preload.cjs` 的 `contextBridge` 暴露 `window.wfc.pickDirectory`）→
选中后 `PUT /api/game-editor/config` 写 config。普通浏览器（无 Electron）退回隐藏
`<input type=file webkitdirectory>`（取不到绝对路径时提示用桌面窗口）。测试用环境变量
`WFC_GAME_EDITOR_GAME_ROOT` / `WFC_GAME_EDITOR_MOD_DIR` 可覆盖（后者绝不写真实 Mod 目录）。
catalog 只在内存缓存（按 root）；正式档与测试档 `data*/` 各自独立。

### 4.2 数据流（核心算法）

1. **读基线**（一次，缓存）
   - 读 `DefaultPackage_1.0.json`：从 `AssetList` 找 `Assets/Luban/Data/tbnpcaipersona.json` →
     `BundleID`；从 `BundleList[BundleID].FileHash` 拼出 `<DefaultPackage>\<FileHash>.bundle`。
   - 读 bundle：前 24 字节 `A1BNDLHP`（magic 8 + version=2 LE + headerSize=0x18 + payloadSize + 0）→
     后面的 `UnityFS`（大端 fields、flags 0x243→块压缩 LZ4HC）→ 解 blocksInfo + block data →
     找 `m_Name` ∈ 目标表 的 TextAsset（“内容以 `[` 开头的是 .json 版本”，`.bytes` 那份跳过）→ `JSON.parse`。
   - 组 `catalog`：`tbnpcbasecfg`（id→npcName/npcTitle/gender 等）、`tbnpcaipersona`（npcId→字段）、
     `tbaiprompttemplate`（templateKey→templateText）、`tbconstants.ainpc`（常量）。
     对每个读到的字段建「当前原版」值；算一个 `catalogFingerprint`（对规范化后的三表 JSON 做 sha256），
     并附带 `global-metadata.dat` 的 sha256 当参考（**不拿它做准入门槛**）。
   - **零依赖解码**：Node 没有内置 LZ4。`unityFs.js` 里写一个 LZ4 block decoder（约 60–100 行 +
     UnityFS 结构 reader；只支持本包用到的 type 3 与普通 TextAsset）。如太难，可先只 `node:zlib`；实测是
     LZ4HC（type 3），不能用 zlib 代替。**这是游戏编辑器 v1 最大的一块新代码**。
2. **读现有补丁**
   - 取 4 个 `tables/*.patch.json`（缺文件=空补丁）。统一归一成 `map<cell, value>`：
     `cell = {table, key, field, lang?}`。
   - 对 `tbnpcaipersona` 的差量值（数组/嵌套）与基线行合并：按 `tier` pairing 对齐；
     `attitudeByIntimacy` 的 `[tier,{…}]` → 变成 `attitudeByIntimacy:<tier>/<lang>` 的 cell。
   - 计算：`effective = applyPatch(baseline, patch)`；`isCustom = effective != baseline`。
     不用 `MetadataHash` 做任何判断。
3. **编辑 → 对比 → 保存**
   - 前端发来 draft：`{changes:[{table,key,field,lang?,value}]}`（或服务端内存 draft）。
   - `validate`（§4.3）→ 生成新 patch：逐 key 只写与 baseline 不同的 cell，其余从 patch 删除；
     不碰的字段、未知字段、其他语言原样保留。**任何字段变回 baseline 就从 patch 里删掉**（这样
     「恢复原版」= 最少写；不一定把 baseline 写死进 patch）。
   - 保存前：读盘 mtime/hash 与读入时比较（冲突→409）；进程名包含 `WorldApart` 则拒绝（「请先退出」）；
     校验通过后：写 `editor-backups/<stamp>/`（copy 当前 mod.json + 4 个 patch + transaction.json）→
     先写 `.tmp` 再 rename 4 个 patch → 需要时补注册表启用 → 返回 diff 摘要 + 提示重启游戏。
   - 任何一步失败：用备份原样回滚（对标旧编辑器的 `transaction.json` 字段：`PrefsExisted/PrefsBase64/
     DisabledPackagesExisted/DisabledPackagesBase64/FilesExisted`）。
4. **恢复**
   - 「恢复此字段原版」：把该 cell 置为 baseline；保存时即可（patch 里删掉该 cell）。
   - 「恢复此人物原版」：删该 key 的全部 upsert 字段（若整行空则删行）。
   - 「恢复全部原版」：清空 3 张人物/世界表的 upsert 与 timeout 设置（保留 backup）。
   - 也可看 `editor-backups` 列表点「读取备份」回滚到某次保存前。

### 4.3 校验（复刻旧 editor 的硬规则）

- `speakStyle` 最长 8000 字；其它文本最长 24000 字（用 `tbconstants.ainpc.AINPC_PROMPT_MAX_CHARS` 读，
  不要写死）。
- `tbaiprompttemplate.templateText` 中的占位变量 `\{[A-Z][A-Z_0-9]*\}`：**原版里有的必须都还在**；
  少了就拦保存并在界面标「缺少变量：X」；允许新增变量但警告。
- `CHAT_API_TIMEOUT_SECONDS`：整数 30–1800（旧默认 180），超出报错。
- `usePersonalIntimacyAttitude` 必须是 boolean；`attitudeByIntimacy` 的 tier 只能来自该人物当前存在
  的那组（不能新造 tier）；不允许写到表里不存在的字段（白名单来自当前表列）。
- 语言只接受表里出现的 `zh-Hans / zh-Hant / en-US`；空串可保存（表示清空原版）。
- 对不存在的 id/templateKey 的旧补丁行：显示但禁写，仅允许「删除这条旧补丁」。

### 4.4 接口（已实现，管理接口，全部仅本机）

| 方法 + 路径 | 作用 |
| --- | --- |
| `GET /api/game-editor/status` | 游戏目录/是否有效、catalog 计数与指纹、补丁计数与 `patch.signature`（保存时回传 `expectedSignature`）、timeout |
| `PUT /api/game-editor/config` | `{gameRoot}` → 校验并写 config、重新读 catalog |
| `GET /api/game-editor/npcs?q=&page=&pageSize=&onlyChanged=` | 人物库分页（id、名、称号、是否有 persona、已自定义） |
| `GET /api/game-editor/npcs/:id` | 该人物全部可编辑字段：`values[lang].base`（原版）/ `.saved`（当前生效）/ `.isCustom`；`kind=lang/bool/tiers` |
| `GET /api/game-editor/world?q=` / `.../world/:key` | 233 个「世界」模板（旧版「全局提示词」）列表/详情 + 3 语言原文 + 原版占位变量 |
| `POST /api/game-editor/save` | `{changes, expectedSignature?}`；`dryRun:true` 只校验不写；否则校验→备份→原子写→回 `{ok,backup,changed}` |
| `GET /api/game-editor/backups` | 列出 `editor-backups` 目录名（新→旧） |

> 未做（后续）：`discard` 由前端重新 GET 代替；`restore` 备份恢复、`export/import` 预设、`registry` 启用写入按 §4.5 后续决定。

界面最少要复刻（截图里的）：左上 **「人物」 / 「世界」** 两页（旧版原名「人物 / 全局提示词」，
新版改叫「世界」）、搜索（姓名/称号/配置 ID）、
「只看自定义与草稿」、人物卡片（名 / 称号·ID / 已自定义 / 草稿）、分页（当前 1706→1743 人，12/页）、
字段/语言 tab、原版对照、查看更改、放弃更改、保存游戏补丁、恢复此字段原版、状态条（草稿页脚）。
**不做**：请求工作台/本地代理/世界书/请求记录（旧编辑器的其他功能，与 v1「世界设定 + 人物设定」无关）、
灵枢的 SillyTavern 角色卡等。

### 4.5 未决 / 后续（v1 未做；写实现前确认）

1. **注册表读写用不用子进程**：`MOD_ENABLED_ENTRIES_V2_h2913630511` 是 REG_BINARY。
   用 `node:child_process` 调 `reg.exe` 读写最省事，但 `docs/contributing.md` 约束 13 说
   「子进程只允许语音朗读」。建议：**给 editor 模块加明确例外**（只 `reg.exe query`/`add`，不拼接用户输入），
   或者先只读（能读 `reg query`，写时让用户在游戏里手动开）。不要偷偷绕过该约束。
2. **是否也复刻「人物方案 / 预设导入」**：旧 editor 的 `WorldApart.AI.Editor.Preset` 格式与
   根目录的 `不问凡尘-AI预设.json` 是同一套键（`npc/<id>/<field>/<lang>`、`prompt/<key>/<lang>`）。
   建议做「导入/导出」作为 P1：已有用户手里可能有旧文件。P0 不做。
   头像/立绘也是 P1（当前 `tbnpcbasecfg.portraitIcon` 能取到）。

### 4.6 工作量粗估（一人，含自测）

| 阶段 | 内容 | 估算 |
| --- | ---: | ---: |
| M1 只读解析 | yoo 读取 + UnityFS/LZ4 解码 + catalog，`/status` + 一个人物列表 | 2–3 天 |
| M2 基线 & diff | patch 读/归一、原版/已自定义、原版恢复 | 1–2 天 |
| M3 写盘事务 | 校验→备份→原子写→注册表→回滚 | 1–2 天 |
| M4 UI | tab、人物库、字段编辑、「世界」页、查看更改 | 2–4 天 |
| M5 测试/文档 | fixture、回归、README/AGENTS 更新 | 1–2 天 |

合计 **约 7–13 个工作日**。**可以分两步交付**：先只读盘点（M1–M2，含「原版对照」），确认解析没问题
再上写盘（M3）。**最先要做的验证是实机**：在**测试档/备份**的副本里写一条最小 patch
（例如改一个 propPlot 的 zh-Hans），重启游戏看是否生效，确认当前版本还没换 mod loader。

---

## 5. 验收 / 测试清单

- [ ] `DefaultPackage_1.0.json` → bundle 路径的解析；对当前安装读出 **1743 / 1159 / 233 / 20** 四个数
      （`tbnpcbasecfg / tbnpcaipersona / tbaiprompttemplate / tbconstants.ainpc`）。
- [ ] LZ4 解码结果与 UnityPy 参照一致（可拿 `tbnpcaipersona` 某行的三语言串做 golden）。
- [ ] 旧补丁被正确解释：100111/100121/190102/100131 的 `zh-Hans` propPlot 是 custom；100131 的
      `speakStyle`、`attitudeByIntimacy` 是 custom；`190102 usePersonalIntimacyAttitude=true`；
      6 个 prompt key 是 custom；timeout 180。
- [ ] 现有补丁读→写 **不丢**其它字段/语言/未知字段；只动被改的 cell。
- [ ] 「恢复此字段原版」=把 cell 从 patch 中删；「恢复此人物」=删该 key 整行；
      「全部恢复」后 4 个 patch 回到空/原样且 backup 存在。
- [ ] 保存时游戏在运行 → 拒绝（不杀进程）；有外部改动 → 409；写盘失败 → 回滚。
- [ ] `speakStyle` 8001 字、missing 占位变量、timeout 29/1801 都被拦。
- [ ] 测试档不写 `data_test` 以外位置：用临时 mod dir 环境变量覆盖。
- [ ] 对当前游戏实机：游戏能读我们的 patch（与旧 patch 相同 schema），重启后文字生效。

## 6. 风险与未决

| 风险 | 等级 | 缓解 |
| --- | --- | --- |
| 游戏更新再次改表结构/增删列 | 中 | 不写死字段：从当前数据读列名；解析失败报明确错误；`catalogFingerprint` 变了界面提示复核 |
| UnityFS 格式/压缩类型改动 | 中 | 解析失败退化为「只能看旧快照」并提示；不自作主张写 |
| 修改别人正在用的 `local.ai-timeout` | 中 | 先读回、逐字段 merge、备份 + 事务；冲突中止 |
| `MOD_ENABLED_ENTRIES_V2` 写坏会影响所有 Mod | 中 | 写前备份原值（transaction），失败原样恢复；不确定就不写，提示用户手动启用 |
| 新版 `daoCompanionGreeting` 语义未知 | 低 | 只当普通文本字段、标记「新版字段」；不写 `hidden*` 实验类推定 |
| 版权/外发 | 低 | 全部本机读本机写，不入库、不上传 |

**未验证（需要在实现阶段先做）**：当前游戏是否仍接受手工写的新 patch（旧 patch 还在只说明旧补丁被读，
不等于任意新写入都通过）。**务必先在带备份的副本/测试档做一次最小实机写读。**
**不能做**：改动正式游戏数据（本次不改）、杀进程（AGENTS §7.1）、改旧 exe、在仓库中附带游戏文本。

---

## 7. 设计文档复核记录（≥2 轮；实际 3 轮）

> 每轮都回到原始文件重新核对，不凭记忆；发现的问题已回写正文。

### 第 1 轮：游戏目录 + 旧编辑器目录 事实复核（2026-12-24）

- **游戏目录**：重读 `WorldApart_Data\StreamingAssets\yoo\DefaultPackage\DefaultPackage_1.0.json`
  → `AssetList` 的 `tbnpcaipersona.json` 得 BundleID 6 → `BundleList[6].FileHash=5958bb48…` → 实读 bundle：
  `tbnpcbasecfg` 1743 行 × 59 列；`tbnpcaipersona` 1159 行 × 9 列（含 `daoCompanionGreeting`）；
  `tbaiprompttemplate` 233 个 templateKey；`tbconstants.ainpc` 20 键；`tbconstants` 485 键。
  与旧目录（1706 / 1157 / 23）对：新增 86、消失 49（交集 1657）、+2、+210（旧 23 全在）。
  `global-metadata.dat` 42,936,312 B、SHA-256 `d21a6604…`；appmanifest buildid 27613939。
- **旧编辑器目录**：`WorldApart.AI.Editor.exe` 文件版本 0.4.7.0；内嵌 catalog 4,077,846 B
  （MetadataHash `5c9bc2…`、Version 0.64.7594682、1706/23、ImportVersions 5 项）；
  `Classic-README.md` 的 0.64.7594682（Steam build 27276721）；`local.ai-timeout` 的 4 个 patch、
  mod.json、editor-backups 50 份、注册表启用项；`%LOCALAPPDATA%\WorldApart.AI.Editor\` 的
  settings / studio（`.bak` 1 条旧方案）状态。
- **结论**：数字、路径全部可复现；只改设计文档用语（把「调研」改成设计文档口径），无事实更正。

### 第 2 轮：当前工程文件接入复核（读源码）

- `public/index.html`：复核时 5 个 `button.tab[data-tab]` = `overview/memory/labs/logs/npcs` → 新增
  `data-tab="editor"` 的 button + `section#tab-editor`。
- `public/app.js`：`TAB_NAMES` 由 `$$('.tab').map(t=>t.dataset.tab)` 动态生成（新按钮自动入列）；
  `activateTab` 用 `localStorage('wfc.tab')` + `location.hash` 记忆 → 但懒加载只有
  `npcs`/`labs` 两分支，**须补 `editor` 的初始化**（实现为 `geOnShow()`）。
- `src/server.js`：`if (normPath.startsWith('/api/'))` 集中分派 → `/api/game-editor/*`
  在 404 之前插入即可，复用现有 `readBody`/`sendJsonError`；无路由框架可加。
- `src/config.js`：`defaults()` 是整棵默认配置，`deepMerge` 支持新增顶层键 →
  已在 `defaults()` 里补 `gameEditor:{gameRoot:''}`，否则 `cfg().gameEditor` undefined。
- 约束：`docs/contributing.md` §2.1（运行时零依赖）→ 解码用内置 + 自写 LZ4；§2.13（子进程只允许
  TTS）→ `reg.exe` 方案记入 §4.5 待拍板；`AGENTS.md` §7.1 → 只检查运行，绝不杀进程。
  工程没有既有 test runner / `npm test` → 验收用独立 node 脚本 + 临时 fixture，不写真实 Mod 目录。
- **发现并修正**：原文「tab 路由/LocalStorage 会自动沿用」过宽 → 改为「TAB_NAMES 动态可沿用，
  还需补 `editor` 的懒加载分支」；补 `defaults()` 的接入说明。

### 第 3 轮：命名一致性 + 脱敏复核

- 全篇 grep：新版只用 **「人物设定」/「世界设定」**（简称「人物」「世界」）；「全局提示词」只出现在
  引述旧编辑器原名/解释命名冲突的句子里；接口统一 `/api/game-editor/world`。
- 脱敏扫描：无用户名、无用户目录绝对路径、无账号 id、无密钥值、无本机 storageId；路径统一写
  `%USERPROFILE%` / `%LOCALAPPDATA%` / `<游戏目录>`（原文的具体 Steam 路径已删）；只留公开的
  build 号、文件大小、SHA-256。**0 项个人隐私命中**。

---

## 附录：关键证据（复现用）

1. 旧编辑器 exe 内嵌 catalog：在 `WorldApart.AI.Editor.exe` 找 `"MetadataHash"`（位置 ~93156）
   → 整段 JSON 4,077,846 字节；`Version 0.64.7594682`，`Npcs 1706`，`Prompts 23`；`ImportVersions` 5 个 hash
   → 旧版本号（`f912…→0.35.7370692`, `b500…→0.38.7394395`, `bec4…→0.55.7502726`,
   `b816…→0.59.7546613`, `5149…→0.60.7568465`）；`CompatibleVersions` 空；
   字符串含 `SHA256` / `ComputeHash` / `版本匹配 · ` / `游戏版本不匹配，未写入文件。`。
2. 当前 `global-metadata.dat` 的 SHA-256 = `d21a6604…64ffd7`（不在上面的表里）。
3. `appmanifest_4209920.acf`：`buildid 27613939`，`LastUpdated 1798036389`（2026-12-23 22:33:09）。
4. 当前 YooAsset：`DefaultPackage_1.0.json` 的 `BundleList[6]` 及 `AssetList` 的 `…/tbnpcaipersona.json → BundleID 6`；
   `5958bb48a45ad9209f0d4193d1e8c2f2.bundle` 头 24 字节 `41 31 42 4E 44 4C 48 50 02 00 00 00 18 00 00 00 E6 7A FD 01 00 00 00 00`；
   随后 `UnityFS`，flags `0x243`（blocks info 8515 / 21661，LZ4HC）；用 UnityPy 读得 795 对象（794 TextAsset）。
5. 当前 `local.ai-timeout` 的 4 个 patch 内容（文件 mtime 2026-10-21 00:50:06，`editor-backups` 50 份）；
   注册表 `HKCU\Software\Nuverse\WorldApart` 的 `MOD_ENABLED_ENTRIES_V2_h2913630511` 含
   `local.ai-timeout:tables`、`MOD_DISABLED_PACKAGES_V1_h2297876066` 为空。
6. 旧编辑器资料库 `%LOCALAPPDATA%\WorldApart.AI.Editor\`：`settings.json` 的 `gameRoot` 指向安装目录；
   `studio.json` 现在为空（`Plans:[]` `Entries:[]`），`.bak` 里仍有一条 100131 的旧方案；
   `studio.json.bak` 的 `MetadataHash` 用的还是 0.35 的 `f912…`。
7. 相关游戏内类型名（`global-metadata.dat` 可搜到）：`Game.Model.AinpcNpcChunk`、`AinpcChunkStore`、
   `Game.Mod.ModTablePatch` / `ModTableTier` / `ModTablePatcher`；Luban 表类 `TbNpcBaseCfg`、`TbNpcAiPersona`、
   `TbAiPromptTemplate`、`TbConstants`。
8. 本文档的验证未改动任何游戏文件/存档/Mod 文件；上述数字与 dump 来自只读脚本。

---

## 8. 实现后复核记录（2 轮，2026-12-24）

### 第 1 轮：后端 / 数据 / 事务复核

复核 `src/gameEditor/{index,catalog,patchStore,unityFs,lz4}.js`、`src/server.js` 的路由和
`scripts/test-game-editor.mjs`；发现并修复：

| # | 问题 | 修复 |
| --- | --- | --- |
| 1 | `save([])` 仍会建 backup 并重写 4 个文件 | 空 changes 直接 `{ok:true,changed:0,backup:null}`，不写盘不备份 |
| 2 | 读不出的补丁（JSON 损坏）当作空状态继续 save/preview | `state.errors.length` 时抛「补丁文件无法读取」，不静默覆盖 |
| 3 | 写盘中途失败回滚时，原本不存在的文件不会被删 | 记录 `hadFile`：原来有→备份回写；原来无→删掉新建的 |
| 4 | `validateChange` 没确认 persona 字段在数据里存在 | 加 `if (!(ch.field in p)) throw`（防遇表更新/错误 key 造假字段） |
| 5 | `writePatchState` 每次重写全部 4 个文件，未改的 mtime 也变 | 文本完全相同的文件跳过写 |
| 6 | 回归脚本只覆盖 10 组 | 增 `zero-change save`、未知 tier、bool 类型 3 组，共 **11 组 PASS** |

验证：`npm run test:game-editor`（11 组 PASS）+ 临时 HTTP 端到端（status/npcs/npc/world/preview/
save/backups 均 200；保存后 isCustom 回 false）+ `npm run build:backend` 成功。

### 第 2 轮：前端 / 交互复核（`public/app.js` 新增块 + `index.html` + `style.css`）

| # | 问题 | 修复 |
| --- | --- | --- |
| 1 | 浏览器 textarea 会把 CRLF 归一成 LF（旧 `rule.worldview` 是 CRLF）→ 没改也判「有改动」，保存把原版换行磨掉 | 新增 `geNormEol` 做归一比较、`geEolFor` 保存时按原行尾风格补回；两处比较（人物/世界）都改 |
| 2 | 保存成功后 `geOpenNpc/geOpenWorld` 重渲染会把「已保存（备份…）」提示 span 清掉 | 提示改到重渲染后再写（`$('#geNpcHint')`/`$('#geWorldHint')`） |
| 3 | `onlyChanged` 筛选后停在超页（total 变小仍请求原 page） | `geLoadNpcList` 发现 `page>pages` 时按 `pages` 重试 |

另核对：新增 21 个 `#ge*` id 与 index.html 一一对应（2 个动态 `geNpcHint`/`geWorldHint` 在
模板字符串里生成）、`node --check` 通过。此轮未改服务端接口。

## 9. 界面改版（2026-12-24，对照旧版 WorldApart.AI.Editor.exe 截图）

- **布局**改成旧版式：左栏 `ge-side`（游戏编辑器标题 / 人物设定·世界设定 / 游戏目录 / 状态）+
  主区；人物库改为卡片网格（首字头像封面、名 / 称号·ID / 人设与背景 / 已自定义徽标）；
  人物详情改成「左 mini 人物列表 + 右编辑区」双栏；世界设定改「左 233 模板列表 + 右编辑区」双栏；
  字段选择为下拉 + 语言下拉 + 大 textarea（右下字数 / 原版对照 / 撤销 / 恢复字段原版）。
- **游戏目录不再用文本输入框、不再自动探测**：`#geGameRoot` 改为只读显示 `<div>`；
  新增「选择游戏目录…」`#gePickDir` → Electron `ipcMain.handle('wfc:pick-directory')` +
  `electron/preload.cjs` 的 `contextBridge`（`window.wfc.pickDirectory`）→ `dialog.showOpenDialog`
  `openDirectory` → `PUT /api/game-editor/config`。浏览器无 Electron 时退回隐藏
  `<input type=file webkitdirectory>`（提示需用桌面窗口）。已删除 `gameRootFromConfig` 的 legacy 自动读
  `%LOCALAPPDATA%\WorldApart.AI.Editor\settings.json` 分支。
- **浏览器实测**（临时 home + 临时 mod）：`#editor` 打开无 console error（仅 favicon 404）；
  人物库 24 卡/页；点 100111 → 详情；改 textarea →「草稿：1 项更改」→「撤销」回原值 →
  字段下拉切 propPlot（266 / 24000）；切世界设定 → 233 个模板可列。
- 同时修回：`geRenderNpcEditMeta` 的 max 计数表达式与残留 selector（现按 textarea `data-ge-max`）、
  去掉详情顶部与字段下重复的提示句。

## 10. 前端文案复核 + 人物头像 + 世界设定中文名（0.21.2，2026-12-24）

- **人物头像**：新增 `src/gameEditor/portrait.js`——`tbnpcbasecfg.portraitIcon`（1743 条中 1565 条有，
  178 条空，空值仍用首字占位）→ manifest `AssetList` → HeadPortrait bundle（`BundleID 541`，
  `FileHash 43e59d1f…`，167MB）→ `parseUnityFs` → classId 28 Texture2D（按 `m_Name` 索引）→
  `m_StreamData.offset/size` 指向的 `.resS` → DXT5（也支持 DXT1/RGBA32）→ RGBA → PNG
  （`node:zlib` deflate + 自写 CRC32）。接口 `GET /api/game-editor/portrait/:id`（`image/png`，
  无头像 404）；`listNpcs.items[].hasPortrait`、`getNpc.portrait`（原 portraitIcon 路径）；
  前端卡片封面和详情圆头像 `<img onerror=this.remove()>` 失败回退首字。`id ≤ 0` 的占位记录不算有头像。
- **头像加载慢的根因（已修）**：`bundleCache` 原按头像路径做 key，导致每一张图都重新
  `readFileSync(167MB) + parseUnityFs`（实测 **1.35s/张**）。改为按 bundle 文件缓存
  （`root|FileHash`）后：第一张 1.33s（只一次），之后每张 **12–15ms**；24 张一页约 1.6s 全出图。
  同时 `manifest` 也做了缓存；单 bundle 解压数据 488MB 只留一份（此前会按图片数重复占内存）。
- **世界设定中文名**：新增 `src/gameEditor/promptLabels.js`。旧编辑器 23 个旧模板沿用旧 exe 的
  官方中文名（`rule.worldview`→世界观、`relation.enemy.name`→关系 · 敌人 · 名称 等），
  当前游戏新增的 210 个按内容逐条起简短中文名（`NAMES` 表，如 `hall.turn.named`→议事厅 · 洞主点名、
  `chat.boundary.disrobe.0`→对话边界 · 拒绝脱衣（1）），兜底从 templateText 第一行取。
  `listWorld` 每项带 `label`、`getWorld` 带 `label`，搜索也匹配 label；列表只显示中文名
  （不再显示 raw key，233 条 label 全部唯一、≤22 字、无英文）。
- **布局/文案复核（全页易读中文）**：删掉左侧「游戏编辑器 / v1 · 世界设定 + 人物设定」标题块；
  新增第 3 个导航「游戏设置」(`#geSettingsPane`)：把原左下 `ge-dirbox` 的游戏目录选择/重新读取搬到
  右侧主区；未选目录时打开页自动切到该页。删除 `catalog 指纹…/补丁目录…`、`配置 ID`、`字段`、
  `占位` 等术语，改白话（`编号`、`恢复此项原版`、`原版里带花括号的词会被自动替换` 等）；
  字段标签去掉英文列名（`隐藏人设（实验）` 等）；`只看自定义与草稿`→`只看改过的`。
- **验证**：`npm run test:game-editor` **13 组 PASS**（新增 `world labels`、`portrait png`：
  233 个 label 唯一/≤22 字/无英文、rule.worldview=世界观；100111 PNG 签名 0x89504E47 195,013B、
  100003 无头像返回 null、id -1 hasPortrait=false）。临时 home+临时 mod 起服务实测 `#editor`：
  24 张人物卡里 17 张 `<img>` 全部 naturalWidth>0（其余无 portraitIcon 显示首字）；点世界设定
  显示中文名列表；`document.body.innerText` 不再含 catalog/指纹/补丁目录/字段/占位 等词；
  点「游戏设置」可见目录页。node --check 全通过。
- **0.21.2 出包**：`releases/WorldApartNpcAgent-0.21.2-win-portable.exe`（100,087,180 B，
  FileVersion/ProductVersion 0.21.2，SHA-256 F782DD11…F00E3）。

