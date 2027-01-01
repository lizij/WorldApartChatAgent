# 游戏编辑器「视频管理」子 tab · 方案评估

> 日期：2027-01-02 · 状态：**已实现并已出包（0.28.2，2027-01-02）· 复核 2 轮**
> 关联：[game-editor.md](game-editor.md) · [npc-video-research.md](npc-video-research.md)
> **用户 2027-01-02 已拍板**：① 留影石 + 结缘 + **NPC 场景视频都做**；② 预览图**优先官方 Photography 截图**。原提 ffmpeg 首帧兜底因 `contributing.md` §2.13 子进程红线改为**前端 canvas 首帧**（见 §10）。

## 0. 结论

**已实现（0.26.0）。可行，不需要导出、不需要新增配置。**

- 游戏目录来自现有 `gameEditor.gameRoot`（「游戏设置」里选的那个），NPC 名字来自现有 `catalog.baseById`
  （`displayText(npcName)`）——不新设路径、不重复存名字。
- 页面挂「游戏编辑器」下的第 4 个子 tab「视频管理」：复用「人物设定」的**NPC 卡片网格 → 选中人物 → 详情**
  两段式；详情里按「留影石 / 结缘 / NPC 场景视频」分组放视频卡（预览图 + 时长），点击用原生 `<video controls>` 播放。
- **唯一必须做的底层工作：给本地 HTTP 服务补 Range（206）分片响应**。现在 `server.js` 只有
  `fs.readFile` 整个读的 `serveStatic`，没有 Range；直接 `<video src="file:///...">` 在 http 页面里会被
  Chromium 拦「不允许加载本地资源」。不能走 `file://`，要走 `/api/game-editor/...` 的视频流接口。
- 不复制视频（38.25 GB 留在原地）；**只读**，不写任何游戏文件，不涉及存档。
- 预估（复核后全量三类）：新增 1 个视频索引模块 + 3 个管理接口 + 1 个 UI 子 tab；约 700–1000 行、1.5–2 个开发日 + 半天验证。
  若实施是 MINOR 功能：`0.25.0` → `0.26.0`（按 AGENTS 的版本规则）。

## 1. 需求拆解与范围

用户要的：游戏编辑器 tab → 子 tab「视频管理」→ 按 NPC 角色卡摆放每个 NPC 的所有视频 → 每个视频有预览图 →
点击可播放 → 用 H5 原生 `<video>` 的完整能力（播放控制、音量、进度条、全屏）。

| 要做 | 不做 |
| --- | --- |
| 从游戏目录原地读视频，不复制、不导出 | 不把文件拷到外部目录、不改游戏文件 |
| 按 NPC 分组、分「留影石 / 结缘 / NPC 场景视频」类 | 不做任何编辑 / 删除 / 上传 |
| 预览图 + 点击内嵌 `<video controls>` | 不内嵌系统播放器 / 不调外部 exe |
| 搜索（姓名、编号） | 不做统计、排行等 |

**「所有视频」的边界（已定稿）**：

- **v1 已定稿：三类都做**：`留影石`（144 条可播条目／143 个去重文件）+ `结缘`（26 个 NPC 各 1 个）+
  **「NPC 场景视频」**：`spaces/<spaceId>/npc_<npcId>/b*.mp4`，489 个目录、593 个 mp4、5.76 GB、467 个 npcId
  （含 1 个 `npc_0` 占位号，见 §9）。NPC 场景视频量小（人均 1–13 个、中位 1 个），作为第三组，建议默认折叠。
- **不纳入（无法可靠归属到某个 NPC）**：`cine` 下 1000+ 条通用剧情 CG／AVG／物料视频；`cine/760001` 忆海
  回溯 UI 视频组（通用，不是某个 NPC 的）；`cine/9905100` 通用「结道侣」视频（不属单个 NPC，可不放或放
  「通用」区）；`tbmemoriaentry.category 3 奇遇 / 4 故交` 没有可用的视频映射（不是视频）。
- 数据里 **147 条留影条目中只有 144 条有视频**（缺 3 条：11014/11015/11016 柳秀娘 → imagineResId
  50001–50003 无目录）。页面要**容错**：该人物卡片照常显示（例如「留影石 0/3」），详情里给出「暂无视频」，
  不能报 404 把页面打断。另有 1 个无条目引用的孤儿目录 `cine/9917075`（144 个留影目录里多出来的一个），可不显示。

## 2. 现有可复用的东西（改哪里）

| 现有 | 位置 | 用法 |
| --- | --- | --- |
| 游戏目录 + 目录有效性 | `geState.status.gameRoot` / `/api/game-editor/status`（`gameEditor.status()`） | 视频索引的根：`<gameRoot>\WorldApart_Data\StreamingAssets` |
| NPC id / 名字 / 头像 | `catalog.baseById`：`npcName`、`npcTitle`、`portraitIcon` | 卡片名 / 头像；头像走已有 `GET /api/game-editor/portrait/<id>` |
| 子 tab 机制 | `public/index.html` `[data-ge-tab]` 三个按钮 + `public/app.js:1047 geActivateSub()` 的 3 个 pane 硬编码 | 加第 4 个 `data-ge-tab="video"` 和 `#geVideoPane`；pane 显隐/标题/统计分支 |
| 卡片网格样式 | `.ge-card-grid` / `.ge-npc-card` / `.ge-detail-*`（`style.css:415+`） | 「人物设定」同款两段式：列表 → 详情 → ‹ 返回人物库 |
| 静态读数据 | `src/gameEditor/catalog.js loadCatalog()`：`DefaultPackage_1.0.json` → bundle → `parseUnityFsTextAssets` | 增加 `tbmemoriaentry` / `tbminigameshooting` 两份表（同 33MB Luban bundle，已解析的 textByName 里就有，只是没 JSON.parse） |
| 纹理解码 | `src/gameEditor/portrait.js`（Texture2D→RGBA→PNG） | 留影 keyFrames 的 `Assets/Res/GUI/Textures/Photography/*.png` 同型（首选截图，见 §4） |
| 自带 ffmpeg（**未采用**） | `<gameRoot>\WorldApart_Data\StreamingAssets\ffmpeg~\ffmpeg.exe`（552,968 B） | 原兜底方案；`contributing.md` §2.13 子进程只许语音朗读 → 改前端 canvas 首帧（§4） |
| 路由入口 | `server.js:2709-2721` 的 `/api/game-editor/*` 段 | 新增 3 条；都先过现有 isLocal 守卫 |

