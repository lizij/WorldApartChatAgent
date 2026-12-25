/**
 * 知识库「回忆」检索（docs/knowledge-base.md §5）。
 *
 * 每轮转发前本地跑一次，**不调网络、不新增模型调用**。
 * 规则：只看 `scope=public` + `owner=当前 NPC` 的 private（硬隔离）；status=active；
 * 得分 = 0.5×relevance + 0.25×importance，低于 minScore 不插；默认 minScore 0.5 / top-k 5 / 800 字。
 * 0.23.6 起：contextText 去重（本轮 system/memory/prompt 已有不再插）、排除演出口径/称谓噪声、
 * FTS 命中须 title 在 query 里、alias 命中有则不再跑 FTS/LIKE、alias 索引按 db mtime 缓存。
 * kb 与 per-NPC memory 都从同一 SQLite 文件读。
 */
import fs from 'node:fs';
import { getSqlite } from './sqlite.js';
import { kbFileOf } from './build.js';

function num(v, d) {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

/** 组本轮 query：玩家最后一句 + 场景/关系/名份 + system 的 ## 任务：X（extractGameState 没有任务名字段）。 */
export function buildRecallQuery({ userText = '', state = null, system = '' } = {}) {
  const g = (state && state.lastGame) || state || {};
  const task = (String(system || '').match(/^[ \t]*##[ \t]*任务[：:][ \t]*([^\r\n]+)/m) || [])[1] || '';
  return [userText, g.scene, g.relation, g.title, task].filter((x) => String(x || '').trim()).join('\n').slice(0, 2000);
}

function ftsTerms(query) {
  const runs = String(query || '').match(/[\p{Script=Han}A-Za-z0-9]{2,}/gu) || [];
  const terms = [];
  for (const r of runs) {
    if (/[A-Za-z0-9]/.test(r)) terms.push(r);
    if (r.length >= 3) for (let i = 0; i + 3 <= r.length && terms.length < 40; i += 1) terms.push(r.slice(i, i + 3));
  }
  return [...new Set(terms)].slice(0, 40);
}

function safeFtsQuery(terms) {
  return terms.map((t) => '"' + String(t).replace(/"/g, '""') + '"').join(' OR ');
}

/** 去重比较用：去 HTML、空白、标点后小写。 */
function normForMatch(s) {
  return String(s || '').replace(/<[^>]+>/g, '').replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase();
}

// 全量别名索引（~3.6k 行）按 db 文件 mtime 缓存：免得每次 recall 都做一次 3.6ms 的 join 扫描。
let aliasIndexCache = { file: '', mtime: 0, size: 0, rows: null };
function getAliasIndex(db, dbFile) {
  const st = fs.statSync(dbFile);
  if (
    aliasIndexCache.file === dbFile &&
    aliasIndexCache.mtime === st.mtimeMs &&
    aliasIndexCache.size === st.size &&
    aliasIndexCache.rows
  ) {
    return aliasIndexCache.rows;
  }
  const rows = db
    .prepare(`SELECT a.alias, a.entry_id AS id, e.scope, e.owner
              FROM kb_alias a JOIN kb_entry e ON e.id=a.entry_id
              WHERE e.status='active' AND e.kind NOT IN ('npc.style','world.intimacy','world.relationlabel')`)
    .all();
  aliasIndexCache = { file: dbFile, mtime: st.mtimeMs, size: st.size, rows };
  return rows;
}

/**
 * @param {{slug?:string, query:string, config:object, dataDir:string, contextText?:string}} args
 * @returns {{text:string, items:Array, chars:number, error?:string}}
 */
export function recallKnowledge({ slug = '', query = '', config = {}, dataDir, contextText = '' } = {}) {
  const k = config?.knowledge || {};
  if (!k.enabled) return { text: '', items: [], chars: 0 };
  const usePublic = !!k.worldbook?.enabled;
  const usePrivate = !!k.private?.enabled;
  if (!usePublic && !usePrivate) return { text: '', items: [], chars: 0 };
  if (!dataDir) return { text: '', items: [], chars: 0, error: 'no_data_dir' };
  const dbFile = kbFileOf(dataDir);
  if (!fs.existsSync(dbFile)) return { text: '', items: [], chars: 0, error: 'kb_missing' };

  const conds = [];
  const params = [];
  if (usePublic) conds.push("e.scope='public'");
  if (usePrivate) { conds.push("(e.scope='private' AND e.owner=?)"); params.push(slug || ''); }
  const scopeCond = '(' + conds.join(' OR ') + ')';
  const minScore = num(k.minScore, 0.5);
  const topK = num(k.recallTopK, 5);
  const maxChars = num(k.recallMaxChars, 800);
  const ctxNorm = contextText ? normForMatch(contextText) : '';
  const isDup = (text) => {
    if (!ctxNorm) return false;
    const t = normForMatch(text);
    return t.length >= 8 && ctxNorm.includes(t);
  };

  const candidates = new Map(); // id -> { id, text, importance, rel }
  let db;
  try {
    const { DatabaseSync } = getSqlite();
    db = new DatabaseSync(dbFile);
    // 1) 别名命中（中文无分词问题，直接 boost 最前）——用 mtime 缓存的内存别名索引（省 3.6ms/次）
    const allAlias = getAliasIndex(db, dbFile);
    const aliasRows = allAlias.filter(
      (r) =>
        (usePublic && r.scope === 'public') ||
        (usePrivate && r.scope === 'private' && r.owner === (slug || '')),
    );
    const qLower = String(query || '').toLowerCase();
    const aliasHits = [];
    for (const r of aliasRows) {
      const a = String(r.alias || '').toLowerCase();
      if (a.length >= 2 && qLower.includes(a)) aliasHits.push({ r, len: a.length });
    }
    // 长别名优先；最多 20 个候选，避免常见短别名一次塞满候选把真正的 FTS 命中挤掉
    aliasHits.sort((x, y) => y.len - x.len);
    const one = db.prepare('SELECT id,title,text,importance FROM kb_entry WHERE id=?');
    for (const { r } of aliasHits.slice(0, 20)) {
      const det = one.get(r.id);
      if (!det) continue;
      if (isDup(det.text)) continue; // 已在本轮上下文里 → 不算候选（先过滤再决定要不要跑 FTS）
      const cur = candidates.get(r.id);
      const rel = 1;
      if (!cur || cur.rel < rel) candidates.set(r.id, { id: r.id, title: det.title || '', text: det.text || '', importance: det.importance || 0, rel });
    }
    // 2) FTS5 trigram（中文 ≥3 字；<3 字用 LIKE 兜底）
    const terms = ftsTerms(query);
    let ftsRows = [];
    if (terms.length && candidates.size === 0) {
      try {
        ftsRows = db
          .prepare(`SELECT e.id, e.title, e.text, e.importance, bm25(kb_fts) AS bm
                    FROM kb_fts JOIN kb_entry e ON e.rowid=kb_fts.rowid
                    WHERE kb_fts MATCH ? AND e.status='active' AND e.kind NOT IN ('npc.style','world.intimacy','world.relationlabel') AND ${scopeCond}
                    ORDER BY bm LIMIT 30`)
          .all(safeFtsQuery(terms), ...params);
      } catch {}
    }
    ftsRows.forEach((r, i) => {
      // FTS 只作别名没命中时的补救：没有明确标题/别名命中的纯词法碎片命中丢掉（实测九劫雷狱 0.6 之类噪声都来自这里）
      if (!candidates.has(r.id) && !(String(r.title || '').trim() && qLower.includes(String(r.title).toLowerCase()))) return;
      if (!candidates.has(r.id) && isDup(r.text)) return; // 上下文已有 → 不算候选
      const rel = Math.max(0.2, 1 - (i / Math.max(1, ftsRows.length - 1)) * 0.8);
      const cur = candidates.get(r.id);
      if (!cur || cur.rel < rel) candidates.set(r.id, { id: r.id, title: r.title || '', text: r.text || '', importance: r.importance || 0, rel });
    });
    if (!ftsRows.length && candidates.size === 0) {
      // LIKE 兜底：query 是 \n 拼的（userText/scene/…），必须按词拆开逐词 LIKE（不能整串，恒 0 命中）
      const chunks = String(query || '').split(/[\s\n]+/u).map((s) => s.trim()).filter((s) => s.length >= 2).slice(0, 6);
      try {
        const likeStmt = db.prepare(`SELECT e.id,e.title,e.text,e.importance FROM kb_entry e
                  WHERE e.status='active' AND e.kind NOT IN ('npc.style','world.intimacy','world.relationlabel') AND ${scopeCond}
                    AND (e.text LIKE ? ESCAPE '\\' OR e.title LIKE ? ESCAPE '\\') LIMIT 20`);
        for (const chunk of chunks) {
          const like = '%' + chunk.replace(/[%_]/g, '\\$&') + '%';
          const rows = likeStmt.all(...params, like, like);
          for (const r of rows) if (!candidates.has(r.id) && !isDup(r.text)) candidates.set(r.id, { id: r.id, title: r.title || '', text: r.text || '', importance: r.importance || 0, rel: 0.7 });
        }
      } catch {}
    }
    db.close();
  } catch (e) {
    try { db && db.close(); } catch {}
    return { text: '', items: [], chars: 0, error: String(e.message || e) };
  }

  const arr = [...candidates.values()].map((c) => ({
    ...c,
    score: 0.5 * c.rel + 0.25 * (Math.max(0, Math.min(10, c.importance || 0)) / 10),
  }));
  arr.sort((a, b) => b.score - a.score);
  const picked = arr.filter((x) => x.score >= minScore).slice(0, topK);

  const head = ['【你想起的一些事】', '以下是你此刻想起的一些内容，自然地用，不要逐字复述：'];
  const lines = [...head];
  let used = head.join('\n').length;
  const items = [];
  for (const c of picked) {
    const text = String(c.text || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const item = `· ${text.length > 400 ? text.slice(0, 400) + '…' : text}`;
    if (used + 1 + item.length > maxChars) break;
    lines.push(item); used += 1 + item.length;
    items.push({ id: c.id, title: c.title || '', score: Number(c.score.toFixed(3)), chars: item.length, preview: text.slice(0, 160) });
  }
  if (!items.length) return { text: '', items: [], chars: 0 };
  const text = lines.join('\n');
  return { text, items, chars: text.length };
}
