/**
 * 思考强度（upstream.reasoningEffort）自测：纯函数 + 配置迁移 + 管理接口 + 假上游端到端。
 * 运行：node scripts/test-thinking-effort.mjs
 * 只在临时 WFC_HOME 里写文件，不碰 data/、data_test/。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wfc-thinking-effort-'));
process.env.WFC_HOME = tmp;
process.env.WFC_TEST = '1';

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`PASS ${passed}. ${name}`);
}

const cfgMod = await import('../src/config.js');
const { prepareUpstreamBody } = await import('../src/server.js');
const { REASONING_EFFORTS, defaults, ConfigStore } = cfgMod;

// ---- 1) 默认值与白名单 ----
const d = defaults();
assert.equal(d.upstream.reasoningEffort, 'low');
assert.equal('disableThinking' in d.upstream, false);
assert.deepEqual(REASONING_EFFORTS, ['auto', 'low', 'high', 'max']);
ok('defaults: reasoningEffort=low, no disableThinking, whitelist');

// ---- 2) prepareUpstreamBody 纯函数 ----
const c0 = { upstream: { model: 'up-model', reasoningEffort: 'auto' } };
const b0 = { model: 'game-model', messages: [{ role: 'user', content: 'hi' }] };
let o = prepareUpstreamBody(b0, c0, { applyEffort: true });
assert.equal(o.model, 'up-model');
assert.equal('reasoning_effort' in o, false);
assert.equal('thinking' in o, false);
ok('auto: no reasoning_effort / thinking added');

for (const v of ['low', 'high', 'max']) {
  const out = prepareUpstreamBody(b0, { upstream: { ...c0.upstream, reasoningEffort: v } }, { applyEffort: true });
  assert.equal(out.reasoning_effort, v);
  assert.equal('thinking' in out, false);
}
ok('low/high/max: top-level reasoning_effort only, no thinking object');

// 非 NPC 分支（compressor/probe）传 applyEffort 默认 false → 不注入
let out = prepareUpstreamBody(b0, { upstream: { ...c0.upstream, reasoningEffort: 'max' } });
assert.equal('reasoning_effort' in out, false);
out = prepareUpstreamBody(b0, { upstream: { ...c0.upstream, reasoningEffort: 'max' } }, { applyEffort: false });
assert.equal('reasoning_effort' in out, false);
ok('applyEffort:false (compressor/probe) → no injection');

// 调用方已带 thinking / reasoning_effort → 一个都不动
out = prepareUpstreamBody(
  { ...b0, thinking: { type: 'enabled' } },
  { upstream: { ...c0.upstream, reasoningEffort: 'max' } },
  { applyEffort: true },
);
assert.deepEqual(out.thinking, { type: 'enabled' });
assert.equal('reasoning_effort' in out, false);
out = prepareUpstreamBody(
  { ...b0, reasoning_effort: 'low' },
  { upstream: { ...c0.upstream, reasoningEffort: 'max' } },
  { applyEffort: true },
);
assert.equal(out.reasoning_effort, 'low');
ok('caller thinking / reasoning_effort wins (never overwritten)');

out = prepareUpstreamBody(
  { ...b0, thinking: null, reasoning_effort: null },
  { upstream: { ...c0.upstream, reasoningEffort: 'high' } },
  { applyEffort: true },
);
assert.equal(out.reasoning_effort, 'high');
ok('thinking:null / reasoning_effort:null treated as unset → inject');

// ---- 3) ConfigStore 迁移：旧 disableThinking 键删掉，不映射档位 ----
fs.rmSync(path.join(tmp, 'config.json'), { force: true });
let store = new ConfigStore();
assert.equal(store.get().upstream.reasoningEffort, 'low');
ok('ConfigStore first run: reasoningEffort low');

fs.writeFileSync(
  path.join(tmp, 'config.json'),
  JSON.stringify({ upstream: { baseUrl: 'https://api.deepseek.com', apiKey: 'x', model: 'deepseek-flash', disableThinking: true } }),
);
store = new ConfigStore();
assert.equal('disableThinking' in store.get().upstream, false);
assert.equal(store.get().upstream.reasoningEffort, 'low');
assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'config.json'), 'utf8')).upstream.disableThinking, undefined);
ok('legacy disableThinking:true is deleted, reasoningEffort falls back to default low (no mapping)');

fs.writeFileSync(
  path.join(tmp, 'config.json'),
  JSON.stringify({ upstream: { reasoningEffort: 'high', disableThinking: false } }),
);
store = new ConfigStore();
assert.equal(store.get().upstream.reasoningEffort, 'high');
assert.equal('disableThinking' in store.get().upstream, false);
ok('legacy key removed even when custom reasoningEffort present');

// ---- 4) HTTP 管理接口 + 假上游端到端 ----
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
    res.end(
      JSON.stringify({
        id: 'fake',
        object: 'chat.completion',
        choices: [{ message: { role: 'assistant', content: '{"content":"你好"}' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
    );
  });
});
await new Promise((r) => fake.listen(fakePort, '127.0.0.1', r));

const appPort = await freePort();
fs.writeFileSync(
  path.join(tmp, 'config.json'),
  JSON.stringify({
    server: { host: '127.0.0.1', port: appPort, apiKey: 'wfc-test-key-123456', servedModel: 'deepseek-flash' },
    upstream: { baseUrl: `http://127.0.0.1:${fakePort}`, apiKey: 'up-key', model: 'fake-model', reasoningEffort: 'auto' },
    memory: { enabled: false },
  }),
);
const { createApp } = await import('../src/app.js');
const app = createApp();
await app.start();
const base = `http://127.0.0.1:${appPort}`;
try {
  let r = await fetch(`${base}/api/status`);
  let j = await r.json();
  assert.equal(j.upstream.reasoningEffort, 'auto');
  assert.equal('disableThinking' in j.upstream, false);
  ok('/api/status: reasoningEffort=auto, no disableThinking');

  r = await fetch(`${base}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ upstream: { reasoningEffort: 'low' } }) });
  assert.equal(r.status, 200);
  j = await (await fetch(`${base}/api/status`)).json();
  assert.equal(j.upstream.reasoningEffort, 'low');
  ok('/api/config PUT reasoningEffort=low round-trip');

  for (const bad of ['medium', 'none', 'bogus']) {
    r = await fetch(`${base}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ upstream: { reasoningEffort: bad } }) });
    assert.equal(r.status, 400, `reject ${bad}`);
  }
  j = await (await fetch(`${base}/api/status`)).json();
  assert.equal(j.upstream.reasoningEffort, 'low');
  ok('/api/config rejects unknown effort values (400), previous value kept');

  const npcBody = {
    model: 'x',
    stream: false,
    messages: [
      { role: 'system', content: '## 角色设定\r\n你是测试仙长\r\n## 输出格式\r\n{"content":"..."}' },
      { role: 'user', content: '你好' },
    ],
  };
  const h = { 'content-type': 'application/json', authorization: 'Bearer wfc-test-key-123456' };
  r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: h, body: JSON.stringify(npcBody) });
  await r.text();
  assert.equal(r.status, 200);
  assert.equal(seen.at(-1).reasoning_effort, 'low');
  ok('fake upstream sees reasoning_effort=low on NPC call');

  await fetch(`${base}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ upstream: { reasoningEffort: 'auto' } }) });
  r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: h, body: JSON.stringify(npcBody) });
  await r.text();
  assert.equal('reasoning_effort' in seen.at(-1), false);
  ok('auto: no reasoning_effort reaches upstream');

  await fetch(`${base}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ upstream: { reasoningEffort: 'max' } }) });
  r = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({ model: 'x', stream: false, messages: [{ role: 'system', content: '你是对话记忆压缩器' }, { role: 'user', content: '压缩一下' }] }),
  });
  await r.text();
  assert.equal('reasoning_effort' in seen.at(-1), false);
  ok('compressor request is not injected (applyEffort gate)');

  r = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({ model: 'x', stream: false, messages: [{ role: 'system', content: '普通探测' }, { role: 'user', content: 'hello' }] }),
  });
  await r.text();
  assert.equal('reasoning_effort' in seen.at(-1), false);
  ok('probe request is not injected (applyEffort gate)');
} finally {
  await app.stop();
  fake.close();
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {}
}

console.log(`\nALL PASS (${passed})`);