## 3. 数据：索引怎么建（不用导出）

`videoIndex = buildVideoIndex(gameRoot, catalog)`，内存里建一次、按 `root` 缓存，`setGameRoot` 时清空。
数据来源就是 `npc-video-research.md` 的结论，不重新造轮子：

- `tbmemoriaentry`（344 行，`category`）：1=留影 147、2=结缘 26
  - **留影**：`category==1` 的 `shooting_id` → `tbminigameshooting.id` → `imagineResId` →
    `MergedVideoResources~\cine\<imagineResId>\Video_cine_<imagineResId>_bank_1.mp4`。
  - **结缘**：`category==2` 无数字字段。用该目录 `segments.json.SourceIdentifier` 里的原目录名（`.../cine/结缘/F01芊儿/...`）
    对 NPC 名（`慕云栖`←`F02云栖`、`柳婵`←`柳禅`、`蓝璟瑜`←`deepseek` 这类写法差 3 个）。回退：按 `tbmemoriaentry.sort` 候选
    + 唯一剩余项消歧；**构建失败则跳过该条**，不抛全局错。
  - 索引每个 item：`id`（永远用不透明短 id，如 `ly-10001` / `jy-20008`，不要让前端拼路径）、`category`、`title`
    （`tbminigameshooting.replayButtonName.zh-Hans` 如「留影·卷一」；空时用 `tbmemoriaentry.title`「之一」）、
    `durationSec`（`segments.json TotalDurationPTS / Timebase`，如 32.07）、`size`、`width/height`。
- **场景视频（第三组，默认折叠）**：直接遍历 `spaces/*/npc_<npcId>/`，`npcId = folder.slice(4)`；`sourceIdentifier` 末段
  名 `idle` / `idle_married_classic_1` 当名字。没有 `SpaceNpcVideoResource` 的行也能显示（那张表 207 条少于目录 489 条，
  只当参考，不做主键）。
- 建索引的成本（实测）：读全部 1,174 个 cine 的 segments JSON ≈ 494ms、spaces 的 npc 段 ≈ 301ms、stat ≈78ms；
  `loadCatalog` 已经会读 33MB Luban bundle（避免第二次解压缩）。**首次进视频 tab 才建，不要每次请求重建**：
  内存对象放 `geState.videoIndex`，再加服务端 per-root 缓存（同 `tryCatalog` 的 cacheRoot/cacheCatalog 写法）。

## 4. 预览图（每个视频都要有）

现成 cover 不可用：`tbmemoriaentry.cover` 4 个 category 344 条**全为空**（已查）。三条路：

| 方案 | 覆盖 | 成本 / 说明 |
| --- | --- | --- |
| **B. 官方摄影截图（留影专用，优先）** | 147/147 条有 `keyFrames[].actionImgResPath`（439 条路径/432 个唯一 png，全部在 manifest 里） | 在 305,017,136 B 的 `defaultpackage_assets_res_gui_textures_photography.bundle`（`b352373bda5207278105a61382aa0e07`）里；复用 `portrait.js` 的 Texture2D 解码。**原图 2048×1024、PNG ~1.57MB，不能用原图**：要缩到 480 宽小图（并单独做 LRU，别直接复用 `getPortraitPng` 的 `pngCache`——它是 200 条全尺寸 PNG，会吃几百 MB）。 |
| A. ~~ffmpeg 首帧~~（原推荐，**被红线否掉**） | 所有视频（结缘/场景没有官方图） | 游戏自带 `ffmpeg.exe` 实测可行，但 `docs/contributing.md` §2.13 规定**子进程只允许语音朗读**（`src/tts/synth.js` 是唯一 child_process），不能新增 `spawn` ——**实现不采用**。 |
| **C. 浏览器 canvas 抽帧（采用，兜底）** | 所有视频（结缘/场景没有官方图） | 前端 `<video preload="metadata">` + `<canvas>.drawImage` 截 320 宽 JPEG（data URL，1080... 实测可）；不新增依赖/子进程，懒加载，只在可见卡触发。 |

**定稿（用户拍板，实现后复核修订）= B 优先、C 兜底**：`视频缩略图(entry)` → 先看该 留影 的 `tbminigameshooting.keyFrames[0].actionImgResPath` 有没有：
有就解 `Photography` 的 Texture2D 缩成 480 宽 PNG（缓存）；没有（结缘/场景）或解码失败 → 前端浏览器 `<video>` canvas 首帧 jpeg。
`<video poster="/api/game-editor/video-thumb/<id>">`；服务端 `/video-thumb/<id>` 只返回官方截图，无图 404 → 前端接管 canvas 兜底。
注意 `PhotographyVideoResource`（3 条）跟这个无关；官方截图只能覆盖 留影，不能覆盖结缘/场景。

## 5. 接口设计（建议）

现有管理 API 是 `/api/game-editor/*`，全在本机 `isLocal` 守卫之内。新增 3 条，**全部只读**：

### 5.1 `GET /api/game-editor/videos` → 索引 JSON

```jsonc
{ "ok": true, "total": 466, "videoCount": 749,
  "npcs": [
    { "id": 100000, "name": "苏倾盏", "title": "…", "hasPortrait": true, "videoCount": 6,
      "groups": [
        { "key": "liuying", "label": "留影石", "videos": [
          { "id": "ly-10001", "title": "留影·卷一", "durationSec": 32.067,
            "width": 2560, "height": 1440, "size": 30127129,
            "streamUrl": "/api/game-editor/video/ly-10001",
            "thumbUrl": "/api/game-editor/video-thumb/ly-10001" } ] },
        { "key": "jieyuan", "label": "结缘", "videos": [ … ] },
        { "key": "scene", "label": "NPC 场景视频", "videos": [ … ] }
      ] }
  ] }
```

