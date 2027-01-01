/**
 * 从游戏源文件读人物头像（tbnpcbasecfg.portraitIcon → HeadPortrait bundle 里的 Texture2D）。
 *
 * YooAsset manifest → HeadPortrait bundle（defaultpackage_assets_res_gui_atlas_headportrait）
 * → UnityFS → SerializedFile → 按名字取 Texture2D → 读 m_StreamData 指向的 .resS 字节 →
 * DXT5(DXT1/RGBA32) 解码 → PNG（zlib + 自写 chunk CRC）。
 * 不引第三方依赖；第一次调用读 167MB bundle（~1.3s），之后缓存解压数据。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { parseUnityFs } from './unityFs.js';

// bundleCache 必须按「bundle 文件」缓存（root|FileHash），不能按头像路径：
// 所有头像都在同一个 167MB 的 HeadPortrait bundle 里，按路径缓存会每张都重读+重解压（约 1.3s/张）。
const bundleCache = new Map(); // root|hash -> {data,dataOffset,texByName,resNode}
const pngCache = new Map(); // root|name -> Buffer
const manifestCache = new Map(); // root -> manifest

function getManifest(gameRoot) {
  if (manifestCache.has(gameRoot)) return manifestCache.get(gameRoot);
  const p = path.join(gameRoot, 'WorldApart_Data', 'StreamingAssets', 'yoo', 'DefaultPackage', 'DefaultPackage_1.0.json');
  const m = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
  manifestCache.set(gameRoot, m);
  return m;
}

function readTexName(raw) {
  const n = raw.readUInt32LE(0);
  return raw.toString('utf8', 4, 4 + n);
}

function loadPortraitBundle(gameRoot, manifest, assetPath) {
  const a = manifest.AssetList.find((x) => String(x.AssetPath).toLowerCase() === assetPath.toLowerCase());
  if (!a) return null;
  const b = manifest.BundleList[a.BundleID];
  if (!b) return null;
  const key = gameRoot + '|' + b.FileHash;
  if (bundleCache.has(key)) return bundleCache.get(key);
  const bundlePath = path.join(gameRoot, 'WorldApart_Data', 'StreamingAssets', 'yoo', 'DefaultPackage', b.FileHash + '.bundle');
  const raw = fs.readFileSync(bundlePath);
  if (raw.toString('utf8', 0, 8) !== 'A1BNDLHP') return null;
  const parsed = parseUnityFs(raw.subarray(24));
  const texByName = new Map();
  for (const o of parsed.objects) {
    if (o.classId !== 28) continue; // Texture2D
    const rawObj = parsed.data.subarray(parsed.dataOffset + o.byteStart, parsed.dataOffset + o.byteStart + o.byteSize);
    if (rawObj.length < 8) continue;
    texByName.set(readTexName(rawObj).toLowerCase(), o);
  }
  const resNode = parsed.nodes.find((n) => /\.ress$/i.test(n.path)) || parsed.nodes.find((n) => /\.resS$/.test(n.path));
  const entry = { data: parsed.data, dataOffset: parsed.dataOffset, texByName, resNode };
  bundleCache.set(key, entry);
  return entry;
}

function parseTexMeta(raw) {
  let p = 0;
  const rstr = () => { const n = raw.readUInt32LE(p); const s = raw.toString('utf8', p + 4, p + 4 + n); p = (p + 4 + n + 3) & ~3; return s; };
  const i32 = () => { const v = raw.readInt32LE(p); p += 4; return v; };
  const f32 = () => { const v = raw.readFloatLE(p); p += 4; return v; };
  const b1 = () => raw[p++];
  const align = () => { p = (p + 3) & ~3; };
  rstr(); // m_Name
  i32(); // m_ForcedFallbackFormat
  b1(); b1(); align(); // m_DownscaleFallback, m_IsAlphaChannelOptional
  const width = i32(); const height = i32(); i32(); // m_CompleteImageSize
  i32(); // m_MipsStripped
  const format = i32(); i32(); // m_TextureFormat, m_MipCount
  b1(); b1(); b1(); align(); // m_IsReadable, m_IsPreProcessed, m_IgnoreMipmapLimit
  rstr(); // m_MipmapLimitGroupName
  b1(); i32(); align(); // m_StreamingMipmaps, priority
  i32(); i32(); // m_ImageCount, m_TextureDimension
  i32(); i32(); f32(); i32(); i32(); i32(); // m_TextureSettings
  i32(); i32(); // m_LightmapFormat, m_ColorSpace
  const blobLen = i32(); p = (p + blobLen + 3) & ~3; // m_PlatformBlob
  const imgDataLen = i32(); const inlineData = raw.subarray(p, p + imgDataLen); p = (p + imgDataLen + 3) & ~3;
  const streamOffset = Number(raw.readBigInt64LE(p)); p += 8;
  const streamSize = raw.readUInt32LE(p); p += 4;
  const streamPath = rstr();
  return { width, height, format, inlineData, streamOffset, streamSize, streamPath };
}

function c565(v) {
  const r = (v >> 11) & 31; const g = (v >> 5) & 63; const b = v & 31;
  return [Math.round((r * 255) / 31), Math.round((g * 255) / 63), Math.round((b * 255) / 31)];
}
function mix(a, b, wa, wb) { return Math.round((a * wa + b * wb) / (wa + wb)); }

function decodeDxt5(src, w, h) {
  const out = Buffer.alloc(w * h * 4);
  const bw = Math.ceil(w / 4); const bh = Math.ceil(h / 4);
  for (let by = 0; by < bh; by += 1) for (let bx = 0; bx < bw; bx += 1) {
    const off = (by * bw + bx) * 16;
    if (off + 16 > src.length) break;
    const a0 = src[off]; const a1 = src[off + 1];
    const ap = [a0, a1, 0, 0, 0, 0, 0, 0];
    if (a0 > a1) { for (let i = 2; i < 8; i += 1) ap[i] = Math.round(((8 - i) * a0 + (i - 1) * a1) / 7); }
    else { for (let i = 2; i < 6; i += 1) ap[i] = Math.round(((6 - i) * a0 + (i - 1) * a1) / 5); ap[6] = 0; ap[7] = 255; }
    const abits = src.readUIntLE(off + 2, 6);
    const c0 = src.readUInt16LE(off + 8); const c1 = src.readUInt16LE(off + 10);
    const cc0 = c565(c0); const cc1 = c565(c1);
    const cp = [cc0, cc1, [0, 0, 0], [0, 0, 0]];
    if (c0 > c1) {
      cp[2] = [mix(cc0[0], cc1[0], 2, 1), mix(cc0[1], cc1[1], 2, 1), mix(cc0[2], cc1[2], 2, 1)];
      cp[3] = [mix(cc0[0], cc1[0], 1, 2), mix(cc0[1], cc1[1], 1, 2), mix(cc0[2], cc1[2], 1, 2)];
    } else {
      cp[2] = [Math.round((cc0[0] + cc1[0]) / 2), Math.round((cc0[1] + cc1[1]) / 2), Math.round((cc0[2] + cc1[2]) / 2)];
      cp[3] = [0, 0, 0];
    }
    const cbits = src.readUInt32LE(off + 12);
    for (let i = 0; i < 16; i += 1) {
      const x = bx * 4 + (i % 4); const y = by * 4 + Math.floor(i / 4);
      if (x >= w || y >= h) continue;
      const ci = (cbits >> (2 * i)) & 3; const ai = (abits >> (3 * i)) & 7;
      const o = (y * w + x) * 4;
      out[o] = cp[ci][0]; out[o + 1] = cp[ci][1]; out[o + 2] = cp[ci][2]; out[o + 3] = ap[ai];
    }
  }
  return out;
}

function decodeDxt1(src, w, h) {
  const out = Buffer.alloc(w * h * 4, 255);
  const bw = Math.ceil(w / 4); const bh = Math.ceil(h / 4);
  for (let by = 0; by < bh; by += 1) for (let bx = 0; bx < bw; bx += 1) {
    const off = (by * bw + bx) * 8;
    if (off + 8 > src.length) break;
    const c0 = src.readUInt16LE(off); const c1 = src.readUInt16LE(off + 2);
    const cc0 = c565(c0); const cc1 = c565(c1);
    const cp = [cc0, cc1, [0, 0, 0], [0, 0, 0]];
    if (c0 > c1) {
      cp[2] = [mix(cc0[0], cc1[0], 2, 1), mix(cc0[1], cc1[1], 2, 1), mix(cc0[2], cc1[2], 2, 1)];
      cp[3] = [mix(cc0[0], cc1[0], 1, 2), mix(cc0[1], cc1[1], 1, 2), mix(cc0[2], cc1[2], 1, 2)];
    } else cp[2] = [Math.round((cc0[0] + cc1[0]) / 2), Math.round((cc0[1] + cc1[1]) / 2), Math.round((cc0[2] + cc1[2]) / 2)];
    const bits = src.readUInt32LE(off + 4);
    for (let i = 0; i < 16; i += 1) {
      const x = bx * 4 + (i % 4); const y = by * 4 + Math.floor(i / 4); if (x >= w || y >= h) continue;
      const ci = (bits >> (2 * i)) & 3; const o = (y * w + x) * 4;
      out[o] = cp[ci][0]; out[o + 1] = cp[ci][1]; out[o + 2] = cp[ci][2]; out[o + 3] = ci === 3 && c0 <= c1 ? 0 : 255;
    }
  }
  return out;
}

let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function flipY(rgba, w, h) {
  const out = Buffer.alloc(rgba.length);
  const row = w * 4;
  for (let y = 0; y < h; y += 1) rgba.copy(out, (h - 1 - y) * row, y * row, (y + 1) * row);
  return out;
}

export function encodePng(rgba, w, h) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}

/**
 * @param {string} gameRoot
 * @param {string} portraitPath 例如 Assets/Res/GUI/Atlas/HeadPortrait/100111.png
 * @returns {Buffer|null} PNG 字节
 */
