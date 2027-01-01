/**
 * 视频管理的「有声音」：游戏视频 mp4 本身没有音轨，声音在 Wwise 的
 *   Audio/GeneratedSoundBanks/Windows/Mandarin/AutoGen/cine_<视频目录>_<段号>.wem
 * 用随仓 vendored 的 ww2ogg-ts（BSD-3-Clause，纯 JS）把 Wwise Vorbis .wem 重封装成标准 Ogg Vorbis，
 * 浏览器 <audio> 可直接播放。只做内存转换，不落盘新文件；同文件按 size+mtime 缓存（LRU 64）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { convertWwiseRiffToOgg, getPackedCodebooks } from './vendor/ww2ogg.mjs';

const cache = new Map(); // path|size|mtime -> Buffer(ogg)
const MAX_CACHE = 64;
let helped = 0;

export function clearWemCache() {
  cache.clear();
  helped = 0;
}

export function wemToOgg(filePath) {
  const st = fs.statSync(filePath);
  const key = `${filePath}|${st.size}|${st.mtimeMs}`;
  if (cache.has(key)) return cache.get(key);
  const wem = fs.readFileSync(filePath);
  let lastErr = null;
  // 本游戏实测 aoTuV_603 无 Overread 警告；standard 会 Overread（错码本 → 噪声）。先 aoTuV，抛错才试 standard。
  for (const variant of ['aoTuV_603', 'standard']) {
    try {
      const r = convertWwiseRiffToOgg(wem, { codebooks: getPackedCodebooks(variant), sourceName: path.basename(filePath) });
      if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
      cache.set(key, r.ogg);
      helped += 1;
      return r.ogg;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('wem -> ogg 转换失败：' + filePath);
}
