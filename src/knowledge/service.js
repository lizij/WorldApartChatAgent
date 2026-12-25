/**
 * 知识库服务：把 build / recall / status 收在一个门面里，给 server.js 用。
 */
import fs from 'node:fs';
import { buildKnowledgeBase, kbFileOf, readKnowledgeMeta } from './build.js';
import { recallKnowledge, buildRecallQuery } from './recall.js';
import { DEFAULT_WORLDBOOK_TABLES } from './whitelist.js';

export function createKnowledgeService({ config, logger, dataDir } = {}) {
  let lastError = null;
  let dirty = false; // gameEditor 保存 / 改 gameRoot 后 → 下次看 status/rebuild 时可见

  function gameRootFromConfig() {
    const c = config?.get ? config.get() : {};
    return (process.env.WFC_GAME_EDITOR_GAME_ROOT || '').trim() || c?.gameEditor?.gameRoot || '';
  }

  function status() {
    const c = config?.get ? config.get() : {};
    const meta = readKnowledgeMeta(dataDir);
    const file = kbFileOf(dataDir);
    return {
      ok: true,
      enabled: !!c?.knowledge?.enabled,
      built: !!meta,
      kbFile: file,
      exists: fs.existsSync(file),
      fingerprint: meta?.fingerprint || null,
      builtAt: meta?.builtAt || null,
      counts: meta?.counts || null,
      schemaVersion: meta?.schemaVersion || null,
      gameRoot: gameRootFromConfig(),
      error: lastError,
      stale: dirty,
      worldbookTables: c?.knowledge?.worldbookTables || DEFAULT_WORLDBOOK_TABLES,
    };
  }

  function rebuild() {
    const root = gameRootFromConfig();
    const c = config?.get ? config.get() : {};
    try {
      const out = buildKnowledgeBase({
        gameRoot: root,
        dataDir,
        logger,
        worldbookTables: c?.knowledge?.worldbookTables,
      });
      lastError = out.ok ? null : out.error || null;
      if (out.ok) dirty = false;
      return out;
    } catch (e) {
      lastError = String(e?.message || e);
      return { ok: false, error: lastError };
    }
  }

  function invalidate() {
    // gameEditor 保存 / 改 gameRoot 后：只能标 dirty，下次 /api/knowledge/status 会看到 stale:true
    dirty = true;
    lastError = null;
    return { ok: true, invalidated: true, stale: true };
  }

  function recall({ slug = '', userText = '', state = null, system = '', query = '', contextText = '' } = {}) {
    const q = query || buildRecallQuery({ userText, state, system });
    return recallKnowledge({ slug, query: q, config: config?.get ? config.get() : {}, dataDir, contextText });
  }

  return { status, rebuild, invalidate, recall, gameRootFromConfig };
}
