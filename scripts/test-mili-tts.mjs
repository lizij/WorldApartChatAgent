/**
 * mili-tts 引擎 / Kokoro 下线自测：默认值、注册表、音色解析、真实合成、旧值提示、HTTP 接口。
 * 运行：node scripts/test-mili-tts.mjs
 * 只在临时 WFC_HOME 里写文件，不碰 data/、data_test/。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wfc-mili-tts-'));
const dataDir = path.join(tmp, 'data');
fs.mkdirSync(dataDir, { recursive: true });
fs.cpSync(path.join(root, 'tts-engines', 'mili'), path.join(tmp, 'tts-engines', 'mili'), { recursive: true });
process.env.WFC_HOME = dataDir;
process.env.WFC_TEST = '1';

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`PASS ${passed}. ${name}`);
}

const cfgMod = await import('../src/config.js');
const tts = await import('../src/tts/index.js');

// ---- 1) 配置默认 ----
const d = cfgMod.defaults();
assert.equal(d.tts.voices.female, 'mili:linxi');
assert.equal(d.tts.voices.male, 'windows:Microsoft Kangkang');
assert.equal('kokoro' in d.tts, false);
ok('defaults: female=mili:linxi, no tts.kokoro');

// 旧 tts.kokoro 整段被清，旧 kokoro:* 值不被自动改成 mili（不静默换音色）
const legacy = { tts: { voices: { male: 'kokoro:zm_yunxi', female: 'kokoro:zf_xiaoyi' }, kokoro: { threads: 4 } } };
cfgMod.normalizeTts(legacy);
assert.equal('kokoro' in legacy.tts, false);
assert.equal(legacy.tts.voices.female, 'kokoro:zf_xiaoyi');
ok('normalizeTts: drops tts.kokoro, keeps old kokoro:* value for explicit re-pick');

// ---- 2) 注册表 ----
const all = await tts.listAllVoices({ tts: { voices: {} } }, { force: true });
const milis = all.filter((v) => v.engine === 'mili');
assert.deepEqual(milis.map((v) => v.id).sort(), ['mili:linxi', 'mili:suqing']);
assert.equal(all.some((v) => String(v.engine).includes('kokoro')), false);
assert.equal(milis.every((v) => v.available && v.kind === 'local' && v.gender === 'female'), true);
assert.equal(tts.ENGINE_LABEL.mili, 'mili-tts');
ok('registry: 2 mili voices, no kokoro voices');

// 旧 kokoro 音色给明确的下线提示
const old = await tts.resolveVoiceById('kokoro:zf_xiaoyi', { tts: { voices: {} } });
assert.equal(old.problem.code, 'voice_unavailable');
assert.match(old.problem.detail, /Kokoro 引擎已下线/);
ok('resolveVoiceById(kokoro:*): explicit 已下线 message, no fallback');

// ---- 3) 真合成 ----
assert.equal(tts.isMiliInstalled(), true);
assert.ok(tts.engineStatus({}).mili.bytes > 15000000);
const text = '今天天气真好，我们一起去城外走走，顺便买点东西回来。';
const a = await tts.synthesizeMili({ text, voice: 'linxi', rate: 1, pitch: 1 });
assert.equal(a.ok, true);
assert.equal(a.wav.slice(0, 4).toString(), 'RIFF');
assert.equal(a.wav.readUInt32LE(24), 24000);
assert.ok(a.wav.length > 200000);
ok('synthesize mili:linxi: RIFF/WAV 24kHz');
const b = await tts.synthesizeMili({ text, voice: 'suqing', rate: 1, pitch: 1 });
assert.equal(b.ok, true);
assert.notEqual(a.wav.length, b.wav.length);
ok('synthesize mili:suqing: different audio from linxi');
const c = await tts.synthesizeMili({ text, voice: 'linxi', rate: 1, pitch: 1 });
assert.equal(c.cached, true);
ok('cache hit');
const bad = await tts.synthesizeMili({ text, voice: 'nope', rate: 1, pitch: 1 });
assert.equal(bad.ok, false);
assert.equal(bad.reason, 'voice_unavailable');
ok('unknown mili voice -> voice_unavailable');
const pick = await tts.pickVoice(null, { tts: { voices: { female: 'mili:linxi', male: 'windows:Microsoft Kangkang' }, defaultGender: 'female' } });
assert.equal(pick.voice.id, 'mili:linxi');
ok('pickVoice -> mili:linxi');
const slow = await tts.synthesizeMili({ text, voice: 'linxi', rate: 0.5, pitch: 1 });
assert.ok(slow.wav.length > a.wav.length);
ok('rate 0.5 -> longer audio');
const high = await tts.synthesizeMili({ text, voice: 'linxi', rate: 1, pitch: 2 });
assert.equal(high.ok, true);
assert.equal(high.wav.equals(a.wav), false);
ok('pitch 2 -> different audio');
const sp = await tts.speak({ raw: text, slug: null, cfg: { tts: { voices: { female: 'mili:linxi', male: 'windows:Microsoft Kangkang' }, defaultGender: 'female', readMode: 'all', skipActions: true, maxChars: 600, rate: 1, pitch: 1 } } });
assert.equal(sp.ok, true);
assert.equal(sp.engine, 'mili');
ok('speak() -> mili path');
const empty = await tts.synthesizeMili({ text: '   ', voice: 'linxi', rate: 1, pitch: 1 });
assert.equal(empty.reason, 'empty_text');
ok('empty text -> empty_text');
const mf = path.join(tmp, 'tts-engines', 'mili', 'files.json');
fs.renameSync(mf, mf + '.bak');
assert.equal(tts.isMiliInstalled(), false);
fs.renameSync(mf + '.bak', mf);
ok('missing files.json -> isMiliInstalled false');

tts.shutdown();
const afterStop = await tts.synthesizeMili({ text, voice: 'linxi', rate: 1, pitch: 1 });
assert.equal(afterStop.reason, 'tts_stopping');
tts.reset();
ok('shutdown -> tts_stopping; reset -> usable again');

// ---- 4) HTTP ----
async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
const port = await freePort();
fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ server: { host: '127.0.0.1', port, apiKey: 'k' } }));
const { createApp } = await import('../src/app.js');
const app = createApp();
await app.start();
const base = `http://127.0.0.1:${port}`;
try {
  const j = await (await fetch(`${base}/api/tts/voices`)).json();
  assert.equal(j.engines.mili.installed, true);
  assert.equal('kokoro' in j.engines, false);
  assert.ok(j.voices.some((v) => v.id === 'mili:linxi'));
  ok('GET /api/tts/voices: mili present, kokoro gone');
  const q = await fetch(`${base}/api/tts/voices?refresh=1&x=1`).catch(() => null);
  assert.ok(q);
  assert.equal((await fetch(`${base}/api/tts/install`)).status, 404);
  ok('GET /api/tts/install -> 404');
  const pv = await fetch(`${base}/api/tts/preview`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ voice: 'mili:linxi', text: '你好' }) });
  assert.equal(pv.status, 200);
  assert.equal(pv.headers.get('content-type'), 'audio/wav');
  ok('POST /api/tts/preview mili:linxi -> audio/wav');
  const put = await fetch(`${base}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tts: { voices: { female: 'mili:suqing' } } }) });
  assert.equal(put.status, 200);
  ok('PUT /api/config accepts mili:suqing');
  const putBad = await fetch(`${base}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tts: { voices: { female: 'kokoro:zf_xiaoyi' } } }) });
  assert.equal(putBad.status, 400);
  ok('PUT /api/config rejects kokoro:* after removal');
} finally {
  await app.stop();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
console.log(`\nALL PASS (${passed})`);
