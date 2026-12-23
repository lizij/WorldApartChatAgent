/**
 * `local.ai-timeout` 的 Luban 表补丁读写（游戏编辑器 v1 用）。
 *
 * 目录：%USERPROFILE%\AppData\LocalLow\Nuverse\WorldApart\Mods\local.ai-timeout
 *   mod.json
 *   tables/tbconstants.patch.json
 *   tables/tbnpcaipersona.patch.json
 *   tables/tbnpcbasecfg.patch.json
 *   tables/tbaiprompttemplate.patch.json
 *   editor-backups/<yyyyMMdd-HHmmss-fff>/   ← 每次保存前备份
 *
 * patch 文件：{ table, keyFields, upsert: [ 稀疏行 ] }。读取不认的字段/语言原样保留。
 * 测试可用 WFC_GAME_EDITOR_MOD_DIR 覆盖目录（绝不写真实 Mod 目录）。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const PATCH_TABLES = [
  { table: 'tbconstants', file: 'tbconstants.patch.json', keyField: 'initialSpaceId' },
  { table: 'tbnpcaipersona', file: 'tbnpcaipersona.patch.json', keyField: 'npcId' },
  { table: 'tbnpcbasecfg', file: 'tbnpcbasecfg.patch.json', keyField: 'id' },
  { table: 'tbaiprompttemplate', file: 'tbaiprompttemplate.patch.json', keyField: 'templateKey' },
];

export function defaultModDir() {
  if (process.env.WFC_GAME_EDITOR_MOD_DIR) return process.env.WFC_GAME_EDITOR_MOD_DIR;
  return path.join(os.homedir(), 'AppData', 'LocalLow', 'Nuverse', 'WorldApart', 'Mods', 'local.ai-timeout');
}

export function emptyFile(table) {
  const t = PATCH_TABLES.find((x) => x.table === table);
  return { table, keyFields: [t ? t.keyField : 'id'], upsert: [] };
}

export function readPatchState(modDir = defaultModDir()) {
  const files = {};
  const errors = [];
  const sig = [];
  for (const t of PATCH_TABLES) {
    const p = path.join(modDir, 'tables', t.file);
    try {
      if (fs.existsSync(p)) {
        const st = fs.statSync(p);
        sig.push(`${t.table}:${st.size}:${st.mtimeMs}`);
        files[t.table] = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
      } else {
        sig.push(`${t.table}:-`);
        files[t.table] = null;
      }
    } catch (e) {
      errors.push(`${t.file}: ${e.message}`);
      files[t.table] = null;
    }
  }
  const exists = fs.existsSync(modDir);
  return { modDir, files, errors, exists, signature: sig.join('|') };
}

export function rowsOf(state, table) {
  const f = state.files[table];
  return f && Array.isArray(f.upsert) ? f.upsert : [];
}

export function findRow(state, table, key) {
  const keyField = PATCH_TABLES.find((x) => x.table === table).keyField;
  for (const r of rowsOf(state, table)) {
    if (String(r[keyField]) === String(key)) return r;
  }
  return null;
}

export function ensureRow(state, table, key) {
  if (!state.files[table]) state.files[table] = emptyFile(table);
  const f = state.files[table];
  if (!Array.isArray(f.upsert)) f.upsert = [];
  const keyField = PATCH_TABLES.find((x) => x.table === table).keyField;
  let r = f.upsert.find((x) => String(x[keyField]) === String(key));
  if (!r) {
    const numeric = table === 'tbconstants' || table === 'tbnpcaipersona' || table === 'tbnpcbasecfg';
    r = { [keyField]: numeric ? Number(key) : key };
    f.upsert.push(r);
  }
  return r;
}

export function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function pruneEmptyRows(state) {
  for (const t of PATCH_TABLES) {
    const f = state.files[t.table];
    if (!f || !Array.isArray(f.upsert)) continue;
    f.upsert = f.upsert.filter((r) => Object.keys(r).some((k) => k !== t.keyField));
  }
}

/** 本地时间戳目录名：yyyyMMdd-HHmmss-fff */
function stamp() {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return (
    `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-` +
    `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`
  );
}

/** 保存前把当前 mod.json + 4 个 patch 复制到 editor-backups/<stamp>/（附 transaction.json）。 */
export function backupMod(modDir = defaultModDir()) {
  const name = stamp();
  const dst = path.join(modDir, 'editor-backups', name);
  fs.mkdirSync(path.join(dst, 'tables'), { recursive: true });
  const items = ['mod.json', ...PATCH_TABLES.map((t) => path.join('tables', t.file))];
  const existed = {};
  for (const rel of items) {
    const src = path.join(modDir, rel);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(dst, rel));
      existed[rel] = true;
    } else existed[rel] = false;
  }
  fs.writeFileSync(
    path.join(dst, 'transaction.json'),
    JSON.stringify({ at: new Date().toISOString(), source: 'game-editor', FilesExisted: existed }),
    'utf8',
  );
  return name;
}

/** 列出 editor-backups 的目录名（新→旧）。 */
export function listBackups(modDir = defaultModDir()) {
  const dir = path.join(modDir, 'editor-backups');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .reverse();
}

/** 原子写：同目录 .tmp → rename。 */
export function atomicWriteFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

/** 把 state.files 的 4 张表落盘（空文件才写；调用者负责已做 backup）。没变的文件不重写。 */
export function writePatchState(state) {
  for (const t of PATCH_TABLES) {
    const f = state.files[t.table];
    if (!f) continue;
    const file = path.join(state.modDir, 'tables', t.file);
    const text = JSON.stringify(f);
    try {
      if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) continue;
    } catch {}
    atomicWriteFile(file, text);
  }
}