- 只返回**有视频的 NPC**（三类合集：466 个实名 NPC / 749 张视频卡；留影石+结缘 48 个 / 170 条，NPC 场景 580 条）。
  搜索/分页交给前端（466 个，规模小于人物设定 1743）。`q` 可加可不加；如加就按 name/id 过滤同 listNpcs。
- 卡片摘要可直接 `videoCount`（苏倾盏：留影石 3 + 结缘 1 + 场景 2 = 6）；缺视频的条目和孤儿目录**不进这个数组**，顶层可加
  `missing: [{npcId:100001, entryId:11014, reason:"无视频目录"}]` 供「该人物 0/3」提示（或静态文案，不暴露）。
- 缓存：同 build 一次（key `root + catalog.fingerprint`），`setGameRoot`/重新读目录就清。

### 5.2 `GET /api/game-editor/video/<id>` → 视频流 + **Range**

- 只认 5.1 生成的 `id` → 服务端表 `id → 绝对路径`（白名单）→ 路径再校验 `startsWith(MergedVideoResources~ + sep)`
  且 `.mp4` 结尾。绝不接受 `?path=` 任意路径（要防目录穿越）；未知 id → 404。
- 必须实现 RFC 7233 最简版：
  - `GET` 无 `Range`：200，`Content-Type: video/mp4`、`Accept-Ranges: bytes`、`Content-Length: size`，
    `fs.createReadStream(file).pipe(res)`（**不要 `fs.readFileSync` 整文件** —— 视频 30–100MB，会卡 event loop）。
  - `Range: bytes=a-b` / `bytes=a-` / `bytes=-n`：206 + `Content-Range: bytes a-b/size` + `Content-Length`，`createReadStream({start,end})`；
    `a>b` / 越界 → 416 + `Content-Range: bytes */size`；`HEAD` 同头无体。
  - 可加 `Cache-Control: private, max-age=3600`；`ETag: "<size-mtime>"` 非必须。
- **这一条是可行性的关键**：HTML5 `<video>` 的进度条拖动（seek）、分段加载都依赖 206（没有 Range 时浏览器要靠
  全量缓冲，拖动也会卡）。现有 `serveStatic` 的 `fs.readFile` 不能直接复用。
- 同一时间浏览器会发多个 Range（起播 + seek）；Node stream 默认并发没问题；`req` 提前 close 时销毁 stream。

### 5.3 `GET /api/game-editor/video-thumb/<id>` → 官方截图缩图（PNG）

- **只做官方 Photography 截图**：仅 留影（`tbminigameshooting.keyFrames[0].actionImgResPath` → `Photography/*.png`）→ 解 Texture2D → 缩到 480 宽 PNG（2048×1024 原图 1.5MB 不可直接用，复用 `portrait.js` 解码算法但新写缩图+独立 LRU）。
- 无图（结缘/场景）→ 404；生成失败 → 404 + log。**不 spawn ffmpeg（contributing §2.13 红线）** → 前端 `geCaptureVideoPoster` 用 `<video>` canvas 截 320 宽 JPEG 兜底（`geVideoPosterCache` 缓存，只限可见）。
- 只按 5.1 的 id 白名单取文件；不接受任意 path。

## 6. UI 设计（照「人物设定」的壳）

1. `public/index.html` 的 `.ge-nav` 加：
   ```html
   <button class="ge-nav-btn" data-ge-tab="video">视频管理</button>
   ```
   排序建议：人物设定 / 世界设定 / 视频管理 / 游戏设置。加 `<div id="geVideoPane" class="ge-pane-body" hidden>`。
2. `app.js geActivateSub(tab)`：补 `vp.hidden = tab !== 'video'`，标题 `视频管理`，`geUpdateStat()` 该分支显示
   `N 位 · M 个视频`；`geOnShow()` 默认仍进人物设定，不预先加载。
3. 视频管理列表（仿 `geNpcList` + `geCardHtml`）：
   - 顶部：搜索框（姓名/编号）+ 「共 466 位 · 749 个视频」；
   - `.ge-card-grid` 的 NPC 卡：复用 `geAvatarHtml`（`/api/game-editor/portrait/<id>`）、姓名、称号、`留影石 3 · 结缘 1 · 场景 2` 小字徽标；
   - 点击 → `geOpenVideoNpc(id)`：详情（仿 `geNpcEditor`）：`‹ 返回人物库`、头像/姓名、分节：
     - 「留影石」：3 张视频卡（poster＋`留影·卷一`＋32.1 秒）；
     - 「结缘」：1 张；
     - 「NPC 场景视频」：**默认折叠**，点开显示（593 条/466 人，人均 1–13 条，用懒加载）。
   - `videoCount=0` 的 NPC 空态文案「这个人物的留影视频在游戏数据里暂无目录」。
4. 播放交互（最简且满足「完整视频播放能力」）：
   - 每张卡 `<img loading=lazy src=thumb>` 占位；点击 → 同卡内/弹层替换成
     `<video controls autoplay playsinline preload="metadata" poster=thumb src=streamUrl>`；
   - 原生 `controls` 自带：播放/暂停、进度条（需 §5.2 的 206）、音量/静音、全屏、时间；
   - 同一时间只允许一个 `<video>` 在播（点击新的先 pause 旧、`removeAttribute('src')`）；Esc/点遮罩关；不用 setTimeout。
   - 关闭后回卡片（不销毁列表滚动位置）。
5. 样式：复用 `.ge-card-grid`/`.ge-npc-card`，新 `.ge-video-grid`（16:9 poster，`object-fit:cover`）、
   `.ge-video-modal` 居中黑底。约 60–100 行 CSS。
6. 状态：`geState.videoList/videoNpc/videoPlaying`；`geApplyGameDir` 后要清视频缓存状态（否则旧目录的索引还在）。

