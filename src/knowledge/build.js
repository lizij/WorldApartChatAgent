/**
 * 知识库构建：游戏源文件（+ 游戏编辑器 patch 的生效值）→ data/kb/kb.sqlite。
 *
 * 设计见 docs/knowledge-base.md §3–§4、§6。
 *  - public：世界书（6 张表 + tbaiprompttemplate 逐 key 白名单 2 条）
 *  - private：每个 NPC 的人物卡（tbnpcbasecfg / tbnpcaipersona，owner=slug）
 *  - 全部有 source（表/主键/fields[]/hash），fingerprint 判变 → 差量（version/retired/changelog）
 *  - 零依赖：node:sqlite（Node 24 内置）+ FTS5 trigram
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getSqlite } from './sqlite.js';
import { loadCatalog } from '../gameEditor/catalog.js';
import { getPromptLabel } from '../gameEditor/promptLabels.js';
import { readPatchState, findRow } from '../gameEditor/patchStore.js';
import { slugify } from '../identify.js';
import { loadLubanTables } from './source.js';
import {
  SCHEMA_VERSION,
  PROMPT_TEMPLATE_WHITELIST,
  WORLD_RECIPES,
  DEFAULT_WORLDBOOK_TABLES,
  LINK_TABLES,
} from './whitelist.js';

export function kbDirOf(dataDir) {
  return path.join(dataDir, 'kb');
}
export function kbFileOf(dataDir) {
  return path.join(kbDirOf(dataDir), 'kb.sqlite');
}

function sha(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex');
}
function shortHash(s) {
  return sha(s).slice(0, 24);
}

/** 取一份中文文本（对象取 zh-Hans；没有就 zh-Hant/en-US/递归）。 */
export function pickZh(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map(pickZh).filter(Boolean).join(' ').trim();
  if (typeof v === 'object') {
    if (typeof v['zh-Hans'] === 'string') return v['zh-Hans'].trim();
    if (typeof v['zh-Hant'] === 'string') return v['zh-Hant'].trim();
    if (typeof v['en-US'] === 'string') return v['en-US'].trim();
    return Object.values(v).map(pickZh).filter(Boolean).join(' ').trim();
  }
  return '';
}

/** 所有语言里的短文本（别名用）：返回去重后的字符串数组。 */
export function allLangs(v) {
  const out = [];
  const walk = (x) => {
    if (x == null) return;
    if (typeof x === 'string') { const t = x.trim(); if (t) out.push(t); return; }
    if (Array.isArray(x)) { for (const y of x) walk(y); return; }
    if (typeof x === 'object') { for (const y of Object.values(x)) walk(y); }
  };
  walk(v);
  return [...new Set(out)];
}

function cleanAliases(list) {
  return [...new Set(list.map((s) => String(s || '').trim()).filter((s) => s.length >= 2 && !/^\d+$/.test(s)))];
}

function hashFields(fields) {
  return shortHash(JSON.stringify(fields.map((v) => (v === undefined ? null : v))));
}

function mkEntry({ id, scope, owner = null, kind, title, text, aliases = [], importance = 5, table, key, fields, version = 1, status = 'active' }) {
  // fields 传 { names: string[], values: any[] }
  const names = fields && Array.isArray(fields.names) ? fields.names : [];
  const values = fields && fields.values ? fields.values : [];
  return {
    id,
    scope,
    owner,
    kind,
    title: String(title || '').trim().slice(0, 200),
    text: String(text || '').trim().slice(0, 4000),
    aliases: cleanAliases(aliases),
    importance,
    source: { table, key, fields: names, hash: hashFields(values) },
    version,
    status,
  };
}

/** 读当前 patch 行（如果没有 patch 或无该行 → null）。 */
function patchRow(patchState, table, key) {
  try {
    return findRow(patchState, table, key);
  } catch {
    return null;
  }
}

