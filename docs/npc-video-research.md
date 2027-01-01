# 《不问凡尘》NPC 视频数据调研（留影石 / 结缘）

> 调研日期：2027-01-02
> 游戏目录：`C:\Program Files (x86)\Steam\steamapps\common\A1`

## 0. 结论速览

- 全部视频本体就在 **`WorldApart_Data\StreamingAssets\MergedVideoResources~`**（注意目录名末尾有 `~`）：
  2,837 个 `.mp4` + 2,835 个 `.mp4.segments.json`，共 5,672 个文件、38,249,500,655 字节（约 35.6 GiB）。
  都是普通 H.264 MP4（2560×1440 / 30fps），可以脱离游戏直接用播放器打开。
- **留影石**（忆海回溯「留影」）的视频在 `MergedVideoResources~\cine\<imagineResId>\Video_cine_<imagineResId>_bank_1.mp4`；
  链路：`tbmemoriaentry.category == 1` → `shooting_id` → `tbminigameshooting.id` → `imagineResId`。
  共 147 条收录、49 个 NPC（每人 3 条）；144 条/143 个目录有实际视频（3 条柳秀娘缺视频，另有 1 个目录无条目引用）。
- **结缘**（结缘影像）的视频在 `MergedVideoResources~\cine\9905xxx\Video_cine_9905xxx_bank_1.mp4`；
  `tbmemoriaentry.category == 2` 的 26 条，按 `SourceIdentifier` 里的原始目录名（`结缘-<名字>`）一对一匹配 26 个 NPC；
  另有 1 个通用「结道侣」视频 `cine\9905100`（不在条目表里）。27 个目录、1,424,495,136 字节。
- 根目录的 **`VideoPackFilePlan.json`** 是全量视频文件清单（5,672 条，`RelativePath` 相对 `MergedVideoResources~`，含 `Size` 等字段）。
- 数据表来自 YooAsset `DefaultPackage_1.0.json` 指向的 `defaultpackage_assets_luban_data.bundle`（`8001af00ab738fbaf0d83ec39e436520.bundle`）里的 TextAsset，不在 `data.unity3d`。

## 1. 视频文件本体：`MergedVideoResources~`

```
WorldApart_Data\StreamingAssets\MergedVideoResources~\
├─ cine\<数字id>\Video_cine_<数字id>_bank_<n>.mp4     （+ 同名 .mp4.segments.json）
├─ spaces\<spaceId>\
│   ├─ Video_spaces_<spaceId>_bank_<n>.mp4
│   ├─ mask\b<n>.mp4
│   └─ npc_<npcId>\b<n>.mp4            ← NPC 场景待机/互动视频（另一类 NPC 相关视频）
└─ worldboss\settlement\settle_bg.mp4
    worldboss\transitions\ritual_victory.mp4
```

| 子目录 | 子目录数 | mp4 数 | 大小（含 json） |
| --- | ---: | ---: | ---: |
| `cine` | 1,174 | 1,199 | 22,589,776,592 B |
| `spaces` | 972 | 1,636 | 15,655,316,919 B |
| `worldboss` | 2 | 2 | 4,407,144 B |
| **合计** | **2,148** | **2,837**（+2,835 json） | **38,249,500,655 B** |

### 1.1 `VideoPackFilePlan.json`

位于游戏根目录（`A1\VideoPackFilePlan.json`，1,010,786 字节）：

- `Version: 3`、`MaxResourceTag: 3`、`ReferenceCount: 5746`，还有 `SelectionFingerprint` / `Fingerprint`。
- `Files[]` 5,672 条，字段：`RelativePath`（相对 `MergedVideoResources~`）、`Size`、`Keep`、`ContentRealm`、`RealmLimit`。
- 条目数和实际文件数一一对得上（2,837 mp4 + 2,835 segments.json）。可当全量清单/校验用；但它**不含 NPC / 分类信息**，要分类得看 `segments.json` 或数据表。

### 1.2 `.mp4.segments.json`：分类的金矿