## 7. 风险 / 易错点（先列，实现时逐条验收）

| 风险 | 处理 |
| --- | --- |
| 无 Range → 进度条拖不动/长视频卡 | §5.2 必做；写 206/416/HEAD 的 curl 测试（看 `Content-Range`） |
| `<video src="file:///...">` 被 Chromium 拦 | 只走 `/api/game-editor/video/<id>`（http 同源）；不要用 file url |
| 路径穿越 / 任意文件读 | 白名单 id → 绝对路径 → `startsWith(videosRoot+sep)` + `.mp4`；不接受 `?path=`；`../` 等永不进 map |
| 38GB 全目录扫描卡首屏 | 只扫 `cine` + `spaces` 的 npc 段 + 缓存；全量首次 ~0.8s；不扫 38GB 的 mp4 字节。视频流按需读 |
| 749 个 `<video>` 同时建 → 连接/H缓存炸 | 默认只渲染 poster `<img loading=lazy>`；点击才创建 `<video>`；一次只播一个；缩略图懒生成 |
| 147 条中 3 条无目录（柳秀娘）；孤儿 9917075；9917073 重复引用 | 构建时容错：找不到就跳过并记 missing；不抛；不显示孤儿/重复卡（同 dir 只列一条） |
| 游戏更新改表/改目录 | 索引每次按当前文件构（不要硬编码 expected count）；读不到就快报「视频索引构建失败」而不是白屏；已有 `catalog.fingerprint` 可当缓存键 |
| 结缘的 path name 与 NPC 名写法 3 个不一致（云栖/柳禅/deepseek） | 做 name 归一+唯一剩余消歧；匹配不到只跳过；不要把整表当名字用 |
| `~` 目录末尾、空格、中文路径 | 全部 `path.join/relative`；URL 用不透明 id（不用中文 path 拼 url） |
| 新表在 33MB Luban bundle，二次解压 | 复用 `loadCatalog` 里已经解好的 `textByName`，不要重新 `parseUnityFs`；只加 `JSON.parse` |
| 内容类型是 h264 mp4（非 H.265） | 已 ffprobe 实测 2560×1440 / 30fps / h264，浏览器原生可播；新版本若换编码另验 |

## 8. 工作量 / 实施清单（如确认）

- `src/gameEditor/videoCatalog.js`（新）：buildVideoIndex、视频 id 白名单、duration/size（~250 行）
- `src/gameEditor/catalog.js`：`loadCatalog` 增加 `tbmemoriaentry` / `tbminigameshooting`（~30 行）
- `src/gameEditor/index.js`：`listVideos()` / `getVideoFile(id)` / `getVideoThumb(id)`（~150 行）
- `src/server.js`：3 条路由 + `serveVideoRange()`（~150 行）+ Header 测试
- `public/index.html`：nav 按钮 + `#geVideoPane` 骨架（~30 行）
- `public/app.js`：`geState.video...`、`geActivateSub/geUpdateStat` 分支、loader/render/播放（~250 行）
- `public/style.css`：视频卡、网格、弹层（~80 行）
- `scripts/test-video-manager.mjs`：索引计数、206 三型、416、白名单、空/缺文件（~200 行）
- 版本：`package.json 0.25.0 → 0.26.0`（新功能，MINOR）；文档 `game-editor.md` + 本文件 → 已完成状态。
- 验收：选目录 → 进「视频管理」→ 卡网格（466 人/749 条）→ 点「苏倾盏」→ 留影石 3 张（封面可看、点击能播、可拖、
  音量条、全屏）→ 返回 → 切目录后旧索引清空；且 HTTP 全走 Range 206（`curl -H "Range: bytes=0-1"` → 206）。

**用户已拍板的 2 个选项（2027-01-02）**：
1. 留影石 + 结缘 + **NPC 场景视频都做**（全量三类）。
2. 预览图**优先官方 Photography 截图**（留影），无图/失败用首帧兜底（实现为前端 canvas，见 §10）。

---

## 9. 复核记录（第 1 轮，2027-01-02）

按拍板重开一轮：**全量三类 + 官方截图优先**。复核结论：**仍可行，无阻塞**；发现 4 个前一版没算/说错的点，已回写 §1/§4/§6。

### 9.1 全量范围复算（三类都做）

| 类别 | 来源 | 数量 | 大小 | 时长 |
| --- | --- | ---: | ---: | ---: |
| 留影石 | `tbmemoriaentry cat1 → tbminigameshooting → imagineResId → cine/<id>` | 144 条可播 / 143 个去重 mp4 | 3,555,252,044 B | 4,639 s |
| 结缘 | `tbmemoriaentry cat2 → SourceIdentifier 目录名` | 26 条 / 26 NPC | 1,418,347,279 B | 1,751 s |
| NPC 场景视频（展示，不含 npc_0） | `spaces/<spaceId>/npc_<npcId>/b*.mp4` | 489 目录 / 593 mp4 / 467 npcId → 展示 580 mp4 / 466 人 | 5,702,560,152 B | 9,485 s |
| **展示合计（去重）** | — | **466 位实名 NPC / 749 张视频卡** | **10,676,159,475 B** | 约 15,875 s |

- 466 = 467 个 `npc_*` id 去掉 `npc_0`；`npc_0` 有 **13 个目录、13 个 mp4、58,760,120 B**，是占位，**不展示**（或单列「通用」）。
- 593 个场景 mp4 的每 NPC 分布 1–13 个、中位数 1；加上留影/结缘后共有 467 个 npcId（含 npc_0，实名 466）——三类并集=467。
- 18 个场景 npcId 不在 `tbnpcbasecfg`（110011 等，连同 0 共 19 个）→ 卡片名用 `NPC <id>`，别硬查名字。
- **修正原表**：`SpaceNpcVideoResource` 只有 207 条、33 个 npcId，远少于实际 489 目录/467 id（旧表），**不能当目录清单**；只能当可选 label 参考，主数据用目录 + `SourceIdentifier`（220 个 name，top `idle` 450 次；一个文件可含多段如 idle + idle_married_classic_1）。
- 全量扫描成本实测：cine 段 494ms + spaces 段 301ms ≈ 0.8s（一次性建索引，缓存）；不是每次请求。

