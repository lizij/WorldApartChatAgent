/**
 * 游戏编辑器 v1 服务：世界设定 + 人物设定。
 *
 * 读「当前游戏数据」当原版基线（catalog.js），读/写 `local.ai-timeout` 的 Luban 表补丁
 * （patchStore.js）。所有入口只由本机管理页调用（server.js 的 /api/game-editor/*）。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { loadCatalog, normalizeGameRoot, looksLikeGameRoot, LANGS, displayText } from './catalog.js';
import { getPromptLabel } from './promptLabels.js';
import { getPortraitPng, getTextureThumbPng } from './portrait.js';
import { buildVideoIndex } from './videoCatalog.js';
import { wemToOgg } from './videoAudio.js';
import * as store from './patchStore.js';

const I18N_FIELDS = [
  { key: 'propPlot', table: 'tbnpcbasecfg', label: '背景与身世' },
  { key: 'speakStyle', table: 'tbnpcaipersona', label: '说话风格' },
  { key: 'hiddenPersona', table: 'tbnpcaipersona', label: '隐藏人设（实验）' },
  { key: 'hiddenTrigger', table: 'tbnpcaipersona', label: '隐藏触发（实验）' },
  { key: 'overDrive', table: 'tbnpcaipersona', label: '特殊指令（实验）' },
  { key: 'daoCompanionGreeting', table: 'tbnpcaipersona', label: '道侣问候' },
];
const PERSONA_TEXT_KEYS = I18N_FIELDS.filter((f) => f.table === 'tbnpcaipersona').map((f) => f.key);
const TIER_FIELDS = [
  { key: 'attitudeByIntimacy', label: '关系态度' },
  { key: 'daoCompanionAttitudeByIntimacy', label: '道侣关系态度' },
];
const PERSONA_ALL_KEYS = [
  ...PERSONA_TEXT_KEYS,
  'usePersonalIntimacyAttitude',
  ...TIER_FIELDS.map((x) => x.key),
];
const MAX_TEXT = 24000;
const SPEAK_STYLE_MAX = 8000;

function deepEq(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) if (!deepEq(a[i], b[i])) return false;
    return true;
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) if (!deepEq(a[k], b[k])) return false;
    return true;
  }
  return false;
}

function langView(baseVal, overrideVal) {
  const b = baseVal && typeof baseVal === 'object' ? baseVal : {};
  const o = overrideVal && typeof overrideVal === 'object' ? overrideVal : null;
  const values = {};
  let isCustom = false;
  for (const lang of LANGS) {
    const base = typeof b[lang] === 'string' ? b[lang] : b[lang] == null ? '' : String(b[lang]);
    const saved = o && typeof o[lang] === 'string' ? o[lang] : base;
    const c = saved !== base;
    if (c) isCustom = true;
    values[lang] = { base, saved, isCustom: c };
  }
  return { values, isCustom };
}

function tiersView(baseArr, overrideArr) {
  const base = Array.isArray(baseArr) ? baseArr : [];
  const over = Array.isArray(overrideArr) ? overrideArr : null;
  const toMap = (arr) => {
    const m = new Map();
    if (Array.isArray(arr)) for (const it of arr) if (Array.isArray(it)) m.set(Number(it[0]), it[1] || {});
    return m;
  };
  const bm = toMap(base);
  const om = over ? toMap(over) : null;
  const tiers = [];
  for (const tier of [...bm.keys()].sort((a, b) => a - b)) {
    const lv = langView(bm.get(tier), om ? om.get(tier) : null);
    tiers.push({ tier, values: lv.values, isCustom: lv.isCustom });
  }
  return { tiers, isCustom: tiers.some((t) => t.isCustom) };
}

function boolView(base, override) {
  const b = base === true;
  const s = override !== undefined ? override === true : b;
  return { base: b, saved: s, isCustom: s !== b };
}

function npcIsCustom(fields) {
  return fields.some((f) => {
    if (f.kind === 'lang' || f.kind === 'bool') return f.isCustom;
    if (f.kind === 'tiers') return f.isCustom;
    return false;
  });
}

function buildNpcView(cat, state, idRaw) {
  const id = Number(idRaw);
  const base = cat.baseById.get(id);
  if (!base) return null;
  const person = cat.personaById.get(id) || null;
  const bRow = store.findRow(state, 'tbnpcbasecfg', id);
  const pRow = store.findRow(state, 'tbnpcaipersona', id);

  const fields = [];
  const pv = langView(base.propPlot, bRow && bRow.propPlot);
  fields.push({ key: 'propPlot', kind: 'lang', label: I18N_FIELDS[0].label, ...pv });

  if (person) {
    for (const def of I18N_FIELDS.filter((f) => f.table === 'tbnpcaipersona')) {
      if (!(def.key in person)) continue;
      const v = langView(person[def.key], pRow && pRow[def.key]);
      fields.push({ key: def.key, kind: 'lang', label: def.label, ...v });
    }
    const uv = boolView(person.usePersonalIntimacyAttitude, pRow ? pRow.usePersonalIntimacyAttitude : undefined);
    fields.push({ key: 'usePersonalIntimacyAttitude', kind: 'bool', label: '个人关系态度开关', ...uv });
    for (const tf of TIER_FIELDS) {
      if (!(tf.key in person)) continue;
      const tv = tiersView(person[tf.key], pRow && pRow[tf.key]);
      fields.push({ key: tf.key, kind: 'tiers', label: tf.label, ...tv });
    }
  }
  return {
    id,
    name: displayText(base.npcName),
    title: displayText(base.npcTitle),
    gender: base.gender,
    hasPersona: !!person,
    isCustom: npcIsCustom(fields),
    portrait: Number(id) > 0 ? base.portraitIcon || '' : '',
    fields,
  };
}

function customNpcSet(cat, state) {
  const set = new Set();
  for (const r of store.rowsOf(state, 'tbnpcbasecfg')) set.add(Number(r.id));
  for (const r of store.rowsOf(state, 'tbnpcaipersona')) set.add(Number(r.npcId));
  return set;
}

function getLegacyGameRoot() {
  try {
    const p = path.join(os.homedir(), 'AppData', 'Local', 'WorldApart.AI.Editor', 'settings.json');
    const d = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (d && typeof d.gameRoot === 'string' && looksLikeGameRoot(normalizeGameRoot(d.gameRoot))) return normalizeGameRoot(d.gameRoot);
  } catch {}
  return '';
}

export function createGameEditorService({ config, logger } = {}) {
  let cacheRoot = '';
  let cacheCatalog = null;
  let cacheAt = 0;
  let cacheVideo = null;
  let cacheVideoRoot = '';
  let cacheVideoCatalog = null;

  function gameRootFromConfig() {
    const c = config?.get ? config.get() : {};
    const env = (process.env.WFC_GAME_EDITOR_GAME_ROOT || '').trim();
    if (env) return { root: normalizeGameRoot(env), source: 'env' };
    const cr = c?.gameEditor?.gameRoot || '';
    if (cr) return { root: normalizeGameRoot(cr), source: 'config' };
    return { root: '', source: 'none' };
  }

  function tryCatalog(root) {
    if (!root) return { catalog: null, error: '未设置游戏目录' };
    if (cacheCatalog && cacheRoot === root) return { catalog: cacheCatalog, error: null };
    try {
      cacheCatalog = loadCatalog(root);
      cacheRoot = root;
      cacheAt = Date.now();
      if (logger) logger.append({ kind: 'config', status: 'game_editor_catalog_loaded', counts: cacheCatalog.counts });
      return { catalog: cacheCatalog, error: null };
    } catch (e) {
      cacheCatalog = null;
      cacheRoot = '';
      return { catalog: null, error: String(e.message || e) };
    }
  }

  function getState() {
    return store.readPatchState(store.defaultModDir());
  }

  function status() {
    const { root, source } = gameRootFromConfig();
    const valid = !!root && looksLikeGameRoot(root);
    const { catalog, error } = valid ? tryCatalog(root) : { catalog: null, error: root ? '游戏目录不正确' : '未设置游戏目录' };
    const st = getState();
    let customNpcs = 0;
    let customWorlds = 0;
    if (catalog) {
      customNpcs = customNpcSet(catalog, st).size;
      customWorlds = store.rowsOf(st, 'tbaiprompttemplate').length;
    }
    let timeout = null;
    if (catalog) {
      const base = Number(catalog.constants.CHAT_API_TIMEOUT_SECONDS);
      const row = store.findRow(st, 'tbconstants', 100);
      const saved = row && row.CHAT_API_TIMEOUT_SECONDS !== undefined ? Number(row.CHAT_API_TIMEOUT_SECONDS) : base;
      timeout = { base, saved, isCustom: saved !== base };
    }
    return {
      ok: true,
      gameRoot: root,
      gameRootSource: source,
      gameRootValid: valid,
      catalog: catalog
        ? { counts: catalog.counts, fingerprint: catalog.fingerprint, maxPromptChars: catalog.promptMaxChars }
        : null,
      catalogError: catalog ? null : error,
      modDir: st.modDir,
      patch: {
        exists: st.exists,
        errors: st.errors,
        customNpcs,
        customWorlds,
        timeout,
        signature: st.signature || '',
      },
      loadedAt: cacheAt || null,
    };
  }

  function setGameRoot(input) {
    const p = normalizeGameRoot(input);
    if (!p || !looksLikeGameRoot(p)) throw new Error('不是有效的《不问凡尘》游戏目录（找不到 WorldApart_Data\\StreamingAssets\\yoo\\DefaultPackage）');
    config.update({ gameEditor: { gameRoot: p } });
    cacheRoot = '';
    cacheCatalog = null;
    cacheVideo = null;
    cacheVideoRoot = '';
    cacheVideoCatalog = null;
    return status();
  }

  function listNpcs({ q = '', onlyChanged = false, page = 1, pageSize = 24 } = {}) {
    const { root } = gameRootFromConfig();
    const { catalog, error } = tryCatalog(root);
    if (!catalog) throw new Error(error || 'catalog 未就绪');
    const st = getState();
    const custom = customNpcSet(catalog, st);
    const qq = String(q || '').trim().toLowerCase();
    let ids = catalog.ids;
    if (qq) {
      ids = ids.filter((id) => {
        const b = catalog.baseById.get(id);
        const blob = `${id} ${displayText(b.npcName)} ${displayText(b.npcTitle)} ${b.npcName?.['zh-Hant'] || ''} ${b.npcName?.['en-US'] || ''}`.toLowerCase();
        return blob.includes(qq);
      });
    }
    if (onlyChanged) ids = ids.filter((id) => custom.has(id));
    const total = ids.length;
    const ps = Math.max(1, Math.min(100, Number(pageSize) || 24));
    const pg = Math.max(1, Number(page) || 1);
    const start = (pg - 1) * ps;
    const items = ids.slice(start, start + ps).map((id) => {
      const b = catalog.baseById.get(id);
      return {
        id,
        name: displayText(b.npcName),
        title: displayText(b.npcTitle),
        hasPersona: catalog.personaById.has(id),
        isCustom: custom.has(id),
        hasPortrait: Number(id) > 0 && !!b.portraitIcon,
      };
    });
    return { total, page: pg, pageSize: ps, items };
  }

  function getNpc(idRaw) {
    const { root } = gameRootFromConfig();
    const { catalog, error } = tryCatalog(root);
    if (!catalog) throw new Error(error || 'catalog 未就绪');
    return buildNpcView(catalog, getState(), idRaw);
  }

  function listWorld(q = '') {
    const { root } = gameRootFromConfig();
    const { catalog, error } = tryCatalog(root);
    if (!catalog) throw new Error(error || 'catalog 未就绪');
    const st = getState();
    const custom = new Set(store.rowsOf(st, 'tbaiprompttemplate').map((r) => String(r.templateKey)));
    const qq = String(q || '').trim().toLowerCase();
    const labelOf = (k) => getPromptLabel(k, catalog.promptByKey.get(k)?.templateText?.['zh-Hans'] || '');
    const keys = [...catalog.promptByKey.keys()].filter((k) => !qq || k.toLowerCase().includes(qq) || labelOf(k).toLowerCase().includes(qq));
    return { total: keys.length, items: keys.map((key) => ({ key, label: labelOf(key), isCustom: custom.has(key) })) };
  }

  function getWorld(key) {
    const { root } = gameRootFromConfig();
    const { catalog, error } = tryCatalog(root);
    if (!catalog) throw new Error(error || 'catalog 未就绪');
    const row = catalog.promptByKey.get(key);
    if (!row) return null;
    const st = getState();
    const pRow = store.findRow(st, 'tbaiprompttemplate', key);
    const lv = langView(row.templateText, pRow && pRow.templateText);
    const vars = (s) => [...String(s || '').matchAll(/\{[A-Z][A-Z_0-9]*\}/g)].map((m) => m[0]);
    for (const lang of LANGS) lv.values[lang].vars = [...new Set(vars(lv.values[lang].base))];
    const label = getPromptLabel(key, row.templateText?.['zh-Hans'] || '');
    return { key, label, isCustom: lv.isCustom, ...lv };
  }

  /** 读人物头像：从游戏 HeadPortrait bundle 实时解出 PNG（缓存）。无头像返回 null。 */
  function getPortrait(idRaw) {
    const { root } = gameRootFromConfig();
    const { catalog, error } = tryCatalog(root);
    if (!catalog) throw new Error(error || 'catalog 未就绪');
    const b = catalog.baseById.get(Number(idRaw));
    if (!b || !b.portraitIcon) return null;
    try {
      return getPortraitPng(root, b.portraitIcon);
    } catch (e) {
      if (logger) logger.append({ kind: 'server', status: 'game_editor_portrait_error', id: Number(idRaw), error: String(e.message || e) });
      return null;
    }
  }

  // —— 视频管理（只读，视频原地流式返回；绝不复制文件）——
  function getVideoIndex() {
    const { root } = gameRootFromConfig();
    const { catalog, error } = tryCatalog(root);
    if (!catalog) throw new Error(error || 'catalog 未就绪');
    if (cacheVideo && cacheVideoRoot === root && cacheVideoCatalog === catalog) return cacheVideo;
    const idx = buildVideoIndex(root, catalog);
    cacheVideo = idx;
    cacheVideoRoot = root;
    cacheVideoCatalog = catalog;
    return idx;
  }

  function listVideos() {
    const idx = getVideoIndex();
    const groupCounts = { liuying: 0, jieyuan: 0, scene: 0 };
    for (const n of idx.npcs) for (const g of n.groups) groupCounts[g.key] = (groupCounts[g.key] || 0) + g.videos.length;
    return { total: idx.total, videoCount: idx.videoCount, groupCounts, npcs: idx.npcs, missing: idx.missing };
  }

  /** 按索引里的不透明 id 取视频文件（白名单；只允许 MergedVideoResources~ 下的 .mp4）。 */
  function getVideoFile(idRaw) {
    const idx = getVideoIndex();
    const item = idx.byId.get(String(idRaw || ''));
    if (!item || !item.filePath) return null;
    const abs = path.resolve(item.filePath);
    if (!abs.startsWith(idx.root + path.sep)) return null;
    const rel = path.relative(idx.root, abs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || path.extname(abs).toLowerCase() !== '.mp4') return null;
    try {
      const st = fs.statSync(abs);
      if (!st.isFile()) return null;
      return { filePath: abs, size: st.size, kind: item.kind, title: item.title, id: item.id };
    } catch {
      return null;
    }
  }

  /** 官方 Photography 截图缩图（仅留影命中；其余返回 null → 前端 canvas 首帧兜底）。 */
  function getVideoThumb(idRaw) {
    const idx = getVideoIndex();
    const item = idx.byId.get(String(idRaw || ''));
    if (!item || !item.thumbAssetPath) return null;
    try {
      const { root } = gameRootFromConfig();
      return getTextureThumbPng(root, item.thumbAssetPath, 480);
    } catch (e) {
      if (logger) logger.append({ kind: 'server', status: 'game_editor_video_thumb_error', id: String(idRaw || ''), error: String(e.message || e) });
      return null;
    }
  }

  /** 视频对应的 Wwise 音轨：wem → 标准 Ogg Vorbis 内存 Buffer（缓存）；找不到/转换失败 null。 */
  function getVideoAudio(audioId) {
    const idx = getVideoIndex();
    const a = idx.audioById && idx.audioById.get(String(audioId || ''));
    if (!a || !a.filePath) return null;
    try {
      return wemToOgg(a.filePath);
    } catch (e) {
      if (logger) logger.append({ kind: 'server', status: 'game_editor_video_audio_error', id: String(audioId || ''), error: String(e.message || e) });
      return null;
    }
  }

  function timeoutView() {
    const { root } = gameRootFromConfig();
    const { catalog } = tryCatalog(root);
    if (!catalog) return null;
    const st = getState();
    const base = Number(catalog.constants.CHAT_API_TIMEOUT_SECONDS);
    const row = store.findRow(st, 'tbconstants', 100);
    const saved = row && row.CHAT_API_TIMEOUT_SECONDS !== undefined ? Number(row.CHAT_API_TIMEOUT_SECONDS) : base;
    return { base, saved, isCustom: saved !== base };
  }

  function allowedField(cat, ch) {
    const table = ch.table;
    if (table === 'tbnpcbasecfg') return ch.field === 'propPlot';
    if (table === 'tbnpcaipersona') return PERSONA_ALL_KEYS.includes(ch.field);
    if (table === 'tbaiprompttemplate') return ch.field === 'templateText';
    if (table === 'tbconstants') return ch.field === 'CHAT_API_TIMEOUT_SECONDS';
    return false;
  }

  function validateChange(cat, ch) {
    if (!ch || typeof ch !== 'object') throw new Error('change 不是对象');
    if (!allowedField(cat, ch)) throw new Error(`字段不支持：${ch.table}/${ch.field}`);
    if (ch.table === 'tbnpcbasecfg') {
      if (!cat.baseById.has(Number(ch.key))) throw new Error('人物不存在：' + ch.key);
      if (!LANGS.includes(ch.lang)) throw new Error('语言不支持：' + ch.lang);
      if (typeof ch.value !== 'string') throw new Error('值必须是字符串');
      if (ch.value.length > MAX_TEXT) throw new Error(`文本过长（上限 ${MAX_TEXT} 字）`);
      return;
    }
    if (ch.table === 'tbnpcaipersona') {
      if (!cat.personaById.has(Number(ch.key))) throw new Error('该人物没有可编辑的人设（仅背景人物）');
      const p = cat.personaById.get(Number(ch.key));
      if (!(ch.field in p)) throw new Error('该人物没有这个字段：' + ch.field);
      if (ch.field === 'usePersonalIntimacyAttitude') {
        if (typeof ch.value !== 'boolean') throw new Error('usePersonalIntimacyAttitude 只能是 true/false');
        return;
      }
      if (TIER_FIELDS.some((x) => x.key === ch.field)) {
        if (!LANGS.includes(ch.lang)) throw new Error('语言不支持：' + ch.lang);
        const arr = Array.isArray(p[ch.field]) ? p[ch.field] : [];
        if (!arr.some((x) => Array.isArray(x) && Number(x[0]) === Number(ch.tier))) throw new Error('该关系阶段不存在：' + ch.tier);
        if (typeof ch.value !== 'string') throw new Error('值必须是字符串');
        if (ch.value.length > MAX_TEXT) throw new Error(`文本过长（上限 ${MAX_TEXT} 字）`);
        return;
      }
      if (!LANGS.includes(ch.lang)) throw new Error('语言不支持：' + ch.lang);
      if (typeof ch.value !== 'string') throw new Error('值必须是字符串');
      const max = ch.field === 'speakStyle' ? SPEAK_STYLE_MAX : MAX_TEXT;
      if (ch.value.length > max) throw new Error(`文本过长（上限 ${max} 字）`);
      return;
    }
    if (ch.table === 'tbaiprompttemplate') {
      if (!cat.promptByKey.has(String(ch.key))) throw new Error('模板不存在：' + ch.key);
      if (!LANGS.includes(ch.lang)) throw new Error('语言不支持：' + ch.lang);
      if (typeof ch.value !== 'string') throw new Error('值必须是字符串');
      if (ch.value.length > cat.promptMaxChars) throw new Error(`提示词过长（上限 ${cat.promptMaxChars} 字）`);
      const before = (cat.promptByKey.get(String(ch.key)).templateText || {})[ch.lang] || '';
      const vb = [...String(before).matchAll(/\{[A-Z][A-Z_0-9]*\}/g)].map((m) => m[0]);
      const va = [...String(ch.value).matchAll(/\{[A-Z][A-Z_0-9]*\}/g)].map((m) => m[0]);
      const miss = [...new Set(vb)].filter((v) => !va.includes(v));
      if (miss.length) throw new Error('模板变量缺失：' + miss.join('、'));
      return;
    }
    if (ch.table === 'tbconstants') {
      const n = Number(ch.value);
      if (!Number.isInteger(n) || n < 30 || n > 1800) throw new Error('回复等待必须是 30~1800 的整数');
    }
  }

  function applyChange(state, cat, ch) {
    if (ch.table === 'tbnpcbasecfg') {
      const row = store.ensureRow(state, 'tbnpcbasecfg', Number(ch.key));
      if (!row.propPlot || typeof row.propPlot !== 'object') row.propPlot = {};
      row.propPlot[ch.lang] = ch.value;
      return;
    }
    if (ch.table === 'tbnpcaipersona') {
      const id = Number(ch.key);
      const row = store.ensureRow(state, 'tbnpcaipersona', id);
      if (ch.field === 'usePersonalIntimacyAttitude') {
        row.usePersonalIntimacyAttitude = ch.value;
        return;
      }
      const base = cat.personaById.get(id);
      if (TIER_FIELDS.some((x) => x.key === ch.field)) {
        const cur = Array.isArray(row[ch.field])
          ? row[ch.field].map((it) => [Number(it[0]), { ...(it[1] || {}) }])
          : (base[ch.field] || []).map((it) => [Number(it[0]), { ...(it[1] || {}) }]);
        const hit = cur.find((it) => Number(it[0]) === Number(ch.tier));
        hit[1][ch.lang] = ch.value;
        row[ch.field] = cur;
        return;
      }
      if (!row[ch.field] || typeof row[ch.field] !== 'object') row[ch.field] = {};
      row[ch.field][ch.lang] = ch.value;
      return;
    }
    if (ch.table === 'tbaiprompttemplate') {
      const row = store.ensureRow(state, 'tbaiprompttemplate', String(ch.key));
      if (!row.templateText || typeof row.templateText !== 'object') row.templateText = {};
      row.templateText[ch.lang] = ch.value;
      return;
    }
    if (ch.table === 'tbconstants') {
      const row = store.ensureRow(state, 'tbconstants', 100);
      row.CHAT_API_TIMEOUT_SECONDS = Number(ch.value);
    }
  }

  function pruneRow(cat, state, table, row) {
    const keyField = { tbnpcbasecfg: 'id', tbnpcaipersona: 'npcId', tbaiprompttemplate: 'templateKey', tbconstants: 'initialSpaceId' }[table];
    const eqLang = (baseObj, obj) => {
      if (!obj || typeof obj !== 'object') return;
      for (const lang of Object.keys(obj)) if (obj[lang] === (baseObj?.[lang] ?? '')) delete obj[lang];
      if (!Object.keys(obj).length) return true;
      return false;
    };
    if (table === 'tbnpcbasecfg') {
      if (row.propPlot && eqLang(cat.baseById.get(Number(row.id))?.propPlot, row.propPlot)) delete row.propPlot;
    } else if (table === 'tbnpcaipersona') {
      const p = cat.personaById.get(Number(row.npcId)) || {};
      for (const k of PERSONA_TEXT_KEYS) {
        if (row[k] && eqLang(p[k], row[k])) delete row[k];
      }
      if (row.usePersonalIntimacyAttitude !== undefined && row.usePersonalIntimacyAttitude === !!p.usePersonalIntimacyAttitude) delete row.usePersonalIntimacyAttitude;
      for (const tf of TIER_FIELDS) {
        if (row[tf.key] && deepEq(row[tf.key], p[tf.key])) delete row[tf.key];
      }
    } else if (table === 'tbaiprompttemplate') {
      const b = cat.promptByKey.get(String(row.templateKey))?.templateText;
      if (row.templateText && eqLang(b, row.templateText)) delete row.templateText;
    } else if (table === 'tbconstants') {
      if (row.CHAT_API_TIMEOUT_SECONDS !== undefined && Number(row.CHAT_API_TIMEOUT_SECONDS) === Number(cat.constants.CHAT_API_TIMEOUT_SECONDS)) delete row.CHAT_API_TIMEOUT_SECONDS;
    }
    void keyField;
  }

  function validateAndApply(catalog, state, changes) {
    if (!Array.isArray(changes)) throw new Error('changes 必须是数组');
    for (const ch of changes) validateChange(catalog, ch);
    const next = structuredClone(state);
    for (const ch of changes) applyChange(next, catalog, ch);
    for (const table of ['tbnpcbasecfg', 'tbnpcaipersona', 'tbaiprompttemplate', 'tbconstants']) {
      const f = next.files[table];
      if (!f || !Array.isArray(f.upsert)) continue;
      for (const row of f.upsert) pruneRow(catalog, next, table, row);
    }
    store.pruneEmptyRows(next);
    return next;
  }

  function preview(changes) {
    const { root } = gameRootFromConfig();
    const { catalog, error } = tryCatalog(root);
    if (!catalog) throw new Error(error || 'catalog 未就绪');
    const state = getState();
    if (state.errors?.length) throw new Error('补丁文件无法读取：' + state.errors.join('；'));
    const next = validateAndApply(catalog, state, changes);
    return { ok: true, count: changes.length, stateReady: true, nextCounts: countPatch(next) };
  }

  function countPatch(state) {
    return Object.fromEntries(['tbnpcbasecfg', 'tbnpcaipersona', 'tbaiprompttemplate', 'tbconstants'].map((t) => [t, store.rowsOf(state || { files: {} }, t).length]));
  }

  function save(changes, expectedSignature = '') {
    const { root } = gameRootFromConfig();
    const { catalog, error } = tryCatalog(root);
    if (!catalog) throw new Error(error || 'catalog 未就绪');
    const state = getState();
    if (state.errors?.length) throw new Error('补丁文件无法读取：' + state.errors.join('；'));
    if (expectedSignature && expectedSignature !== state.signature) throw new Error('磁盘上的补丁已被其他工具修改，请重新读取后再保存');
    if (!Array.isArray(changes) || changes.length === 0) return { ok: true, backup: null, changed: 0 };
    const next = validateAndApply(catalog, state, changes);
    const hadFile = Object.fromEntries(
      store.PATCH_TABLES.map((t) => [t.table, fs.existsSync(path.join(next.modDir, 'tables', t.file))]),
    );
    const backup = store.backupMod(next.modDir);
    try {
      store.writePatchState(next);
    } catch (e) {
      // 尽力从备份恢复：原来有的按备份回写；原来没有的删掉我们新建的
      try {
        const bdir = path.join(next.modDir, 'editor-backups', backup);
        for (const t of store.PATCH_TABLES) {
          const src = path.join(bdir, 'tables', t.file);
          const dst = path.join(next.modDir, 'tables', t.file);
          if (hadFile[t.table] && fs.existsSync(src)) fs.copyFileSync(src, dst);
          if (!hadFile[t.table]) {
            try { if (fs.existsSync(dst)) fs.unlinkSync(dst); } catch {}
          }
        }
      } catch {}
      throw e;
    }
    if (logger) logger.append({ kind: 'config', status: 'game_editor_saved', changes: changes.length, backup });
    return { ok: true, backup, changed: changes.length };
  }

  function resetAll() {
    const state = getState();
    for (const t of ['tbnpcbasecfg', 'tbnpcaipersona', 'tbaiprompttemplate', 'tbconstants']) {
      state.files[t] = null;
    }
    const backup = store.backupMod(state.modDir);
    for (const t of store.PATCH_TABLES) {
      const p = path.join(state.modDir, 'tables', t.file);
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {}
    }
    return { ok: true, backup };
  }

  return {
    status,
    setGameRoot,
    listNpcs,
    getNpc,
    listWorld,
    getWorld,
    getPortrait,
    listVideos,
    getVideoFile,
    getVideoThumb,
    getVideoAudio,
    timeoutView,
    preview,
    save,
    resetAll,
    listBackups: () => store.listBackups(store.defaultModDir()),
    readState: getState,
  };
}