每个 mp4 旁都有一份同名 `.mp4.segments.json`（带 BOM 的 JSON）：`Version`（v12）、`Timebase`、`Parameters`
（Width/Height/FrameRate/CodecName）、`Segments[]`（`VPath`、`SourceIdentifier`、`FrameCount`、`StartPTS`、`EndPTS`）、`TotalDurationPTS`。

`SourceIdentifier` 保留了开发时原始路径，例如：

```
Assets/ResTemp/RawVideoResources~/cine/留影石-普通NPC2/苏倾盏/9917079_1#fp=76377156:...
Assets/ResTemp/RawVideoResources~/cine/物料9/忘忧结缘/9905005_1_loop#fp=11508457:...
Assets/ResTemp/RawVideoResources~/cine/memoria/760001_1_loop#...
```

全量扫一遍 `SourceIdentifier` 就能不靠数据表分类：

- 含 `留影` → **144 个目录**（都是 `cine`），即留影石视频；
- 含 `结缘` → **27 个目录**（都是 `cine`），即结缘视频；
- `cine/760001` → 忆海回溯的 UI 通用视频（见 §3.3）。

### 1.3 其它容易混淆的目录

- `WorldApart_Data\StreamingAssets\yoo\RawFilePackage\`：2,788 个 hash 名 mp4、8,695,706,913 字节。走
  `RawFilePackage_1.0.json` 的 `AssetPath → BundleID → BundleList[].FileHash → <FileHash>.mp4` 对应；绝大多数是
  `Assets/Res/Character/Monster`（2,525）、`Player`（59）、`CG`（149）、`VideoEffects`（29）等，**没有**留影石/结缘。
- `WorldApart_Data\StreamingAssets\VideoHealthCheck.mp4`（215,838 B）：视频播放健康检查用。
- `WorldApart_Data\StreamingAssets\ffmpeg~\ffprobe.exe` / `ffmpeg.exe`：游戏自带，可用来验证（实测 H.264/2560×1440/30fps）。
- `VLC\` 是内嵌的 libvlc 运行库，没有独立播放器 exe。

## 2. 数据表在哪、怎么读

405 张 Luban 表不在 `data.unity3d`，在 YooAsset 的 DefaultPackage：

1. 读 `WorldApart_Data\StreamingAssets\yoo\DefaultPackage\DefaultPackage_1.0.json`（9.5 MB 明文 manifest）。
2. `AssetList` 里找 `AssetPath` 以 `Assets/Luban/Data/tbmemoriaentry.json` 结尾的项 → 记 `BundleID` → `BundleList[BundleID].FileHash`
   → 实际文件 `DefaultPackage\<FileHash>.bundle`。
3. 这些表的 bundle 是 `8001af00ab738fbaf0d83ec39e436520.bundle`
   （`defaultpackage_assets_luban_data.bundle`，33,425,455 B）。文件头是 24 字节 `A1BNDLHP` 壳 + UnityFS；
   解出 TextAsset 两份同名（`.json` 可读 vs `.bytes` Luban 二进制），要取文本以 `[` 开头那份。
4. 仓库现成解析：`src/gameEditor/unityFs.js` 的 `parseUnityFsTextAssets`（游戏编辑器正在用同一套）。

本次用到的关键表（JSON 行数）：

| 表 | 行数 | 关键字段 |
| --- | ---: | --- |
| `tbmemoriaentry` | 344 | `id, category, npc_id, shooting_id(只 cat1), dialogue_id(只 cat4), event_quest_id/realm(只 cat3), title, locked_hint, sort` |
| `tbminigameshooting` | 151 | `id, imagineResId, npcId, gameTime, gameStartOffsetTime, gameEndOffsetTime, maxShootingTimes, targetCountToWin, zoomRatio, keyFrames[], replayButtonName` |
| `tbconstants.memoria` | 1 | `MEMORIA_VIDEO_GROUP_ID:760001`, `MEMORIA_HUB_VIDEO_CLIP_ID:1`, `MEMORIA_SHOOTING_VIDEO_CLIP_ID:2`, `MEMORIA_DAO_VIDEO_CLIP_ID:3`, `MEMORIA_ADVENTURE_VIDEO_CLIP_ID:4`, `MEMORIA_FRIEND_VIDEO_CLIP_ID:5` |
| `tbconstants.shooting` | 1 | `SHOOTING_GROUP_PHOTO_NPC:103131`, ... |
| `tbscenevideoresource` | 18 | `sceneId → bindings[].videoName`（场景背景循环） |
| `SpaceNpcVideoResource`（Imagine/Datas） | 207 | `npcId, spaceId, name, isEntryResource, raw, high_video, video`（NPC 场景视频） |

`tbmemoriaentry.category` 分布：**1=留影 147 条、2=结缘 26 条、3=奇遇 64 条、4=故交 107 条**。
`tbstrconfig.memoria` 的 `MEMORIA_LM_SHOOTING=留影`、`MEMORIA_LM_DAO=结缘`、`MEMORIA_LM_ADV=奇遇`、`MEMORIA_LM_FRIEND=故交`。
（`tbmemoriabondtype` 是「关系事件文案」表，不是视频表；别被名字骗了。）

## 3. 留影石 与 结缘 的逐条映射

### 3.1 留影石（case `tbmemoriaentry.category == 1`）

```
tbmemoriaentry (category=1) : id / npc_id / shooting_id / title / locked_hint
        │ shooting_id == tbminigameshooting.id
        ▼
tbminigameshooting : id / npcId / imagineResId / replayButtonName（留影·卷一…）
        │ imagineResId = 目录名
        ▼
MergedVideoResources~\cine\<imagineResId>\Video_cine_<imagineResId>_bank_1.mp4
（+ .mp4.segments.json；SourceIdentifier 里还能看到「留影石-普通NPC2/苏倾盏」这类原路径）
```

样例：`entry 10001 → npc 100000 苏倾盏 → shooting 1 → imagineResId 9917079 → cine\9917079\Video_cine_9917079_bank_1.mp4`（30,127,129 B，32.07s）。

覆盖：**147 条 = 49 个 NPC × 3 条（之一/之二/之三）**。逐条 join 后 **144 条有实际目录（143 个不同目录）**：
- 3 条缺视频：entry 11014/11015/11016，NPC 100001 柳秀娘，shooting 1014/1015/1016 → imagineResId 50001/50002/50003（`cine` 下无此目录）。
- `cine/9917075` 没有任何条目引用（tbminigameshooting 1091，NPC 100231 咪咪，replayButtonName 留影·卷三）；属数据遗留。
- `9917073` 被 100231 咪咪的两条 entry（10005、11089）重复引用（data 原样如此）。
- 留影目录总大小 3,584,607,806 B（144 目录，144 个 mp4），总时长约 4,672.7s。

### 3.2 结缘（case `tbmemoriaentry.category == 2`）

`tbmemoriaentry` 结缘条没有 `shooting_id`，只有 `npc_id` 和 `locked_hint`（「与X结为道侣后收录」）。
视频目录是一批固定的 `cine\9905xxx`，**用 `segments.json` 的 SourceIdentifier 里的原始目录名**（`.../cine/结缘/F01芊儿/9905001_1_loop`、`.../物料4/结缘-赤遥/...` 等）和 NPC 名字对。
26 条对 26 个 NPC，一一对应：

| entry | npc_id | NPC | 目录 |
| ---: | ---: | --- | ---: |
| 20001 | 193401 | 芊儿 | 9905001 |
| 20002 | 120101 | 慕云栖 | 9905002 |
| 20003 | 100304 | 寒玥 | 9905003 |
| 20004 | 191401 | 赤遥 | 9905004 |
| 20005 | 150101 | 念乔 | 9905007 |
| 20006 | 194401 | 沈桐桐 | 9905010 |
| 20007 | 110402 | 柳婵 | 9905011 |
| 20008 | 100000 | 苏倾盏 | 9905012 |
| 20009 | 190401 | 云嫣 | 9905009 |
| 20010 | 103112 | 窦苞 | 9905013 |
| 20011 | 160101 | 墨巧巧 | 9905008 |
| 20012 | 190102 | 李清月 | 9905014 |
| 20013 | 110201 | 莲心 | 9905015 |
| 20014 | 140041 | 索雅 | 9905016 |
| 20015 | 103121 | 蓝璟瑜 | 9905017（原目录名 `结缘-deepseek`） |
| 20016 | 100111 | 纪澜之 | 9905018 |
| 20017 | 202301 | 梁兑水 | 9905019 |
| 20018 | 191803 | 灼无衍 | 9905020 |
| 20019 | 100221 | 章籽梦 | 9905021 |
| 20020 | 100121 | 纪小蝶 | 9905022 |
| 20021 | 202102 | 柳画沙 | 9905023 |
| 20022 | 110032 | 谢锦雪 | 9905024 |
| 20023 | 190032 | 薛如意 | 9905026 |
| 20024 | 150041 | 沈秋娘 | 9905025 |
| 20025 | 103131 | 兔娘 | 9905035 |
| 20026 | 130302 | 忘忧 | 9905005 |

- 另有 **`cine\9905100`**：`SourceIdentifier` 是 `.../cine/结缘/9905100-结道侣/...`，通用「结道侣」过场，**不属于单个 NPC**，条目表里没有。
- 27 个目录合计 1,424,495,136 B（27 mp4），约 1,763s。`源目录名` 有 3 个与 NPC 名写法查不到，要靠上表/邻近项：`F02云栖`→慕云栖、`柳禅`→柳婵、`deepseek`→蓝璟瑜。

### 3.3 `MEMORIA_VIDEO_GROUP_ID=760001`：别当成 `cine\760001`

`tbconstants.memoria.MEMORIA_VIDEO_GROUP_ID=760001` + 5 个 clip id = 忆海回溯的通用 UI 视频组：
`cine\760001\Video_cine_760001_bank_1.mp4`（31,522,484 B）的 5 个 segment 依次是
`760001_1_loop`~`760001_5_loop`（对应 HUB / 留影 / 结缘 / 奇遇 / 故交 的标题背景，`SourceIdentifier` 是 `cine/memoria/...`）。
它是全站通用的，不是某个 NPC 的，也不是留影/结缘的具体条目。

## 4. 另一类：NPC 场景视频 `spaces\<spaceId>\npc_<npcId>`

- `MergedVideoResources~\spaces\<spaceId>\npc_<npcId>\b1.mp4` + `.segments.json`：**489 个 `npc_*` 目录、593 个 mp4、5,761,865,482 B**（467 个不同 npcId）。
- 由 `Imagine/Datas/SpaceNpcVideoResource.json`（207 条，字段 `npcId, spaceId, name, isEntryResource, raw, high_video, video`）描述；
  `SourceIdentifier` 末尾的 `idle` / `idle_married_classic_1` 等就是 `name`（含道侣态变体）。
- 同层 `mask\b*.mp4`（272 个目录）是遮罩、`Video_spaces_<spaceId>_bank_<n>.mp4` 是场景背景；`tbscenevideoresource` 管场景选片。
- 另外 `SpaceVideoResource`、`DialogueVideoResource`、`EnterVideo` 等 Imagine 数据里还有 tos 远程地址的素材库，不在本地文件里，别混。

## 5. 已做的独立导出

在 `C:\Users\lizij\AppData\Local\Temp\opencode\npc-video-export\` 已生成可直接点开的目录：

```
npc-video-export\
├─ 留影石\<npcId>_<名字>\<entryId>_<之N>.mp4     144 个 mp4（48 个 NPC 的 144 条收录去重后 143 个 + 1 个无引用 9917075）
├─ 结缘\<npcId>_<名字>\<entryId>_结缘影像.mp4    26 个 NPC 各 1
├─ 结缘\_通用_结道侣\9905100_结道侣.mp4
├─ index.json  index.csv  index.html  （index.html 可直接 <video> 预览）
└─ 留影石.m3u  结缘.m3u  （VLC 等播放器打开）
```

合计 171 个 mp4、5,009,102,942 B。原始文件一个字节都没改；也无需任何解密——直接 `copy` 出来就是普通 H.264 MP4。
（完整逐条映射含 size/duration 在 `npc-video-export\index.json`。）