### 9.2 官方截图复验（选 B 优先后）

- `tbmemoriaentry.cover` 全 344 条为空（原判正确，封面不能靠它）。
- `tbminigameshooting.keyFrames[].actionImgResPath`：**147/147 条留影行都有**；439 个路径出现、**432 个唯一 png，全部能在 manifest 里找到**（0 缺失）；全部在 `defaultpackage_assets_res_gui_textures_photography.bundle`（305,017,136 B，FileHash `b352373bda5207278105a61382aa0e07`）。
- 复用 `portrait.js` 的 Texture2D 解码：实测第一张 `photography_100000_1_1.png` 成功 → **2048×1024 / PNG 1,570,975 B**、首调 ~2.0s（5 张样本同）。
  - **不能直接复用 `getPortraitPng`**：它的 `pngCache` 上限 200 条且存全尺寸 PNG（1.5MB×200≈300MB）；要新写缩图（480 宽≈1/16 像素）+ 单独 LRU（或落 `data/video-thumbs`）。原图太大不能直接进 `<img>`（144 张≈220MB）。
  - 只对「留影」有效（结缘/场景没有 keyFrames → 原定 ffmpeg 首帧兜底；该方案被 §10 红线否掉，改前端 canvas）。
  - 没有 `actionImgResPath`（任何异常）→ 直接走 A，不卡在解码上。
- 不要混：`PhotographyVideoResource`（3 条 resId 100–102）是另一套通用资源，不是 `Photography/` 这批图。

### 9.3 复核发现的修订 / 新坑（实现前记住）

1. **数量改口**：v1 不是「48 人 / 170 条」，全量三类是 **466 位实名 NPC / 749 张视频卡**（上面 9.1）；旧句已改。
2. **场景视频目录比 `SpaceNpcVideoResource` 新很多**：以目录为准，不要按 207 条表渲染，否则只显示 33 个 NPC。
3. **`npc_0`**：13 个目录是占位，不能当普通 NPC 名；`tbnpcbasecfg` 没有 id=0。统一排除在实名 NPC 列表之外（可另列「通用」）。
4. **官方截图全尺寸 2048×1024/1.5MB**：必须先缩再缓存，否则内存/带宽炸；`getPortraitPng` 的现有 200 条 `pngCache` 不能直接用。
5. **场景名**：`b1.mp4` 的编号≠名字；从 `segments[].SourceIdentifier` 末段拿 `idle`/`special_idle_01` 等（220 个 name，多数是 `idle`），拼接显示「idle 等 n 段」。文件名排序按数字。
6. **总数/去重**：留影 144 条可播里 9917073 同目录被 2 条引用 → 143 个去重文件；749 张卡=143+26+580（593 含 npc_0 13 条已剔）。全量含 1 孤儿 9917075 不显示；别把 144+26+593=763 当卡片数。
7. **改动量按全量重估**：约 700–1000 行、1.5–2 天（原估计 1 天是只算留影+结缘）；主要是 +Scene 索引/UI、+截图管线、+缩图。
8. **所有原 Range/白名单/懒加载/冷却的结论不变**（§5/§7）；`749 <video>` 更不能一次性挂 DOM（§7 已把 170 改 749）。

### 9.4 复核后待办（实现时验）

- 自测：`videoCount=749`；`466` 实名卡；`苏倾盏=6`（3 留影 +1 结缘 +2 场景）；`npc_0` 不在名单。
- 自测 `GET /api/game-editor/video/ly-10001` `Range: bytes=0-1` → 206 `Content-Range: bytes 0-1/<size>`；`bytes=-1`、`bytes=size-` 不存在 416；`HEAD` 无体。
- 官方截图：`photography_100000_1_1.png` → 缩图 480 宽，1 次后缓存命中；无 keyFrame 的结缘/场景 → 前端 canvas 首帧成功（§10）。
- 全部不能阻塞：建索引首次 ~0.8s 可接受（`/api/game-editor/videos` 首次），第二次命中。

---

## 10. 实现完成与复核（第 1 轮，2027-01-02）

**状态：已实现并已出包（0.26.0，2027-01-02）**。新增 `src/gameEditor/videoCatalog.js` / `scripts/test-video-manager.mjs`，改 `src/gameEditor/{catalog,index,portrait}.js`、`src/server.js`、`public/{index.html,app.js,style.css}`、`package.json`/`package-lock.json`（0.25.0→0.26.0）、文档。

### 10.1 实现 vs 上轮方案的 3 个修订（复核抓到的坑）

1. **兜底不能用 ffmpeg**：`docs/contributing.md` §2.13「子进程只允许用于语音朗读，`src/tts/synth.js` 是唯一 child_process」→ 把 §4 的 A) ffmpeg 改成 **C) 前端 `<video>`+canvas 首帧**（320 宽 JPEG data URL，`geVideoPosterCache`）。服务端 `/video-thumb` 只出官方 Photography PNG（480×240），无图 404；前端 onerror/无 hasThumb 走 canvas。**没有新增任何 child_process**。
2. **数量口径纠错（上轮 762 错）**：上轮把 593 个场景 mp4 全算进去了，其中 13 个是 `npc_0` 占位目录、13 个 mp4/58,760,120 B，不展示——**实际展示 466 实名 NPC / 749 张卡 = 留影 143 + 结缘 26 + NPC 场景 580**（全量 593 含 npc0；差 13 正好）。`groupCounts={liuying:143,jieyuan:26,scene:580}`；`missing=3`（柳秀娘 11014-11016）。
3. **性能坑**：首版索引在 nested loop 对每个 cat2 都读 1174 个 segments.json → 6.9s；改成先一次性读全 cine `cineMeta`（.5s）后降到 **0.7s**（含完整 list 首调 ~1.8s，含 loadCatalog）→ 缓存。全扫 cine 494ms + spaces 301ms（复核与实测一致）。

