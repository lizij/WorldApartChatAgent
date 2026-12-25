/**
 * 延迟加载 node:sqlite（Node 22.5+，FTS5 需 Node 22.16+）。
 * 不在模块顶层静态 import：Node 20 上即使从没启用知识库，加载 server 也不会因缺模块而崩。
 */
import { createRequire } from 'node:module';

let cached = null;

export function getSqlite() {
  if (cached) return cached;
  // 不用 import.meta（esbuild cjs 会是空对象会告警）；createRequire 只需一个绝对路径做基准
  const req = createRequire(process.execPath);
  try {
    cached = req('node:sqlite');
    return cached;
  } catch (e) {
    throw new Error('node:sqlite 不可用（需要 Node >= 22.16 / Electron 44）：' + (e?.message || e));
  }
}
