/**
 * 最小 UnityFS（Unity AssetBundle）读取器：只读 TextAsset。
 *
 * 不引第三方依赖：Node 没有内置 LZ4，用 ./lz4.js 的块解码。
 * 适配当前游戏 2022.3.43f1 的 UnityFS (version 8, little-endian SerializedFile v22)；
 * 其它版本/压缩方式会给出明确错误，不静默返回空。
 */
import { decompressLz4Block } from './lz4.js';

function readCString(buf, pos) {
  const end = buf.indexOf(0, pos);
  if (end < 0) throw new Error('unityfs: unterminated string');
  return { value: buf.toString('utf8', pos, end), next: end + 1 };
}

function decompressBlock(raw, outSize, compression) {
  const kind = compression & 0x3f;
  if (kind === 0) {
    if (raw.length !== outSize) throw new Error('unityfs: raw block size mismatch');
    return Buffer.from(raw);
  }
  if (kind === 1) throw new Error('unityfs: LZMA 压缩不支持');
  if (kind === 2 || kind === 3) return decompressLz4Block(raw, outSize);
  throw new Error('unityfs: 未知压缩类型 ' + kind);
}

/**
 * 解析 UnityFS 文件字节，返回解压后的 SerializedFile 数据、对象表与 node 列表。
 * @param {Buffer} input 去掉 YooAsset 24 字节头之后的 UnityFS 字节
 * @returns {{data:Buffer, dataOffset:number, objects:Array, classIds:number[], nodes:Array}}
 */