### 10.2 实现后的实测（`npm run test:video-manager`，4 大项全 PASS）

- 索引：`total=466` `videoCount=749` `groupCounts {143,26,580}` `missing 3`；苏倾盏 `counts {3,1,2}`、`videoCount6`；无 npc_0；视频 id 唯一 749；响应不含 filePath。
- 文件白名单：`ly-10001`→ cine\9917079\...（30127129 B, ftyp mp4）；`jy-20008`→9905012；`sc-*` 可；`../x`/`ly-999999`/空 -> null；path traversal HTTP 404。
- 缩图：`getVideoThumb('ly-10001')` 232185 B PNG 480×240；jy/sc null；HTTP `/video-thumb/ly-10001` 200 image/png，`jy-20008` 404。
- HTTP：GET `/api/game-editor/videos` → ok 466/749/466 npcs、无 filePath；Range `bytes=0-1`->206 content-range `bytes 0-1/30127129`、`bytes=-100`->206、`bytes=100-199`->206 len100、`bytes=99999999999-`->416 content-range `bytes */size`、HEAD 200/206 的 content-length、无 range 200 content-length、unknown 404。
- **browser skill 实测**：视频管理 tab 显示 `466 位 · 749 个视频`；点苏倾盏 → 3 组 6 卡：留影石 3 张官方图 naturalWidth480 都 complete、结缘/场景 3 张 canvas 320×180 dataURL 都 complete；点卡片 → modal `<video controls>`：src=`/api/game-editor/video/ly-10001`、readyState4、duration32.0667、videoWidth2560×1440、可播放、`currentTime=20` 可 seek（20.8）、0 console error。
- `node --check` 全部通过；`npm run test:game-editor` 仍 PASS（见 verification-log）。
- 前端 DOM：`[data-ge-tab="video"]` 第4项、`#geVideoPane`、`#geVideoModal`、`geLoadVideoList/geOpenVideoNpc/geCaptureVideoPoster`。

### 10.3 复核后仍待（非阻塞）

- `getVideoThumb` 官方截图第一次要读 305MB bundle ~1.8s（同 portrait 的 167MB precedent）；只在点开 NPC（Lazy img）触发；记忆驻留（bundleCache）。可选优化：不要提前把 143 张全拉。
- `getVideoThumb` 的缩图 LRU 上限 200 条 232KB≈46MB，可接受；不污染 pngCache。

### 10.4 出包（2027-01-02）

- `npm run dist:win`（设镜像/cache）成功 → `releases/WorldApartNpcAgent-0.26.0-win-portable.exe`，100,100,545 B，FileVersion/ProductVersion 0.26.0，SHA-256 `8B4741C6E18249FCBF141A092624B4A928B37262F280D3CD510807D0DF3A3D21`。
- 数据恢复：`data/` 补回 0 / 保留 800、`data_test/` 补回 0 / 保留 6；`releases/tts-engines/` 已就绪；dist 成功。
- `--test` 便携版冒烟：`/api/status` version 0.26.0/isTest true/dataDir=`releases\data_test`；`/api/game-editor/videos` 466/749/143/26/580；`/api/game-editor/video/ly-10001` Range `bytes=0-1` → 206 `bytes 0-1/30127129` 2B，HEAD → 200 content-length 30127129；CloseMainWindow 后进程全退（0 个残留）。
- 全部离开关闭，未留端口 8790 进程。

---

## 11. 0.26.1 修复（2027-01-02）：视频无声音 + 视频管理页头文案

### 11.1 视频播放没声音 → 接回 Wwise 音轨

- **根因**：`MergedVideoResources~` 的所有 mp4 只有 h264 视频流，**没有音频流**（ffprobe：只有 index0 video）。游戏的声音在
  `WorldApart_Data\StreamingAssets\Audio\GeneratedSoundBanks\Windows\Mandarin\AutoGen\cine_<视频目录>_<段号>.wem`
  （文件号 = `segments.json` 的 `VPath` 冒号后的数字；如 9917079→`cine_9917079_1.wem`，9905012→3 个 `_1/_2/_3.wem`），
  由 Wwise 与视频分轨播放。
- **实测覆盖**：749 个视频中 **168 个有音轨**（留影 143/143 全有；结缘 25/26，仅 `jy-20006` 沈桐桐 0；场景 0）→ **211 条音轨**。
  每段音轨的 `startSec/endSec` 取 `segments.json` 的 StartPTS/EndPTS（与视频时间轴对齐）。
- **实现**：新增 `src/gameEditor/videoAudio.js`：用 vendored `src/gameEditor/vendor/ww2ogg.mjs`（ww2ogg-ts v0.2.0，BSD-3-Clause；随附 `ww2ogg-LICENSE.txt`）把 Wwise Vorbis `.wem`→标准 Ogg Vorbis（纯 JS，**不新增 child_process**；实测
  `aoTuV_603` codebook 正确、`standard` 会 Overread；LRU 64 内存缓存，单文件 426,833 B/23ms）。新增
  `gameEditor.getVideoAudio(audioId)` + `/api/game-editor/video-audio/:id`（`audio/ogg`，单段 Range 206/416/HEAD，`serveBufferRange`）。
  `videoCatalog` 的 video item 加 `audioTracks:[{id,startSec,endSec}]`；`listVideos` 的 video 字段也带。
  前端 `geVideoAudioAttach(tracks)` 为每条建 `Audio`，`geVideoAudioSync` 按住视频 `currentTime` 找活动段 → `audio.currentTime = t-startSec`
  （60ms timer + timeupdate + seeked 触发，±0.25s 对齐）；`volumechange/ratechange` 同步音量/静音/倍速；pause/ended/close 全停。
