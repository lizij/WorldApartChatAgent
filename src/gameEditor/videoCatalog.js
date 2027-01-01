/**
 * 游戏编辑器「视频管理」子 tab 的视频索引。
 *
 * 从游戏目录原地读（不导出、不拷文件）：
 *  - 留影石：tbmemoriaentry(category=1) → shooting_id → tbminigameshooting.id → imagineResId
 *             → MergedVideoResources~\cine\<imagineResId>\Video_cine_<imagineResId>_bank_1.mp4
 *  - 结缘：tbmemoriaentry(category=2) → 用 segments.json 的 SourceIdentifier 原目录名匹配 → cine\9905xxx\
 *  - NPC 场景视频：spaces\<spaceId>\npc_<npcId>\b*.mp4（目录名就是 npcId）
 * 统计口径（2027-01-02 复核）：466 位实名 NPC / 749 张视频卡（去重，npc_0 的 13 条已剔除）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { displayText } from './catalog.js';

export const VIDEO_GROUP_KEYS = ['liuying', 'jieyuan', 'scene'];
export const VIDEO_GROUP_LABELS = { liuying: '留影石', jieyuan: '结缘', scene: 'NPC 场景视频' };

function toNumber(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function readSegMeta(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    const timebase = toNumber(j.Timebase);
    const names = new Set();
    const segments = (j.Segments || []).map((s) => {
      const src = String(s.SourceIdentifier || '');
      const tail = src.split('/').pop() || '';
      const nm = tail.split('#')[0];
      if (nm) names.add(nm);
      const vm = /:(\d+)(?:_loop)?$/.exec(String(s.VPath || ''));
      return {
        num: vm ? Number(vm[1]) : null,
        startSec: timebase ? toNumber(s.StartPTS) / timebase : 0,
        endSec: timebase ? toNumber(s.EndPTS) / timebase : 0,
      };
    });
    const p = j.Parameters || {};
    return {
      durationSec: timebase ? Math.round((toNumber(j.TotalDurationPTS) / timebase) * 1000) / 1000 : 0,
      width: toNumber(p.Width),
      height: toNumber(p.Height),
      names: [...names],
      sourceText: (j.Segments || []).map((s) => String(s.SourceIdentifier || '')).join(' | '),
      segments,
    };
  } catch {
    return null;
  }
}

function mp4Files(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.mp4'))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  } catch {
    return [];
  }
}

function pushItem(npcMap, npcId, key, item) {
  let n = npcMap.get(npcId);
  if (!n) {
    n = { id: npcId, groups: { liuying: [], jieyuan: [], scene: [] } };
    npcMap.set(npcId, n);
  }
  n.groups[key].push(item);
}

/**
 * 构建视频索引。返回的 byId Map 不可 JSON 序列化，是服务端内部白名单（id → {filePath, thumbAssetPath, ...}）。
 * @param {string} gameRoot
 * @param {object} catalog loadCatalog() 的返回值
 */