export function parseUnityFs(input) {
  const buf = input;
  let pos = 0;
  if (buf.toString('utf8', 0, 8) !== 'UnityFS\0') throw new Error('unityfs: 不是 UnityFS（缺少签名）');
  pos = 8;
  const version = buf.readUInt32BE(pos);
  pos += 4;
  let r = readCString(buf, pos);
  const versionEngine = r.value;
  pos = r.next;
  r = readCString(buf, pos);
  const versionPlayer = r.value;
  pos = r.next;
  const bundleSize = Number(buf.readBigUInt64BE(pos));
  pos += 8;
  const compressedBlocksInfoSize = buf.readUInt32BE(pos);
  pos += 4;
  const uncompressedBlocksInfoSize = buf.readUInt32BE(pos);
  pos += 4;
  const dataFlags = buf.readUInt32BE(pos);
  pos += 4;
  void versionEngine;
  void versionPlayer;

  if (version >= 7) pos = (pos + 15) & ~15; // 16 字节对齐

  let blocksInfoCompressed;
  if (dataFlags & 0x80) {
    // BlocksInfoAtTheEnd
    blocksInfoCompressed = buf.subarray(buf.length - compressedBlocksInfoSize);
  } else {
    blocksInfoCompressed = buf.subarray(pos, pos + compressedBlocksInfoSize);
    pos += compressedBlocksInfoSize;
  }
  const blocksInfo = decompressBlock(blocksInfoCompressed, uncompressedBlocksInfoSize, dataFlags);

  // blocksInfo 的整数是「大端」（UnityFS 的文件头 reader 是 big-endian；与 SerializedFile 相反）。
  let q = 16; // 头 16 字节：uncompressedDataHash
  const blockCount = blocksInfo.readInt32BE(q);
  q += 4;
  const blocks = [];
  let total = 0;
  for (let i = 0; i < blockCount; i += 1) {
    const uncompressedSize = blocksInfo.readUInt32BE(q);
    const compressedSize = blocksInfo.readUInt32BE(q + 4);
    const flags = blocksInfo.readUInt16BE(q + 8);
    q += 10;
    blocks.push({ uncompressedSize, compressedSize, flags });
    total += uncompressedSize;
  }
  const nodeCount = blocksInfo.readInt32BE(q);
  q += 4;
  const nodes = [];
  for (let i = 0; i < nodeCount; i += 1) {
    const offset = Number(blocksInfo.readBigInt64BE(q));
    const size = Number(blocksInfo.readBigInt64BE(q + 8));
    const flags = blocksInfo.readUInt32BE(q + 16);
    q += 20;
    const nm = readCString(blocksInfo, q);
    q = nm.next;
    nodes.push({ offset, size, flags, path: nm.value });
  }
  if (dataFlags & 0x200) pos = (pos + 15) & ~15; // BlockInfoNeedPaddingAtStart
  const pieces = [];
  for (const blk of blocks) {
    const raw = buf.subarray(pos, pos + blk.compressedSize);
    pos += blk.compressedSize;
    pieces.push(decompressBlock(raw, blk.uncompressedSize, blk.flags));
  }
  const data = Buffer.concat(pieces, total);

  // —— SerializedFile（v22, little-endian） ——
  if (data.length < 48) throw new Error('unityfs: SerializedFile 过短');
  // UnityPy 在切换 header.endian 之前用 BundleFile 的 big-endian reader 读这前 4 个 int，
  // 实测 0x16 在字节 8..11 是 big-endian 的 22（该字段读法跟文件其余部分相反）。
  const sfVersion = data.readUInt32BE(8);
  if (sfVersion !== 22) throw new Error('unityfs: 未适配的 SerializedFile 版本 ' + sfVersion);
  let sp = 16;
  const little = data.readUInt8(sp) === 0; // read_boolean: true=>big
  if (!little) throw new Error('unityfs: 暂不支持大端 SerializedFile');
  sp += 4;
  sp += 4; // metadata_size (u32)
  // version>=22 的这几项是在切到 little-endian 之前（仍按 Bundle 的 big-endian）读的。
  const fileSize = Number(data.readBigInt64BE(sp));
  sp += 8;
  const dataOffset = Number(data.readBigInt64BE(sp));
  sp += 8;
  sp += 8; // unknown
  void fileSize;
  let cs = readCString(data, sp);
  sp = cs.next; // unity version
  sp += 4; // target platform (i32)
  const enableTypeTree = data.readUInt8(sp) !== 0;
  sp += 1;
  const typeCount = data.readInt32LE(sp);
  sp += 4;
  const classIds = [];
  for (let i = 0; i < typeCount; i += 1) {
    const classId = data.readInt32LE(sp);
    sp += 4;
    sp += 1; // is_stripped_type
    sp += 2; // script_type_index
    sp += 16; // old_type_hash
    if (enableTypeTree) {
      const nodeCount2 = data.readInt32LE(sp);
      const strSize = data.readInt32LE(sp + 4);
      sp += 8;
      sp += nodeCount2 * 32 + strSize;
    }
    const depCount = data.readInt32LE(sp);
    sp += 4;
    sp += depCount * 4;
    classIds.push(classId);
  }
  const objectCount = data.readInt32LE(sp);
  sp += 4;
  const objects = [];
  for (let i = 0; i < objectCount; i += 1) {
    sp = (sp + 3) & ~3;
    const pathId = data.readBigInt64LE(sp);
    sp += 8;
    const byteStart = Number(data.readBigInt64LE(sp));
    sp += 8;
    const byteSize = data.readUInt32LE(sp);
    sp += 4;
    const typeId = data.readInt32LE(sp);
    sp += 4;
    objects.push({ pathId, byteStart, byteSize, classId: classIds[typeId] });
  }

  return { data, dataOffset, objects, classIds, nodes };
}

/** 读一个 TextAsset 的 (name, text)。raw 为该对象的 SerializedFile 数据切片。 */
function readTextAssetRaw(raw) {
  const nameLen = raw.readUInt32LE(0);
  const name = raw.toString('utf8', 4, 4 + nameLen);
  let p = (4 + nameLen + 3) & ~3;
  const scriptLen = raw.readUInt32LE(p);
  p += 4;
  return { name, text: raw.toString('utf8', p, p + scriptLen) };
}

/**
 * 解析 UnityFS 文件字节，返回全部 TextAsset（name + m_Script 文本）。
 * @param {Buffer} input 去掉 YooAsset 24 字节头之后的 UnityFS 字节
 * @returns {{name:string, text:string}[]}
 */
export function parseUnityFsTextAssets(input) {
  const { data, dataOffset, objects } = parseUnityFs(input);
  const out = [];
  for (const o of objects) {
    if (o.classId !== 49) continue; // TextAsset
    const raw = data.subarray(dataOffset + o.byteStart, dataOffset + o.byteStart + o.byteSize);
    if (raw.length < 8) continue;
    out.push(readTextAssetRaw(raw));
  }
  return out;
}