- **验证**：`npm run test:video-manager` 5 大项 PASS（新增 videoAudio：`OggS`、426,833 B、audio 200/206、unknown 404）；
  browser 实测：开 ly-10001 → `geVideoAudioNodes[0].a` readyState4、duration30.08、未暂停、`a.currentTime≈v.currentTime-1`；
  volume=0.5→a.volume0.5、seek20→a≈20.15、多段 jy-20008 在 t=2 仅第1段播放/t=9 仅第2段播放、关 modal→nodes=0；0 console error。

### 11.2 「视频管理」页头文案按实际功能改写

- `public/app.js` 新增 `geRenderStatusCopy()`（`geActivateSub` 与 `geLoadVideoList` 后调用；`geLoadStatus` 改用它）：
  - `#geStatus`（视频 tab）：`已连接 · 共 1743 位人物 · 466 位有相关视频 · 749 个视频`
  - `#geStatusDetail`（视频 tab）：`视频直接从游戏目录读取（只读）：留影石 143 条 · 结缘 26 条 · NPC 场景视频 580 条；不复制文件，也不会改动游戏文件。`
  - 不再沿用人物设定的「已修改 4 位人物 / 6 个世界模板」「修改会另存到本工具自己的设置里…」；其它 tab 文案不变。
- `public/index.html` 视频搜索 placeholder 改 `搜索 NPC 姓名、称号或编号`。
- 复核：browser 实测视频 tab 两行新文案正确；返回人物设定仍原样。

### 11.3 0.26.1 出包（2027-01-02）

- `releases/WorldApartNpcAgent-0.26.1-win-portable.exe`，100,171,729 B，FileVersion/ProductVersion 0.26.1，SHA-256 `E3964E809A519E38757616132A6BBA66EF360157FDB8561328D7002DEF3CCC29`。
- `--test` 冒烟：version 0.26.1 / isTest true / dataDir `releases\data_test`；videos 466/749、`audioTracks: au-ly-10001-1...`、`video-audio` 200 audio/ogg 426833 OggS、HEAD 200 426833；CloseMainWindow 后 0 残留。
- dist 数据恢复 data 补0留800、data_test 补0留7、tts-engines 已就绪。

---

## 12. 0.26.2 修复（2027-01-02）：原生音量控制置灰 → 弹层自带音量/静音控件

- **根因**：`<video>` 的 mp4 无音轨（音轨走独立 `<audio>`），Chromium 原生 controls 的扬声器/音量控件因此禁用置灰，用户没法拖音量或静音。
  不能靠改 `video.volume` 解锁原生控件（它看的是资源里有没有 audio track）。
- **修法（不动原生播放/进度条/全屏）**：弹层 `ge-video-modal-foot` 底部自带一条可用控件：
  `#geVideoMute`（🔊/🔉/🔇 按钮，静音/解除静音，`aria-label` 同步）+ `#geVideoVolume`（range 0–1 step .01）+ `#geVideoVolumeValue`（100% 文字）。
  `public/app.js`：`geVideoVolumeUpdate/Input/MuteClick`、`geVideoLastVolume`（音量 0 后解除静音恢复上次值）；`volumechange` 同时驱动
  `geVideoAudioVolume`（把 v.volume/muted 同步到所有 `<audio>`）与 UI；`geOpenVideoModal` 里 `geVideoVolumeUpdate()` 初始。
  CSS 用 `video::-webkit-media-controls-volume-control-container / -mute-button {display:none}` 把原生置灰控件藏掉，避免两套。
- **实测（browser）**：初始 100% / 🔊；拖 slider 25% → `v.volume .25` 且 `a.volume .25`；点静音 → `v.muted true`、🔇、0%；
  再点 → muted false、音量回 25%、🔉；再拖 40% → a.volume .4；0 console error。`npm run test:video-manager` 5 项 PASS（加 volume UI 静态断言）。
- **0.26.2 出包（2027-01-02）**：`releases/WorldApartNpcAgent-0.26.2-win-portable.exe`，100,173,780 B，FileVersion/ProductVersion 0.26.2，SHA-256 `DF42DB028FC8DDB5E0A8F5323AAA9A0D214DE215A6BAEEA724C0EE45E77B2DDC`；`--test` 冒烟 version 0.26.2 / isTest true / dataDir data_test / videos 466·749 / audio 200 audio/ogg；CloseMainWindow 后 0 残留。

---

## 13. 0.27.0 整套播放控件统一自绘（2027-01-02）

- **决定**：原生 `<video controls>` 的控件因无音轨无法全部可用，自绘音量单独一块风格割裂 → 去掉 `<video>` 的 `controls`，弹层内做**一整套** `.ge-video-controls`：
  `#geVideoPlay`（▶/⏸ 播放暂停）、`#geVideoTime`（0:00 / 0:32）、`#geVideoProgress`（duration max / timeupdate 更新 / 已缓冲梯度 / 拖拽 seek / pointerdown 期间不覆盖）、
  `#geVideoMute`+`#geVideoVolume`+`#geVideoVolumeValue`（原音量/静音逻辑）、`#geVideoRate`（0.5/0.75/1/1.25/1.5/2x）、`#geVideoFullscreen`（requestFullscreen 弹层容器，fullscreenchange 更新文案）。
- **交互**：视频区单击播放暂停、双击全屏；键盘 Space 播放、←/→ ±5s、m 静音、f 全屏；全屏/esc 正常。所有控件同用 `--accent/--muted` 页面设计 token，无原生/私有 `::-webkit-media-controls` 样式。
- **实测（browser）**：点播放→⏸/paused false→点暂停；progress 设20→currentTime20.3、`0:20 / 0:32`、max32.066667、val20.26；rate 2→playbackRate2（audio同步2）；volume 25/40、mute/unmute 均正常；0 console error。`npm run test:video-manager` 5 项 PASS（加全控件 DOM 静态断言、确认无 native controls）。
- **0.27.0 出包（2027-01-02）**：`releases/WorldApartNpcAgent-0.27.0-win-portable.exe`，100,173,624 B，FileVersion/ProductVersion 0.27.0，SHA-256 `57143DC0C7824D8D6BC3AAB3D49CDF90A83A0E73C09A5AED199B64FBF52A31D1`；`--test` 冒烟 version 0.27.0 / isTest true / dataDir data_test / videos 466·749 / custom=true / nativeAttr=false；CloseMainWindow 后 0 残留。

