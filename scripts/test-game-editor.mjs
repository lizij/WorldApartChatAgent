/**
 * 游戏编辑器 v1 的自测（直接走 service，不启动 HTTP）。
 * 需要本机装有《不问凡尘》和旧编辑器的 local.ai-timeout 补丁（会拷到临时目录，绝不写真实 Mod 目录）。
 * 运行：node scripts/test-game-editor.mjs
 *   可选环境变量 WFC_GAME_EDITOR_GAME_ROOT / WFC_TEST 不改正式数据。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

function findGameRoot() {
  if (process.env.WFC_GAME_EDITOR_GAME_ROOT) return process.env.WFC_GAME_EDITOR_GAME_ROOT;
  try {
    const p = path.join(os.homedir(), 'AppData', 'Local', 'WorldApart.AI.Editor', 'settings.json');
    const d = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (d && d.gameRoot) return d.gameRoot;
  } catch {}
  return '';
}

const gameRoot = findGameRoot();
if (!gameRoot) {
  console.log('SKIP: 未找到游戏目录（可用 WFC_GAME_EDITOR_GAME_ROOT 指定）');
  process.exit(0);
}
const sourceMod = process.env.WFC_GAME_EDITOR_MOD_DIR || path.join(os.homedir(), 'AppData', 'LocalLow', 'Nuverse', 'WorldApart', 'Mods', 'local.ai-timeout');
const tmp = path.join(os.tmpdir(), `worldapart-game-editor-test-${process.pid}`);
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });
if (fs.existsSync(sourceMod)) fs.cpSync(sourceMod, path.join(tmp, 'mod'), { recursive: true });
const modDir = path.join(tmp, 'mod');
process.env.WFC_GAME_EDITOR_MOD_DIR = modDir;
process.env.WFC_GAME_EDITOR_GAME_ROOT = gameRoot;

const { createGameEditorService } = await import('../src/gameEditor/index.js');
let cfg = { gameEditor: { gameRoot } };
const svc = createGameEditorService({ config: { get: () => cfg, update: (p) => { cfg = { ...cfg, ...p }; } } });

const st = svc.status();
assert.equal(st.catalog.counts.npcs, 1743, 'npcs 1743');
assert.equal(st.catalog.counts.personas, 1159, 'personas 1159');
assert.equal(st.catalog.counts.prompts, 233, 'prompts 233');
assert.equal(st.catalog.maxPromptChars, 24000, 'maxPromptChars 24000');
assert.ok(st.catalog.fingerprint.length === 64, 'fingerprint');
console.log('PASS catalog counts', JSON.stringify(st.catalog.counts));

const list = svc.listNpcs({ pageSize: 24 });
assert.equal(list.total, 1743);
assert.ok(list.items.length === 24);
console.log('PASS listNpcs');

const c = svc.listNpcs({ onlyChanged: true, pageSize: 100 });
assert.ok(c.total >= 4, 'onlyChanged has original modifications');
console.log('PASS onlyChanged', c.total);

const n = svc.getNpc(100111);
assert.ok(n && n.hasPersona && n.isCustom, '100111 is custom from old patch');
assert.ok(n.fields.some((f) => f.key === 'propPlot' && f.isCustom), 'propPlot custom');
console.log('PASS getNpc 100111');

const w = svc.getWorld('rule.worldview');
assert.ok(w && w.isCustom, 'rule.worldview custom');
assert.equal(Object.keys(w.values).length, 3);
assert.equal(w.label, '世界观', 'rule.worldview label');
console.log('PASS getWorld');

const wl = svc.listWorld('');
assert.equal(wl.total, 233);
assert.equal(wl.items.find((x) => x.key === 'rule.worldview').label, '世界观');
assert.equal(new Set(wl.items.map((x) => x.label)).size, wl.total, 'world labels unique');
assert.ok(wl.items.every((x) => x.label.length <= 22 && !/[a-zA-Z]{3,}/.test(x.label)), 'world labels plain chinese');
console.log('PASS world labels');

assert.ok(list.items.some((x) => x.hasPortrait), 'hasPortrait exists');
assert.equal(list.items.find((x) => x.id === -1).hasPortrait, false, 'id -1 has no portrait');
assert.equal(list.items.find((x) => x.id === 100111).hasPortrait, true, '100111 has portrait');
const pn = svc.getPortrait(100111);
assert.ok(pn && pn[0] === 0x89 && pn[1] === 0x50 && pn[2] === 0x4e && pn[3] === 0x47, 'portrait png signature');
assert.equal(svc.getPortrait(100003), null, '100003 no portrait');
console.log('PASS portrait png', pn.length);

const t = svc.timeoutView();
assert.ok(t && t.base === 30 && t.saved === 180 && t.isCustom, 'timeout 180');
console.log('PASS timeout');

// 零改动 save：不建备份、不改签名
const zb = svc.listBackups().length;
const zr = svc.save([], svc.status().patch.signature);
assert.equal(zr.changed, 0);
assert.equal(zr.backup, null);
assert.equal(svc.listBackups().length, zb, 'zero-change save must not create backup');
console.log('PASS zero-change save');

// preview（dryRun）不写盘
const beforeSig = svc.status().patch.signature;
const saved = n.fields.find((f) => f.key === 'propPlot').values['zh-Hans'].saved;
const ch = [{ table: 'tbnpcbasecfg', key: 100111, field: 'propPlot', lang: 'zh-Hans', value: saved + '【测试】' }];
const pv = svc.preview(ch);
assert.equal(pv.count, 1);
assert.equal(svc.status().patch.signature, beforeSig, 'preview must not write');
console.log('PASS preview');

const r = svc.save(ch, beforeSig);
assert.ok(r.backup, 'save backup');
const after = svc.getNpc(100111).fields.find((f) => f.key === 'propPlot').values['zh-Hans'];
assert.equal(after.saved, saved + '【测试】');
assert.ok(after.isCustom);
console.log('PASS save');

// 还原到原来（再保存）
svc.save([{ table: 'tbnpcbasecfg', key: 100111, field: 'propPlot', lang: 'zh-Hans', value: saved }], svc.status().patch.signature);
assert.equal(svc.getNpc(100111).fields.find((f) => f.key === 'propPlot').values['zh-Hans'].saved, saved);
console.log('PASS restore');

// 校验：超长 / 模板变量缺失
let bad = false;
try { svc.preview([{ table: 'tbnpcaipersona', key: 100111, field: 'speakStyle', lang: 'zh-Hans', value: 'x'.repeat(8001) }]); } catch { bad = true; }
assert.ok(bad, 'speakStyle max 8000 enforced');
bad = false;
try { svc.preview([{ table: 'tbaiprompttemplate', key: 'task.chat', lang: 'zh-Hans', field: 'templateText', value: '没有变量' }]); } catch { bad = true; }
assert.ok(bad, 'missing template variable rejected');
bad = false;
try { svc.preview([{ table: 'tbnpcaipersona', key: 100111, field: 'attitudeByIntimacy', tier: 999, lang: 'zh-Hans', value: 'x' }]); } catch { bad = true; }
assert.ok(bad, 'unknown intimacy tier rejected');
bad = false;
try { svc.preview([{ table: 'tbnpcaipersona', key: 100111, field: 'usePersonalIntimacyAttitude', value: 'yes' }]); } catch { bad = true; }
assert.ok(bad, 'boolean field must be boolean');
console.log('PASS validation rules');

console.log('ALL PASS');
fs.rmSync(tmp, { recursive: true, force: true });
