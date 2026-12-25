/**
 * 读游戏 YooAsset 里的 Luban JSON 表（知识库用）。
 *
 * 与 gameEditor/catalog.js 同一个入口（DefaultPackage_1.0.json），零依赖：
 * 找 AssetList → BundleID → FileHash → <hash>.bundle → UnityFS TextAsset。
 * catalog 已读 3 张主表；这里补读「世界书」的白名单表（tbsect / tbtown / …）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseUnityFsTextAssets } from '../gameEditor/unityFs.js';

export const TABLE_FILE = 'DefaultPackage_1.0.json';

// 同一个 bundle 常装多张表：进程内按 FileHash 缓存已解出的 text 表，避免重复解包。
const bundleTextCache = new Map();

function readBundleTexts(yooDir, manifest, fileHash) {
  if (bundleTextCache.has(fileHash)) return bundleTextCache.get(fileHash);
  const raw = fs.readFileSync(path.join(yooDir, fileHash + '.bundle'));
  if (raw.toString('utf8', 0, 8) !== 'A1BNDLHP') throw new Error('bundle 不是 A1BNDLHP 封装：' + fileHash);
  const tas = parseUnityFsTextAssets(raw.subarray(24));
  const texts = new Map();
  for (const t of tas) {
    const cur = texts.get(t.name);
    // 同一名字可能有两份 TextAsset（.json 与 Luban 二进制 .bytes），只要以 [ 开头的那份
    if (!cur || (t.text.trimStart().startsWith('[') && !cur.trimStart().startsWith('['))) texts.set(t.name, t.text);
  }
  bundleTextCache.set(fileHash, texts);
  return texts;
}

/**
 * 读若干张 Luban 表（JSON 数组）。
 * @param {string} gameRoot
 * @param {string[]} names
 * @returns {Record<string, any[]>}
 */
export function loadLubanTables(gameRoot, names = []) {
  const yooDir = path.join(gameRoot, 'WorldApart_Data', 'StreamingAssets', 'yoo', 'DefaultPackage');
  const manifest = JSON.parse(fs.readFileSync(path.join(yooDir, TABLE_FILE), 'utf8').replace(/^\uFEFF/, ''));
  const assetList = Array.isArray(manifest.AssetList) ? manifest.AssetList : [];
  const bundleList = Array.isArray(manifest.BundleList) ? manifest.BundleList : [];
  const out = {};
  for (const name of names) {
    const a = assetList.find((x) => String(x.AssetPath || '').toLowerCase().endsWith('/' + name + '.json'));
    if (!a) throw new Error('manifest 里找不到 Luban 表 ' + name);
    const b = bundleList[a.BundleID];
    if (!b || !b.FileHash) throw new Error('manifest 里找不到 BundleID ' + a.BundleID + ' 的信息');
    const texts = readBundleTexts(yooDir, manifest, b.FileHash);
    const text = texts.get(name) || texts.get(name + '.json');
    if (text == null) throw new Error('Luban TextAsset 缺失：' + name);
    const arr = JSON.parse(text);
    out[name] = Array.isArray(arr) ? arr : [arr];
  }
  return out;
}
