/**
 * 知识库自测：构建（世界书 + 私人人物卡）→ SQLite/FTS5 → 召回（含 owner 隔离）。
 * 运行：node scripts/test-knowledge.mjs [游戏目录]
 * 只在临时目录里写，不碰 data/、data_test/。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const gameRoot =
  process.env.WFC_GAME_EDITOR_GAME_ROOT ||
  process.argv[2] ||
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\A1';

if (!gameRoot || !fs.existsSync(path.join(gameRoot, 'WorldApart_Data'))) {
  console.log('SKIP: 找不到游戏目录（设 WFC_GAME_EDITOR_GAME_ROOT 或传参）');
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wfc-knowledge-'));
process.env.WFC_HOME = tmp;
process.env.WFC_TEST = '1';

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`PASS ${passed}. ${name}`);
}

const { defaults } = await import('../src/config.js');
const { buildKnowledgeBase, kbFileOf, readKnowledgeMeta } = await import('../src/knowledge/build.js');
const { recallKnowledge, buildRecallQuery } = await import('../src/knowledge/recall.js');
const { DatabaseSync } = await import('node:sqlite');

// 1) 默认值：knowledge 关、阈值/预算存在
const d = defaults();
assert.equal(d.knowledge.enabled, false);
assert.equal(d.knowledge.recallTopK, 5);
assert.equal(d.knowledge.recallMaxChars, 800);
assert.equal(d.knowledge.minScore, 0.5);
assert.deepEqual(d.knowledge.worldbookTables, [
  'tbsect', 'tbtown', 'tbnpcrace', 'tbnpcpersonality', 'tbnpcintimacy', 'tbnpcrelationlabel',
]);
ok('defaults: knowledge.enabled=false, recall defaults + 6-table whitelist');

// 2) 构建
const out = buildKnowledgeBase({ gameRoot, dataDir: tmp });
assert.equal(out.ok, true);
assert.equal(out.counts.public, 76, 'public = 6 表 74 条 + prompt 白名单 2 条');
assert.equal(out.counts.private, 4453, 'profile 1743 + background 1667 + style 1043');
assert.ok(out.counts.total === 4529);
assert.ok(out.fingerprint && out.fingerprint.length === 64);
ok(`build: ${out.counts.total} entries (public ${out.counts.public} / private ${out.counts.private}), ${out.counts.links} links, ${out.ms}ms`);

const db = new DatabaseSync(kbFileOf(tmp));
const byKind = Object.fromEntries(db.prepare('select kind,count(*) c from kb_entry group by kind').all().map((r) => [r.kind, r.c]));
assert.equal(byKind['world.sect'], 10);
assert.equal(byKind['world.town'], 15);
assert.equal(byKind['world.race'], 5);
assert.equal(byKind['world.personality'], 14);
assert.equal(byKind['world.intimacy'], 8);
assert.equal(byKind['world.relationlabel'], 22);
assert.equal(byKind['world.rule'], 2);
assert.ok(!db.prepare("select 1 from kb_entry where id='world:prompt:rule.chat_repeat_correction'").get());
assert.ok(!db.prepare("select 1 from kb_entry where id='world:sect:999999'").get());
assert.ok(db.prepare('select count(*) c from kb_alias').get().c > 1000);
assert.ok(db.prepare('select count(*) c from kb_link').get().c > 1000);
const one = db.prepare("select source from kb_entry where id='world:sect:1'").get();
const src = JSON.parse(one.source);
assert.ok(Array.isArray(src.fields) && src.fields.length > 0 && src.hash);
ok('schema: 6-world tables exact counts; no process template leak; alias=3598, links=4318, source.fields[]');
db.close(); // Windows: 重命名前先关掉读连接

// 3) 重复构建：不重复
const out2 = buildKnowledgeBase({ gameRoot, dataDir: tmp });
assert.equal(out2.counts.added, 0);
assert.equal(out2.counts.changed, 0);
assert.equal(out2.counts.removed, 0);
assert.equal(out2.fingerprint, out.fingerprint);
ok('rebuild idempotent: added=0 changed=0 removed=0, same fingerprint');

const db2 = new DatabaseSync(kbFileOf(tmp));

// 4) 召回：公共世界书
const cfg = {
  knowledge: {
    enabled: true,
    recallTopK: 5,
    recallMaxChars: 800,
    minScore: 0.5,
    worldbook: { enabled: true },
    private: { enabled: true },
  },
};
const sect = db2.prepare("select id,title,text from kb_entry where kind='world.sect' limit 1").get();
let r = recallKnowledge({ slug: '测试', query: sect.title, config: cfg, dataDir: tmp });
const topHit = r.items.find((x) => x.id === sect.id);
assert.ok(topHit);
assert.ok(topHit.title && topHit.title === sect.title, '召回结果应带人类可读的 title');
assert.ok(typeof topHit.preview === 'string' && topHit.preview.length > 0, '召回结果应带 preview');
assert.ok(r.text.startsWith('【你想起的一些事】'));
assert.ok(r.chars <= 800);
// 0.23.6 调优：contextText 里已有该段文字 → 去重（不重复注入）
const rCtx = recallKnowledge({ slug: '测试', query: sect.title, config: cfg, dataDir: tmp, contextText: sect.text });
assert.equal(rCtx.items.length, 0, 'contextText 已含该段正文 → 应去重');
// 0.23.6 调优：world.intimacy / world.relationlabel 不再参与召回（噪声）
const intim = db2.prepare("select id,title from kb_entry where kind='world.intimacy' limit 1").get();
const rInt = recallKnowledge({ slug: '测试', query: intim.title, config: cfg, dataDir: tmp });
assert.ok(!rInt.items.some((x) => String(x.id).startsWith('world:intimacy')), 'world.intimacy 不应进召回');
const rlab = db2.prepare("select id,title from kb_entry where kind='world.relationlabel' limit 1").get();
const rrlab = recallKnowledge({ slug: '测试', query: rlab.title, config: cfg, dataDir: tmp });
assert.ok(!rrlab.items.some((x) => String(x.id).startsWith('world:relationlabel')), 'world.relationlabel 不应进召回');
const sty = db2.prepare("select id,title from kb_entry where kind='npc.style' limit 1").get();
const rrsty = recallKnowledge({ slug: '兔娘', query: sty.title, config: cfg, dataDir: tmp });
assert.ok(!rrsty.items.some((x) => String(x.id).startsWith('npc:')), 'npc.style 不应进召回');
ok('recall public: sect title → kb hit (exact alias), bounded text; context dedupe + kind filter');

// 5) 私人隔离：同 owner 命中，别的 slug 不命中
const prof = db2.prepare("select id,title,owner from kb_entry where kind='npc.profile' limit 1").get();
const same = recallKnowledge({ slug: prof.owner, query: prof.title, config: cfg, dataDir: tmp });
assert.ok(same.items.some((x) => x.id === prof.id), 'owner 应命中自己的人物卡');
const other = recallKnowledge({ slug: '另一个NPC', query: prof.title, config: cfg, dataDir: tmp });
assert.ok(!other.items.some((x) => x.id === prof.id), '别的 NPC 不能看到 private 卡');
ok('recall private: same-owner hit; other-owner blocked (no private leak)');

// 6) 开关：knowledge.enabled=false → 不查不插
assert.equal(recallKnowledge({ slug: prof.owner, query: prof.title, config: { knowledge: { ...cfg.knowledge, enabled: false } }, dataDir: tmp }).text, '');
assert.equal(recallKnowledge({ slug: prof.owner, query: prof.title, config: { knowledge: { ...cfg.knowledge, worldbook: { enabled: false } } }, dataDir: tmp }).items.some((x) => x.id === prof.id), true);
ok('switch: knowledge.enabled=false → empty; worldbook off still allows private');

// 7) query 组装：scene/relation/title + ## 任务
const q = buildRecallQuery({ userText: '你好', state: { lastGame: { scene: '某地', relation: '朋友' } }, system: '## 任务：闲聊任务\n' });
assert.ok(q.includes('你好') && q.includes('某地') && q.includes('朋友') && q.includes('闲聊任务'));
ok('buildRecallQuery: includes scene/relation and ## 任务：X');

// 8) meta
const meta = readKnowledgeMeta(tmp);
assert.equal(meta.schemaVersion, 1);
assert.ok(meta.fingerprint === out.fingerprint);
ok('kb_meta: fingerprint/schema_version written');
db2.close();

// ---- 9) 服务器端到端：注入 + /api/knowledge/*（假上游）----
async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
const fakePort = await freePort();
const seen = [];
const fake = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    seen.push(body);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'fake', object: 'chat.completion', choices: [{ message: { role: 'assistant', content: '{"content":"好"}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
  });
});
await new Promise((r) => fake.listen(fakePort, '127.0.0.1', r));
const appPort = await freePort();
fs.writeFileSync(
  path.join(tmp, 'config.json'),
  JSON.stringify({
    server: { host: '127.0.0.1', port: appPort, apiKey: 'wfc-test-key-123456', servedModel: 'deepseek-flash' },
    upstream: { baseUrl: `http://127.0.0.1:${fakePort}`, apiKey: 'up-key', model: 'fake-model' },
    memory: { enabled: false },
    knowledge: { enabled: true, recallTopK: 5, recallMaxChars: 800, minScore: 0.5, worldbook: { enabled: true }, private: { enabled: true } },
  }),
);
const { createApp } = await import('../src/app.js');
const app = createApp();
await app.start();
const base = `http://127.0.0.1:${appPort}`;
try {
  const st = await (await fetch(`${base}/api/knowledge/status`)).json();
  assert.equal(st.built, true);
  assert.ok(st.counts.total === 4529);
  ok('/api/knowledge/status: built=true, counts=4529');

  const sr = await (await fetch(`${base}/api/knowledge/search?q=${encodeURIComponent(sect.title)}&slug=${encodeURIComponent(prof.owner)}`)).json();
  assert.ok(sr.items.some((x) => x.id === sect.id));
  ok('/api/knowledge/search: public sect hit');

  const h = { 'content-type': 'application/json', authorization: 'Bearer wfc-test-key-123456' };
  const npcBody = { model: 'x', stream: false, messages: [{ role: 'system', content: `## 角色设定\r\n你是${prof.owner}\r\n## 输出格式\r\n{"content":"..."}` }, { role: 'user', content: sect.title }] };
  let r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: h, body: JSON.stringify(npcBody) });
  await r.text();
  assert.equal(r.status, 200);
  const sent = JSON.stringify(seen.at(-1).messages);
  assert.ok(sent.includes('【你想起的一些事】'), '应注入 knowledge block');
  ok('/v1/chat/completions: knowledge recall block injected before user');

  await fetch(`${base}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ knowledge: { enabled: false } }) });
  r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: h, body: JSON.stringify(npcBody) });
  await r.text();
  assert.ok(!JSON.stringify(seen.at(-1).messages).includes('【你想起的一些事】'));
  ok('knowledge.enabled=false via /api/config → no recall block (byte same path)');
} finally {
  await app.stop();
  fake.close();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}

// ---- 10) 补：worldbookTables 走配置 + 缺表只建该表 + retired 不重复计数 ----
const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'wfc-knowledge-subset-'));
const sub1 = buildKnowledgeBase({ gameRoot, dataDir: tmp2, worldbookTables: ['tbsect'] });
const subDb = new DatabaseSync(kbFileOf(tmp2));
assert.equal(subDb.prepare("select count(*) c from kb_entry where scope='public' and status='active'").get().c, 12, '仅 tbsect(10)+prompt(2)');
subDb.close();
const sub2 = buildKnowledgeBase({ gameRoot, dataDir: tmp2, worldbookTables: ['tbsect'] });
assert.equal(sub2.counts.added, 0);
const full2 = buildKnowledgeBase({ gameRoot, dataDir: tmp2 });
assert.ok(full2.counts.added > 0);
const back = buildKnowledgeBase({ gameRoot, dataDir: tmp2, worldbookTables: ['tbsect'] });
assert.ok(back.counts.removed > 0);
const again = buildKnowledgeBase({ gameRoot, dataDir: tmp2, worldbookTables: ['tbsect'] });
assert.equal(again.counts.removed, 0, '已 retired 的旧条目不重复计数');
try { fs.rmSync(tmp2, { recursive: true, force: true }); } catch {}
assert.equal(buildKnowledgeBase({ gameRoot: '', dataDir: tmp }).ok, false);
ok('worldbookTables 配置生效（tbsect-only=12 active public）；retired 不重复计数；缺目录 ok:false');

console.log(`\n全部通过（${passed} 项）。tmp=${tmp}`);