export function getPortraitPng(gameRoot, portraitPath) {
  const key = gameRoot + '|' + portraitPath;
  if (pngCache.has(key)) return pngCache.get(key);
  const manifest = getManifest(gameRoot);
  const entry = loadPortraitBundle(gameRoot, manifest, portraitPath);
  if (!entry) return null;
  const name = path.basename(portraitPath).replace(/\.[^.]+$/, '').toLowerCase();
  const o = entry.texByName.get(name);
  if (!o) return null;
  const raw = entry.data.subarray(entry.dataOffset + o.byteStart, entry.dataOffset + o.byteStart + o.byteSize);
  const meta = parseTexMeta(raw);
  let texData;
  if (meta.streamSize > 0) {
    if (!entry.resNode) return null;
    const start = entry.resNode.offset + meta.streamOffset;
    texData = entry.data.subarray(start, start + meta.streamSize);
  } else texData = meta.inlineData;
  let rgba;
  if (meta.format === 12) rgba = decodeDxt5(texData, meta.width, meta.height);
  else if (meta.format === 10) rgba = decodeDxt1(texData, meta.width, meta.height);
  else if (meta.format === 4) rgba = Buffer.from(texData);
  else return null;
  rgba = flipY(rgba, meta.width, meta.height);
  const png = encodePng(rgba, meta.width, meta.height);
  if (pngCache.size > 200) pngCache.clear();
  pngCache.set(key, png);
  return png;
}