/** 取「原版 + patch 覆盖」后的一段文本（只想覆盖某个语言字段）。 */
function patchedZh(baseVal, overrideVal) {
  if (overrideVal == null) return pickZh(baseVal);
  if (typeof overrideVal === 'string') return overrideVal.trim();
  if (typeof overrideVal === 'object' && typeof overrideVal['zh-Hans'] === 'string') return overrideVal['zh-Hans'].trim();
  return pickZh(baseVal);
}

/** 世界书（scope=public）：6 张表 + tbaiprompttemplate 逐 key 白名单。 */
export function collectPublicEntries(catalog, tables, patchState, allowedTables = DEFAULT_WORLDBOOK_TABLES) {
  const allowed = new Set(allowedTables || DEFAULT_WORLDBOOK_TABLES);
  const out = [];
  for (const r of WORLD_RECIPES) {
    if (!allowed.has(r.table)) continue;
    for (const row of tables[r.table] || []) {
      const key = row[r.keyField];
      const title = pickZh(row[r.titleField]) || `${r.kind} ${key}`;
      const text = [...(r.textFields || []), ...(r.extraTextFields || [])]
        .map((f) => pickZh(row[f]))
        .filter(Boolean)
        .join('\n');
      if (!text && !title) continue;
      const aliasVals = [];
      for (const f of r.aliasFields || []) aliasVals.push(...allLangs(row[f]));
      const fields = [...new Set([r.titleField, ...(r.textFields || []), ...(r.extraTextFields || []), ...(r.aliasFields || [])])];
      out.push(
        mkEntry({
          id: `${r.idPrefix}:${key}`,
          scope: 'public',
          kind: r.kind,
          title,
          text,
          aliases: [title, ...aliasVals],
          importance: r.importance,
          table: r.table,
          key,
          fields: { names: fields, values: fields.map((f) => row[f]) },
        }),
      );
    }
  }
  // tbaiprompttemplate 逐 key 白名单（只有 2 条）
  for (const key of PROMPT_TEMPLATE_WHITELIST) {
    const row = catalog.promptByKey.get(key);
    if (!row) continue;
    const ov = patchRow(patchState, 'tbaiprompttemplate', key);
    const ovText = ov && ov.templateText ? patchedZh(row.templateText, ov.templateText) : pickZh(row.templateText);
    const text = String(ovText || '').trim();
    if (!text) continue;
    const label = getPromptLabel(key, text);
    out.push(
      mkEntry({
        id: `world:prompt:${key}`,
        scope: 'public',
        kind: 'world.rule',
        title: label,
        text,
        aliases: [label],
        importance: 9,
        table: 'tbaiprompttemplate',
        key,
        fields: { names: ['templateText'], values: [text] },
      }),
    );
  }
  return out;
}