---

## 14. 0.28.0 视频库分页 + 返回保留滚动位置（2027-01-02）

- **问题**：视频管理 NPC 列表一次渲染 466 张卡（无分页），且进入 NPC 详情后「‹ 返回视频库」会把 `.ge-main` 滚动位置重置到最顶。
- **分页**：`geState.videoPage` / `videoPageSize=24`；`geRenderVideoList()` 对过滤后的 NPC 按 24/页切片，底部与人物设定同款 `.ge-pager`：`#geVideoPrev` / `#geVideoPage`（`1 / 20`）/ `#geVideoNext`；搜索/回车回第 1 页；翻页走 `geVideoGoPage()` 并回顶。466 位 → 20 页（末页 10 位）。
- **返回保留滚动**：`geOpenVideoNpc` 打开前把 `.ge-main.scrollTop` 存进 `geState.videoScrollTop`（进详情照旧回顶）；`geBackToVideoList` 重渲染原页后赋回 scrollTop（+ requestAnimationFrame 兜底），页码同时保持。
- **实测（browser）**：首页 24 卡 · `1 / 20` · 上一页禁用；下一页→`2 / 20` 且 scrollTop 0；滚到 700 点 NPC→详情 scrollTop 0→返回 scrollTop 700、仍 `2 / 20`、24 卡；末页 `20 / 20` 10 卡、下一页禁用；搜「苏倾盏」→1/1 1 卡，清空回 1/20 24 卡；0 console error。
- **0.28.0 出包（2027-01-02）**：`releases/WorldApartNpcAgent-0.28.0-win-portable.exe`，100,174,878 B，FileVersion/ProductVersion 0.28.0，SHA-256 `39F5BA7C840E8C8A71444C5D380279212E74F38EC64F7A7780B4BE42BD0BEBC6`；`--test` 冒烟 version 0.28.0 / isTest true / dataDir data_test / videos 466·749 / pager=true；CloseMainWindow 后 0 残留。

---

## 15. 0.28.1 修复（2027-01-02）：全屏铺满 + 视频库分页数量自适应

- **全屏不铺满**：`:fullscreen` 下 `.ge-video-modal-box` 取消原 92vw/92vh 限制（`width:100vw; height:100vh; padding:0; gap:0`）；`.ge-video-modal-box:fullscreen video` 取消 `max-width:88vw / max-height:80vh`，改 `flex:1 1 0; width:100%; min-height:0; max-width:none; max-height:none; object-fit:contain`，控制条/标题条贴底。browser 实测：全屏 box 856×850 铺满，video 从 753×424 → 856×776，退出后回原尺寸、按钮文案回「全屏」。
- **窗口最大化后分页数量自适应**：`geVideoAutoPageSize()` = `floor((list.clientWidth + 12) / (168 + 12)) * 3`（3 整行，与 `.ge-card-grid` auto-fill 同参数）；`geRenderVideoList` 发现 pageSize 变化时按 firstIndex 换算当前页（不丢位置），`window resize` 120ms 防抖重算并重渲染。实测：宽 856 → 4 列 ×3 = 12/页（`1 / 39`）；模拟 1920 → 9 列 ×3 = 27/页（`1 / 18`），无残行。
- **验证**：`npm run test:video-manager` 5 项 PASS（+ adaptive/fullscreen CSS 静态断言）；browser 实测 0 console error。
- **0.28.1 出包（2027-01-02）**：`releases/WorldApartNpcAgent-0.28.1-win-portable.exe`，100,175,314 B，FileVersion/ProductVersion 0.28.1，SHA-256 `0EEF93A2704563E3245CDECE3F8FC2835C30AB6A0DAE86A44907EE3F351375F9`；`--test` 冒烟 version 0.28.1 / isTest true / dataDir data_test / videos 466·749 / adaptive=true / fullscreenCss=true；CloseMainWindow 后 0 残留。

---

## 16. 0.28.2 修复（2027-01-02）：全屏改沉浸式（视频铺满、控件/标题自动隐藏）

- **问题**：0.28.1 全屏仍把 `.ge-video-controls` 和左下角 `.ge-video-modal-foot` 留在文档流里，各占一行，video 被压到 856×776（不是真全屏）。
- **修法**：`:fullscreen` 下 video 改 `position:absolute; inset:0; width:100%; height:100%; object-fit:contain`，真正铺满 100vw×100vh；`.ge-video-controls`/`.ge-video-modal-foot`/`.ge-video-modal-close` 改绝对定位浮层（底部渐变底、z-index 2/3），不再占视频空间。
  新增 `geVideoFsWake()/geVideoFsStop()` + `.ge-video-fs-idle`：全屏播放中 2.2s（`GE_VIDEO_FS_IDLE_MS`）无操作自动隐藏三层（opacity 0、pointer-events none、cursor none），`mousemove`/`pointerdown`/按键/play/pause 唤醒并重置，暂停时保持显示，退出全屏/关弹层清理。
- **实测（browser）**：全屏 box 856×850、video 856×850（0.28.1 为 856×776）；500ms 时 controls opacity 1；静置 2.6s 后 `.ge-video-fs-idle`、controls/foot/close opacity 0、cursor none；mousemove 后 class 移除、opacity 1；exit 后按钮回「全屏」、class 清除。
- **测试**：`npm run test:video-manager` 5 项 PASS（+ auto-hide 静态断言）。
- **0.28.2 出包（2027-01-02）**：`releases/WorldApartNpcAgent-0.28.2-win-portable.exe`，100,174,561 B，FileVersion/ProductVersion 0.28.2，SHA-256 `D741448CBFD16ED237DC9534C33887969C57FCB8409A23F199BC5773F63554B5`；`--test` 冒烟 version 0.28.2 / isTest true / dataDir data_test / videos 466·749 / autohide=true / fullscreen=true；CloseMainWindow 后 0 残留。
