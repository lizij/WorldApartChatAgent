/**
 * LZ4 原始块解压（UnityFS 的 block 压缩：LZ4 / LZ4HC 共用这种块格式）。
 *
 * 只实现解压，<Node 内置没有 LZ4>。格式参考 LZ4 block format：
 * token = 高 4 位 literal 长度 / 低 4 位 match 长度-4；长度到 15 时继续读 0xFF 字节累加；
 * match 的 2 字节小端 offset 指向已输出内容的回退距离，可重叠复制。
 */

export function decompressLz4Block(src, expectedSize) {
  const out = Buffer.alloc(expectedSize);
  let i = 0;
  let o = 0;
  const n = src.length;
  while (i < n) {
    const token = src[i++];
    let lit = token >>> 4;
    if (lit === 15) {
      let b;
      do {
        if (i >= n) throw new Error('lz4: literal length truncated');
        b = src[i++];
        lit += b;
      } while (b === 255);
    }
    if (i + lit > n) throw new Error('lz4: literal out of range');
    if (o + lit > expectedSize) throw new Error('lz4: literal overflows output');
    src.copy(out, o, i, i + lit);
    i += lit;
    o += lit;
    if (i >= n) break;

    if (i + 2 > n) throw new Error('lz4: match offset truncated');
    const offset = src[i] | (src[i + 1] << 8);
    i += 2;
    if (offset === 0 || offset > o) throw new Error('lz4: bad match offset');

    let match = (token & 15) + 4;
    if ((token & 15) === 15) {
      let b;
      do {
        if (i >= n) throw new Error('lz4: match length truncated');
        b = src[i++];
        match += b;
      } while (b === 255);
    }
    if (o + match > expectedSize) throw new Error('lz4: match overflows output');
    // 逐字节拷贝以支持重叠回退（不能用 memcpy）
    for (let k = 0; k < match; k += 1) {
      out[o + k] = out[o + k - offset];
    }
    o += match;
  }
  if (o !== expectedSize) {
    throw new Error(`lz4: decompressed size ${o} != expected ${expectedSize}`);
  }
  return out;
}