/** 私人人物卡（scope=private, owner=slug）：tbnpcbasecfg + tbnpcaipersona。 */
export function collectPrivateEntries(catalog, tables, patchState) {
  const out = [];
  const sectName = new Map((tables.tbsect || []).map((r) => [Number(r.id), pickZh(r.sectName)]));
  const raceName = new Map((tables.tbnpcrace || []).map((r) => [Number(r.id), pickZh(r.raceName)]));
  const personalityName = new Map((tables.tbnpcpersonality || []).map((r) => [Number(r.id), pickZh(r.personalityName)]));

  for (const [id, b] of catalog.baseById) {
    const name = pickZh(b.npcName);
    const slug = (slugify(name).slug || `npc-${id}`).trim();
    const title = pickZh(b.npcTitle);
    const bs = patchRow(patchState, 'tbnpcbasecfg', id);
    const propPlot = bs ? patchedZh(b.propPlot, bs.propPlot) : pickZh(b.propPlot);
    const sect = Number(b.propSect) > 0 ? sectName.get(Number(b.propSect)) || '' : '';
    const race = Number(b.propRace) > 0 ? raceName.get(Number(b.propRace)) || '' : '';
    const personality = Number(b.propPersonality) > 0 ? personalityName.get(Number(b.propPersonality)) || '' : '';

    const identity = [
      `姓名：${name}`,
      title ? `称号：${title}` : '',
      b.gender != null ? `性别：${b.gender}` : '',
      b.age != null ? `年龄：${b.age}` : '',
      race ? `种族：${race}` : '',
      personality ? `性格：${personality}` : '',
      sect ? `门派：${sect}` : '',
    ]
      .filter(Boolean)
      .join('；');

    const aliases = cleanAliases([name, title]);
    out.push(
      mkEntry({
        id: `npc:${id}:profile`,
        scope: 'private',
        owner: slug,
        kind: 'npc.profile',
        title: name || `NPC ${id}`,
        text: identity,
        aliases,
        importance: 6,
        table: 'tbnpcbasecfg',
        key: id,
        fields: { names: ['npcName', 'npcTitle', 'gender', 'age', 'propRace', 'propPersonality', 'propSect'], values: [name, title, b.gender, b.age, b.propRace, b.propPersonality, b.propSect] },
      }),
    );

    if (propPlot) {
      out.push(
        mkEntry({
          id: `npc:${id}:background`,
          scope: 'private',
          owner: slug,
          kind: 'npc.background',
          title: `${name} · 背景`,
          text: propPlot,
          aliases: [],
          importance: 7,
          table: 'tbnpcbasecfg',
          key: id,
          fields: { names: ['propPlot'], values: [propPlot] },
        }),
      );
    }

    const person = catalog.personaById.get(id);
    if (person) {
      const ps = patchRow(patchState, 'tbnpcaipersona', id);
      const style = ps && ps.speakStyle ? patchedZh(person.speakStyle, ps.speakStyle) : pickZh(person.speakStyle);
      if (style) {
        out.push(
          mkEntry({
            id: `npc:${id}:style`,
            scope: 'private',
            owner: slug,
            kind: 'npc.style',
            title: `${name} · 说话风格`,
            text: style,
            aliases: [],
            importance: 5,
            table: 'tbnpcaipersona',
            key: id,
            fields: { names: ['speakStyle'], values: [style] },
          }),
        );
      }
    }
  }
  return out;
}