export function buildVideoIndex(gameRoot, catalog) {
  const videoRoot = path.join(gameRoot, 'WorldApart_Data', 'StreamingAssets', 'MergedVideoResources~');
  const cineRoot = path.join(videoRoot, 'cine');
  const spacesRoot = path.join(videoRoot, 'spaces');
  if (!fs.existsSync(cineRoot) || !fs.existsSync(spacesRoot)) {
    throw new Error('找不到视频目录：' + videoRoot);
  }

  const npcMap = new Map();
  const byId = new Map();
  const missing = [];
  const entries = Array.isArray(catalog.memoriaEntries) ? catalog.memoriaEntries : [];
  const shoots = Array.isArray(catalog.minigameShooting) ? catalog.minigameShooting : [];
  const shootById = new Map(shoots.map((x) => [Number(x.id), x]));

  // 视频 mp4 是无音轨的；声音在 Wwise 的 AutoGen/cine_<目录名>_<段号>.wem（同段号对应 segments.json 的 VPath 后缀）。
  const audioRoot = path.join(gameRoot, 'WorldApart_Data', 'StreamingAssets', 'Audio', 'GeneratedSoundBanks', 'Windows', 'Mandarin', 'AutoGen');
  const audioByDirNum = new Map(); // `${dir}|${num}` -> filename
  try {
    for (const fname of fs.readdirSync(audioRoot)) {
      if (!fname.toLowerCase().endsWith('.wem')) continue;
      const m = /^cine_(.+?)_(\d+)(?:_loop)?\.wem$/i.exec(fname);
      if (m) audioByDirNum.set(`${m[1]}|${Number(m[2])}`, fname);
    }
  } catch {}
  const audioById = new Map();
  const makeAudioTracks = (dirName, meta, videoId) => {
    const out = [];
    for (const sg of meta?.segments || []) {
      if (!sg.num) continue;
      const fname = audioByDirNum.get(`${dirName}|${sg.num}`);
      if (!fname) continue;
      const aid = `au-${videoId}-${sg.num}`;
      if (!audioById.has(aid)) {
        const fp = path.join(audioRoot, fname);
        try { audioById.set(aid, { filePath: fp, size: fs.statSync(fp).size }); } catch { continue; }
      }
      out.push({ id: aid, startSec: sg.startSec, endSec: sg.endSec });
    }
    return out;
  };

  // 先把 cine 下全部 segments.json 读一遍（~0.5s，只此一次）：留影/结缘共用，别在循环内重复读。
  const cineMeta = new Map();
  for (const d of fs.readdirSync(cineRoot, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const dir = path.join(cineRoot, d.name);
    const files = mp4Files(dir);
    if (!files.length) continue;
    cineMeta.set(d.name, readSegMeta(path.join(dir, files[0] + '.segments.json')) || { durationSec: 0, width: 0, height: 0, names: [], sourceText: '' });
  }

  const makeItem = (id, kind, title, meta, extra = {}) => {
    const o = {
      id,
      kind,
      title: String(title || ''),
      durationSec: meta?.durationSec || 0,
      width: meta?.width || 0,
      height: meta?.height || 0,
      size: 0,
      ...extra,
    };
    return o;
  };

  // —— 留影石：只认 tbmemoriaentry cat1 → tbminigameshooting.imagineResId → cine/<imagineResId> ——
  const seenLiu = new Set();
  for (const e of entries.filter((x) => Number(x.category) === 1)) {
    const s = shootById.get(Number(e.shooting_id));
    const im = s ? String(s.imagineResId) : '';
    const dir = im ? path.join(cineRoot, im) : '';
    const files = dir ? mp4Files(dir) : [];
    if (!files.length) {
      missing.push({
        npcId: Number(e.npc_id),
        npcName: displayText(catalog.baseById.get(Number(e.npc_id))?.npcName || ''),
        entryId: Number(e.id),
        shootingId: Number(e.shooting_id),
        imagineResId: im,
        reason: '无视频目录',
      });
      continue;
    }
    if (seenLiu.has(im)) continue; // 9917073：100231 咪咪的两条 entry 指向同目录 → 只列一张卡
    seenLiu.add(im);
    const file = files[0];
    const meta = cineMeta.get(im) || { durationSec: 0, width: 0, height: 0, names: [], sourceText: '' };
    const kf = (s?.keyFrames || []).find((k) => k && k.actionImgResPath);
    const item = makeItem(`ly-${Number(e.id)}`, 'liuying', s?.replayButtonName?.['zh-Hans'] || `留影·${e.title?.['zh-Hans'] || ''}`, meta, {
      entryId: Number(e.id),
      imagineResId: im,
      size: fs.statSync(path.join(dir, file)).size,
      hasThumb: !!kf,
    });
    item.filePath = path.join(dir, file);
    item.thumbAssetPath = kf ? String(kf.actionImgResPath) : '';
    item.audioTracks = makeAudioTracks(im, meta, item.id);
    byId.set(item.id, item);
    pushItem(npcMap, Number(e.npc_id), 'liuying', item);
  }

  // —— 结缘：cat2 没有数字字段，用 SourceIdentifier 的原目录名对 NPC 名 ——
  // 目录名写法与 NPC 名有 3 个不一致，这里是按本版本数据实测的别名修正（其余用包含匹配；匹配不到就跳过不抛）。
  const jieyuanAlias = { 9905002: 120101, 9905011: 110402, 9905017: 103121 };
  const cat2 = entries.filter((x) => Number(x.category) === 2);
  const usedJieyuan = new Set();
  const jieyuanNameMatch = new Map(); // dirName -> npcId
  for (const e of cat2) {
    const id = Number(e.npc_id);
    const nm = displayText(catalog.baseById.get(id)?.npcName || '');
    if (!nm) continue;
    for (const [dirName, meta] of cineMeta) {
      if (usedJieyuan.has(dirName)) continue;
      const blob = meta.sourceText || '';
      if (blob.includes('结缘') && blob.includes(nm)) {
        jieyuanNameMatch.set(dirName, id);
        usedJieyuan.add(dirName);
        break;
      }
    }
  }
  for (const [dirName, npcId] of Object.entries(jieyuanAlias)) {
    if (!usedJieyuan.has(dirName)) {
      jieyuanNameMatch.set(dirName, npcId);
      usedJieyuan.add(dirName);
    }
  }
  for (const e of cat2) {
    const id = Number(e.npc_id);
    let dirName = '';
    for (const [d, v] of jieyuanNameMatch) if (v === id) dirName = d;
    const dir = dirName ? path.join(cineRoot, dirName) : '';
    const files = dir ? mp4Files(dir) : [];
    if (!files.length) continue; // 不阻塞：这一条不显示
    const file = files[0];
    const meta = cineMeta.get(dirName) || { durationSec: 0, width: 0, height: 0, names: [], sourceText: '' };
    const item = makeItem(`jy-${Number(e.id)}`, 'jieyuan', '结缘影像', meta, {
      entryId: Number(e.id),
      imagineResId: dirName,
      size: fs.statSync(path.join(dir, file)).size,
      hasThumb: false,
    });
    item.filePath = path.join(dir, file);
    item.thumbAssetPath = '';
    item.audioTracks = makeAudioTracks(dirName, meta, item.id);
    byId.set(item.id, item);
    pushItem(npcMap, id, 'jieyuan', item);
  }

  // —— NPC 场景视频：spaces/<spaceId>/npc_<npcId>/b*.mp4，目录名就是 npcId ——
  for (const sd of fs.readdirSync(spacesRoot, { withFileTypes: true })) {
    if (!sd.isDirectory()) continue;
    const spaceId = toNumber(sd.name);
    const spaceDir = path.join(spacesRoot, sd.name);
    let subs = [];
    try { subs = fs.readdirSync(spaceDir, { withFileTypes: true }); } catch { continue; }
    for (const nd of subs) {
      if (!nd.isDirectory() || !nd.name.startsWith('npc_')) continue;
      const npcId = toNumber(nd.name.slice(4));
      if (!npcId) continue; // npc_0 是占位，不展示（见 handler 顶层 ignored）
      const dir = path.join(spaceDir, nd.name);
      const files = mp4Files(dir);
      for (const file of files) {
        const stem = file.slice(0, -4);
        const meta = readSegMeta(path.join(dir, file + '.segments.json')) || { durationSec: 0, width: 0, height: 0, names: [] };
        const title = meta.names.length ? meta.names.slice(0, 3).join(' / ') : stem;
        const id = `sc-${npcId}-${spaceId}-${stem}`;
        const item = makeItem(id, 'scene', title, meta, {
          spaceId,
          size: fs.statSync(path.join(dir, file)).size,
          hasThumb: false,
        });
        item.filePath = path.join(dir, file);
        item.thumbAssetPath = '';
        item.audioTracks = [];
        byId.set(id, item);
        pushItem(npcMap, npcId, 'scene', item);
      }
    }
  }

  // —— 汇总 NPC 视图（只含至少有一条视频的 NPC；姓名来自 tbnpcbasecfg，不在表里用「NPC <id>」）——
  const npcs = [];
  let videoCount = 0;
  for (const [id, n] of [...npcMap.entries()].sort((a, b) => a[0] - b[0])) {
    const b = catalog.baseById.get(id);
    const groups = [];
    const counts = {};
    for (const key of VIDEO_GROUP_KEYS) {
      const arr = n.groups[key] || [];
      if (!arr.length) continue;
      counts[key] = arr.length;
      videoCount += arr.length;
      groups.push({ key, label: VIDEO_GROUP_LABELS[key], videos: arr.map((v) => ({
        id: v.id, title: v.title, durationSec: v.durationSec, width: v.width, height: v.height,
        size: v.size, hasThumb: !!v.hasThumb, audioTracks: v.audioTracks || [],
      })) });
    }
    npcs.push({
      id,
      name: b ? displayText(b.npcName) : `NPC ${id}`,
      title: b ? displayText(b.npcTitle) : '',
      hasPortrait: !!(b && b.portraitIcon),
      videoCount: Object.values(counts).reduce((s, x) => s + x, 0),
      counts,
      groups,
    });
  }

  return { root: videoRoot, total: npcs.length, videoCount, npcs, missing, byId, audioById };
}
