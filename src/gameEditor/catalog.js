/**
 * 从当前安装的《不问凡尘》里读「游戏编辑器」的原版基线。
 *
 * 数据不在 data.unity3d，而在 YooAsset DefaultPackage 的 Luban bundle：
 *   WorldApart_Data/StreamingAssets/yoo/DefaultPackage/DefaultPackage_1.0.json
 *     → AssetList 里 Assets/Luban/Data/tbnpcaipersona.json 的 BundleID
 *     → BundleList[BundleID].FileHash → <hash>.bundle（24 字节 A1BNDLHP 壳 + UnityFS）
 * 解出 TextAsset 的 .json 那一份（另一份 .bytes 是 Luban 二进制，不用）并 JSON.parse。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseUnityFsTextAssets } from './unityFs.js';

export const LANGS = ['zh-Hans', 'zh-Hant', 'en-US'];
export const TABLE_FILE = 'DefaultPackage_1.0.json';

export function normalizeGameRoot(input) {
  if (!input || typeof input !== 'string') return '';
  let p = input.trim().replace(/^"|"$/g, '');
  if (/WorldApart\.exe$/i.test(p)) p = path.dirname(p);
  return path.resolve(p);
}

export function looksLikeGameRoot(root) {
  try {
    return fs.existsSync(path.join(root, 'WorldApart_Data', 'StreamingAssets', 'yoo', 'DefaultPackage', TABLE_FILE));
  } catch {
    return false;
  }
}

function readJsonFile(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
}

/** 找 5 张表的 TextAsset JSON（优先 .json 文案那份）。 */
export function loadCatalog(gameRoot) {
  const root = normalizeGameRoot(gameRoot);
  if (!looksLikeGameRoot(root)) {
    throw new Error(`找不到游戏数据：${path.join(root, 'WorldApart_Data', 'StreamingAssets', 'yoo', 'DefaultPackage', TABLE_FILE)}`);
  }
  const yooDir = path.join(root, 'WorldApart_Data', 'StreamingAssets', 'yoo', 'DefaultPackage');
  const manifestPath = path.join(yooDir, TABLE_FILE);
  const manifest = readJsonFile(manifestPath);
  const assetList = Array.isArray(manifest.AssetList) ? manifest.AssetList : [];
  const bundleList = Array.isArray(manifest.BundleList) ? manifest.BundleList : [];
  const wanted = ['tbnpcbasecfg.json', 'tbnpcaipersona.json', 'tbaiprompttemplate.json', 'tbconstants.ainpc.json', 'tbconstants.json'];
  const byHash = new Set();
  for (const name of wanted) {
    const a = assetList.find((x) => String(x.AssetPath || '').toLowerCase().endsWith('/' + name));
    if (!a) throw new Error('manifest 里找不到 ' + name);
    const b = bundleList[a.BundleID];
    if (!b || !b.FileHash) throw new Error('manifest 里找不到 BundleID ' + a.BundleID + ' 的信息');
    byHash.add(b.FileHash);
  }
  // 当前版本五张表都在同一个 Luban data bundle；若将来拆开也逐个读
  const textByName = new Map();
  for (const hash of byHash) {
    const bundlePath = path.join(yooDir, hash + '.bundle');
    if (!fs.existsSync(bundlePath)) throw new Error('找不到 YooAsset bundle：' + bundlePath);
    const raw = fs.readFileSync(bundlePath);
    if (raw.toString('utf8', 0, 8) !== 'A1BNDLHP') throw new Error('bundle 不是 A1BNDLHP 封装：' + bundlePath);
    const tas = parseUnityFsTextAssets(raw.subarray(24));
    for (const t of tas) {
      const cur = textByName.get(t.name);
      if (!cur || (t.text.trimStart().startsWith('[') && !cur.trimStart().startsWith('['))) textByName.set(t.name, t.text);
    }
  }

  const getJson = (name) => {
    const t = textByName.get(name);
    if (t == null) throw new Error('Luban TextAsset 缺失：' + name);
    return { text: t, json: JSON.parse(t) };
  };
  const baseJson = getJson('tbnpcbasecfg');
  const personaJson = getJson('tbnpcaipersona');
  const promptJson = getJson('tbaiprompttemplate');
  const ainpcConst = getJson('tbconstants.ainpc').json[0] || {};
  const constJson = getJson('tbconstants').json[0] || {};
  const base = Array.isArray(baseJson.json) ? baseJson.json : [];
  const personas = Array.isArray(personaJson.json) ? personaJson.json : [];
  const prompts = Array.isArray(promptJson.json) ? promptJson.json : [];

  // 视频管理子 tab 用：忆海回溯条目 + 留影小游戏表（同一 Luban bundle 的 TextAsset，读不到不致命）。
  // 注意这两张表不在原 5 张「必须表」清单里，缺失时返回空数组，不能让整个游戏编辑器不可用。
  const optionalJson = (name) => {
    try {
      const text = textByName.get(name);
      if (text == null) return [];
      const val = JSON.parse(text);
      return Array.isArray(val) ? val : [];
    } catch {
      return [];
    }
  };
  const memoriaEntries = optionalJson('tbmemoriaentry');
  const minigameShooting = optionalJson('tbminigameshooting');

  const baseById = new Map(base.map((r) => [Number(r.id), r]));
  const personaById = new Map(personas.map((r) => [Number(r.npcId), r]));
  const promptByKey = new Map(prompts.map((r) => [String(r.templateKey), r]));
  const ids = [...baseById.keys()].sort((a, b) => a - b);
  const fingerprint = crypto
    .createHash('sha256')
    .update(baseJson.text)
    .update('\0')
    .update(personaJson.text)
    .update('\0')
    .update(promptJson.text)
    .digest('hex');

  return {
    gameRoot: root,
    fingerprint,
    counts: { npcs: base.length, personas: personas.length, prompts: prompts.length },
    baseById,
    personaById,
    promptByKey,
    ids,
    memoriaEntries,
    minigameShooting,
    constants: { ...constJson, ...ainpcConst },
    promptMaxChars: Number(ainpcConst.AINPC_PROMPT_MAX_CHARS) || 24000,
  };
}

export function displayText(v, lang = 'zh-Hans') {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  return String(v[lang] ?? v['zh-Hans'] ?? v['en-US'] ?? Object.values(v)[0] ?? '');
}