/** 从外键自动建 kb_link（只建两边都有条目的）。 */
export function collectLinks(catalog, tables, entries, linksTable) {
  const ids = new Set(entries.map((e) => e.id));
  const out = [];
  const add = (from, rel, to) => {
    if (ids.has(from) && ids.has(to)) out.push({ from_id: from, rel, to_id: to });
  };
  for (const [id, b] of catalog.baseById) {
    const from = `npc:${id}:profile`;
    if (Number(b.propSect) > 0) add(from, 'sect', `world:sect:${Number(b.propSect)}`);
    if (Number(b.propRace) > 0) add(from, 'race', `world:race:${Number(b.propRace)}`);
    if (Number(b.propPersonality) > 0) add(from, 'personality', `world:personality:${Number(b.propPersonality)}`);
  }
  for (const s of tables.tbsect || []) {
    if (Number(s.master_npc_id) > 0) add(`world:sect:${s.id}`, 'master_npc', `npc:${Number(s.master_npc_id)}:profile`);
  }
  for (const d of linksTable || []) {
    if (Number(d.npc_id) > 0 && Number(d.sect_id) > 0) add(`npc:${Number(d.npc_id)}:profile`, 'sect', `world:sect:${Number(d.sect_id)}`);
  }
  const seen = new Set();
  return out.filter((x) => {
    const k = x.from_id + '|' + x.rel + '|' + x.to_id;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function readOldRows(dbFile) {
  if (!fs.existsSync(dbFile)) return null;
  let db = null;
  try {
    const { DatabaseSync } = getSqlite();
    db = new DatabaseSync(dbFile);
    const rows = db.prepare('SELECT id,version,status,source,scope,owner,kind,title,text,importance FROM kb_entry').all();
    const m = new Map();
    for (const r of rows) m.set(r.id, r);
    return m;
  } catch {
    return null;
  } finally {
    try { db && db.close(); } catch {}
  }
}

function writeDb(dbFile, entries, links, meta) {
  const tmp = dbFile + '.tmp';
  try { fs.rmSync(tmp, { force: true }); } catch {}
  const { DatabaseSync } = getSqlite();
  const db = new DatabaseSync(tmp);
  db.exec(`
    CREATE TABLE kb_entry (id TEXT PRIMARY KEY, scope TEXT, owner TEXT, kind TEXT,
                           title TEXT, text TEXT, importance INT, source TEXT,
                           version INT, status TEXT,
                           updated_at TEXT, last_used_at TEXT, use_count INT DEFAULT 0);
    CREATE TABLE kb_alias (alias TEXT, entry_id TEXT, PRIMARY KEY(alias, entry_id));
    CREATE TABLE kb_link  (from_id TEXT, rel TEXT, to_id TEXT, PRIMARY KEY(from_id, rel, to_id));
    CREATE VIRTUAL TABLE kb_fts USING fts5(text, title, tokenize='trigram');
    CREATE TABLE kb_meta  (fingerprint TEXT, built_at TEXT, counts TEXT, schema_version INT);
  `);
  const insEntry = db.prepare(
    `INSERT OR REPLACE INTO kb_entry (id,scope,owner,kind,title,text,importance,source,version,status,updated_at,last_used_at,use_count)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  const insAlias = db.prepare('INSERT OR IGNORE INTO kb_alias (alias,entry_id) VALUES (?,?)');
  const insFts = db.prepare('INSERT INTO kb_fts (rowid,text,title) VALUES (?,?,?)');
  const getRowid = db.prepare('SELECT rowid FROM kb_entry WHERE id=?');
  const now = new Date().toISOString();
  db.exec('BEGIN');
  try {
    for (const e of entries) {
      insEntry.run(
        e.id,
        e.scope,
        e.owner,
        e.kind,
        e.title,
        e.text,
        e.importance || 0,
        JSON.stringify(e.source),
        e.version || 1,
        e.status || 'active',
        e.updated_at || now,
        e.last_used_at || null,
        e.use_count || 0,
      );
      const rowid = getRowid.get(e.id).rowid;
      // npc.style 是演出指令（不参与召回）；其余进全文索引
      if (e.kind !== 'npc.style') insFts.run(rowid, e.text || '', e.title || '');
      for (const a of e.aliases || []) insAlias.run(a, e.id);
    }
    const insLink = db.prepare('INSERT OR IGNORE INTO kb_link (from_id,rel,to_id) VALUES (?,?,?)');
    for (const l of links) insLink.run(l.from_id, l.rel, l.to_id);
    db.prepare('INSERT INTO kb_meta (fingerprint,built_at,counts,schema_version) VALUES (?,?,?,?)').run(
      meta.fingerprint,
      meta.builtAt,
      JSON.stringify(meta.counts),
      SCHEMA_VERSION,
    );
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    db.close();
    throw e;
  }
  db.close();
  // 原子换库：先留 .bak，成功后删；失败把旧库改回去（Windows rename 可能 EPERM）
  const bak = dbFile + '.bak';
  try { fs.rmSync(bak, { force: true }); } catch {}
  try {
    if (fs.existsSync(dbFile)) fs.renameSync(dbFile, bak);
    fs.renameSync(tmp, dbFile);
    try { fs.rmSync(bak, { force: true }); } catch {}
  } catch (e) {
    try { if (fs.existsSync(bak) && !fs.existsSync(dbFile)) fs.renameSync(bak, dbFile); } catch {}
    throw e;
  }
}

/**
 * 构建整个知识库（public + private + links + meta）。
 * @param {{gameRoot:string, dataDir:string, patchState?:object, logger?:object, worldbookTables?:string[]}} opts
 */
export function buildKnowledgeBase({ gameRoot, dataDir, patchState = null, logger = null, worldbookTables = null } = {}) {
  const started = Date.now();
  if (!gameRoot) return { ok: false, error: '未设置游戏目录' };
  const allowed = (Array.isArray(worldbookTables) && worldbookTables.length ? worldbookTables : DEFAULT_WORLDBOOK_TABLES).filter((t) =>
    DEFAULT_WORLDBOOK_TABLES.includes(t),
  );
  const catalog = loadCatalog(gameRoot);
  // 世界书输出按 allowed 过滤；但 private 的种族/性格/门派名映射需要全量表，故总是读默认 6 表 + link 表
  const tables = loadLubanTables(gameRoot, [...new Set([...DEFAULT_WORLDBOOK_TABLES, ...LINK_TABLES])]);
  const ps = patchState || (() => { try { return readPatchState(); } catch { return null; } })();

  let entries = [...collectPublicEntries(catalog, tables, ps, allowed), ...collectPrivateEntries(catalog, tables, ps)];
  const links = collectLinks(catalog, tables, entries, tables.tbsectdisciple || []);

  // fingerprint：schema + 原版 catalog + 生效值（entries 的 source hash + link 拓扑）+ patch 签名
  const fp = sha(
    [
      'v' + SCHEMA_VERSION,
      catalog.fingerprint || '',
      (ps && ps.signature) || '',
      ...entries.map((e) => `${e.id}@${e.source.hash}`).sort(),
      ...links.map((l) => `${l.from_id}>${l.rel}>${l.to_id}`).sort(),
    ].join('\n'),
  );

  const dbFile = kbFileOf(dataDir);
  fs.mkdirSync(kbDirOf(dataDir), { recursive: true });
  const prev = readOldRows(dbFile) || new Map();

  // 差量：同 id 比 hash；新→version 1；变→prev.version+1；缺→旧条目 status=retired 保留
  let added = 0, changed = 0;
  for (const e of entries) {
    const p = prev.get(e.id);
    if (!p) { e.version = 1; added += 1; continue; }
    let ph = '';
    try { ph = JSON.parse(p.source || '{}').hash || ''; } catch {}
    if (p.status === 'retired') { e.version = (p.version || 1) + 1; changed += 1; continue; }
    if (ph && ph === e.source.hash) e.version = p.version || 1;
    else { e.version = (p.version || 1) + 1; changed += 1; }
  }
  const newIds = new Set(entries.map((e) => e.id));
  let removed = 0;
  for (const [id, p] of prev) {
    if (newIds.has(id)) continue;
    let source = {};
    try { source = JSON.parse(p.source || '{}'); } catch {}
    if (p.status !== 'retired') removed += 1; // 已 retired 的旧条目：不重复计数，但仍留在库里可回溯
    entries.push({
      id: p.id, scope: p.scope, owner: p.owner, kind: p.kind, title: p.title, text: p.text,
      importance: p.importance, source, sourceValues: [], aliases: [], version: p.version || 1, status: 'retired',
    });
  }

  const counts = {
    total: entries.length,
    public: entries.filter((e) => e.scope === 'public').length,
    private: entries.filter((e) => e.scope === 'private').length,
    aliases: entries.reduce((n, e) => n + (e.aliases || []).length, 0),
    links: links.length,
    added, removed, changed, removedCount: removed,
  };
  const builtAt = new Date().toISOString();
  writeDb(dbFile, entries, links, { fingerprint: fp, builtAt, counts });

  if (added || removed || changed || prev.size === 0) {
    try {
      fs.appendFileSync(path.join(kbDirOf(dataDir), 'changelog.jsonl'), JSON.stringify({ at: builtAt, fingerprint: fp.slice(0, 16), added, removed, changed }) + '\n', 'utf8');
    } catch {}
  }

  if (logger && logger.append) logger.append({ kind: 'knowledge', status: 'built', ...counts, ms: Date.now() - started });
  return { ok: true, fingerprint: fp, builtAt, counts, ms: Date.now() - started };
}

export function readKnowledgeMeta(dataDir) {
  let db = null;
  try {
    const { DatabaseSync } = getSqlite();
    db = new DatabaseSync(kbFileOf(dataDir));
    const m = db.prepare('SELECT fingerprint,built_at,counts,schema_version FROM kb_meta').get();
    if (!m) return null;
    return { fingerprint: m.fingerprint, builtAt: m.built_at, counts: JSON.parse(m.counts || '{}'), schemaVersion: m.schema_version };
  } catch {
    return null;
  } finally {
    try { db && db.close(); } catch {}
  }
}