function scaleRgbaNearest(rgba, w, h, nw, nh) {
  const out = Buffer.alloc(nw * nh * 4);
  for (let y = 0; y < nh; y += 1) {
    const sy = Math.min(h - 1, Math.floor((y + 0.5) * h / nh));
    for (let x = 0; x < nw; x += 1) {
      const sx = Math.min(w - 1, Math.floor((x + 0.5) * w / nw));
      rgba.copy(out, (y * nw + x) * 4, (sy * w + sx) * 4, (sy * w + sx) * 4 + 4);
    }
  }
  return out;
}

// 视频管理「官方 Photography 截图」缩图：原图 2048×1024 / ~1.57MB，不能原尺寸喂 <img>。
// 独立于 pngCache（那个上限 200 条全尺寸 PNG，会吃几百 MB）；这里只缓存缩到 480 宽的 PNG。
const thumbPngCache = new Map(); // root|path|maxWidth -> Buffer
export function getTextureThumbPng(gameRoot, assetPath, maxWidth = 480) {
  const key = gameRoot + '|' + assetPath + '|' + maxWidth;
  if (thumbPngCache.has(key)) return thumbPngCache.get(key);
  const manifest = getManifest(gameRoot);
  const entry = loadPortraitBundle(gameRoot, manifest, assetPath);
  if (!entry) return null;
  const name = path.basename(assetPath).replace(/\.[^.]+$/, '').toLowerCase();
  const o = entry.texByName.get(name);
  if (!o) return null;
  const raw = entry.data.subarray(entry.dataOffset + o.byteStart, entry.dataOffset + o.byteStart + o.byteSize);
  const meta = parseTexMeta(raw);
  let texData;
  if (meta.streamSize > 0) {
    if (!entry.resNode) return null;
    const start = entry.resNode.offset + meta.streamOffset;
    texData = entry.data.subarray(start, start + meta.streamSize);
  } else texData = meta.inlineData;
  let rgba;
  if (meta.format === 12) rgba = decodeDxt5(texData, meta.width, meta.height);
  else if (meta.format === 10) rgba = decodeDxt1(texData, meta.width, meta.height);
  else if (meta.format === 4) rgba = Buffer.from(texData);
  else return null;
  rgba = flipY(rgba, meta.width, meta.height);
  const nw = Math.min(maxWidth, meta.width);
  const nh = Math.max(1, Math.round((meta.height * nw) / meta.width));
  const png = encodePng(scaleRgbaNearest(rgba, meta.width, meta.height, nw, nh), nw, nh);
  if (thumbPngCache.size > 200) thumbPngCache.clear();
  thumbPngCache.set(key, png);
  return png;
}
