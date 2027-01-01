/**
 * 游戏编辑器「视频管理」子 tab 自测。
 * 运行：node scripts/test-video-manager.mjs [游戏目录]
 * 只读游戏目录；WFC_HOME 指向临时目录，绝不写 data/、data_test/。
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
if (!gameRoot || !fs.existsSync(path.join(gameRoot, 'WorldApart_Data', 'StreamingAssets', 'MergedVideoResources~'))) {
  console.log('SKIP: 未找到游戏目录（可用 WFC_GAME_EDITOR_GAME_ROOT 或第一个参数指定）');
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wfc-video-manager-'));
process.env.WFC_HOME = tmp;
process.env.WFC_TEST = '1';
process.env.WFC_GAME_EDITOR_GAME_ROOT = gameRoot;

let passed = 0;
function ok(name) { passed += 1; console.log(`PASS ${passed}. ${name}`); }

const { createGameEditorService } = await import('../src/gameEditor/index.js');

let cfg = { gameEditor: { gameRoot } };
const svc = createGameEditorService({
  config: { get: () => cfg, update: (p) => { cfg = { ...cfg, ...p }; } },
});

// ---- 1) 视频索引：全量三类 ----
const t0 = Date.now();
const idx = svc.listVideos();
const ms1 = Date.now() - t0;
assert.equal(idx.total, 466, '466 位实名 NPC（排除 npc_0）');
assert.equal(idx.videoCount, 749, '749 张视频卡 = 143 留影 + 26 结缘 + 580 场景');
assert.deepEqual(idx.groupCounts, { liuying: 143, jieyuan: 26, scene: 580 });
assert.equal(idx.missing.length, 3, '3 条柳秀娘留影缺视频目录');
assert.deepEqual(idx.missing.map((x) => x.entryId).sort((a, b) => a - b), [11014, 11015, 11016]);
assert.ok(idx.missing.every((x) => x.npcId === 100001 && x.npcName === '柳秀娘'));

const n100000 = idx.npcs.find((x) => x.id === 100000);
assert.equal(n100000.name, '苏倾盏');
assert.deepEqual(n100000.counts, { liuying: 3, jieyuan: 1, scene: 2 });
assert.equal(n100000.videoCount, 6);
assert.ok(!JSON.stringify(idx).includes('filePath'), '响应不能泄露 filePath');
assert.ok(!idx.npcs.some((x) => x.id === 0), 'npc_0 占位不展示');

const allVideos = idx.npcs.flatMap((n) => n.groups.flatMap((g) => g.videos));
assert.equal(allVideos.length, 749);
assert.equal(new Set(allVideos.map((v) => v.id)).size, 749, 'video id 唯一');
assert.ok(allVideos.every((v) => v.durationSec > 0 && v.width > 0 && v.height > 0 && v.size > 0));
const liuyingVideo = allVideos.find((v) => v.id === 'ly-10001');
assert.deepEqual(liuyingVideo, {
  id: 'ly-10001', title: '留影·卷一', durationSec: 32.067, width: 2560, height: 1440, size: 30127129, hasThumb: true,
  audioTracks: [{ id: 'au-ly-10001-1', startSec: 1, endSec: 31.066666666666666 }],
});
assert.ok(allVideos.find((v) => v.id === 'jy-20008').hasThumb === false, '结缘无官方截图');
assert.equal(allVideos.find((v) => v.id === 'jy-20008').audioTracks.length, 3, '结缘 3 段音轨');
assert.equal(allVideos.filter((v) => v.audioTracks.length > 0).length, 168, '有音轨视频 168（留影143+结缘25）');
assert.equal(allVideos.reduce((s, v) => s + v.audioTracks.length, 0), 211, '音轨总数 211');
assert.deepEqual(allVideos.find((v) => v.id === 'jy-20006').audioTracks, [], '沈桐桐无音轨（容错）');
assert.ok(allVideos.filter((v) => v.id.startsWith('sc-')).every((v) => v.audioTracks.length === 0), '场景无音轨');
console.log(`PASS 1-8 video index (${ms1}ms): 466 NPC / 749 videos / ${JSON.stringify(idx.groupCounts)} / 168 audio`);

// ---- 2) 白名单文件解析 + 路径安全 ----
const f = svc.getVideoFile('ly-10001');
assert.ok(f && f.filePath.endsWith(path.join('cine', '9917079', 'Video_cine_9917079_bank_1.mp4')));
assert.equal(f.size, 30127129);
const fd = fs.openSync(f.filePath, 'r'); const sig = Buffer.alloc(8); fs.readSync(fd, sig, 0, 8, 0); fs.closeSync(fd);
assert.equal(sig.toString('latin1', 4, 8), 'ftyp', '普通 mp4（ftyp）');
assert.equal(svc.getVideoFile('jy-20008').filePath.endsWith(path.join('cine', '9905012', 'Video_cine_9905012_bank_1.mp4')), true);
assert.ok(svc.getVideoFile(allVideos.find((v) => v.id.startsWith('sc-')).id));
assert.equal(svc.getVideoFile('../x'), null);
assert.equal(svc.getVideoFile('ly-999999'), null);
assert.equal(svc.getVideoFile(''), null);
ok('whitelist getVideoFile: ly/jy/sc + path traversal rejected');

// ---- 3) 官方截图缩图（留影）/ null（结缘/场景）----
const tb = svc.getVideoThumb('ly-10001');
assert.ok(tb && tb[0] === 0x89 && tb[1] === 0x50 && tb[2] === 0x4e && tb[3] === 0x47, 'PNG signature');
assert.equal(tb.readUInt32BE(16), 480, '缩到 480 宽');
assert.equal(tb.readUInt32BE(20), 240, '16:9');
assert.equal(svc.getVideoThumb('jy-20008'), null, '结缘没有官方截图 → 前端 canvas 首帧兜底');
assert.equal(svc.getVideoThumb('sc-100000-10005-b1'), null);
assert.equal(svc.getVideoThumb('nope'), null);
ok('videoThumb: official Photography PNG 480×240, others null');

// ---- 3b) 视频音轨：wem → Ogg Vorbis ----
const ao = svc.getVideoAudio('au-ly-10001-1');
assert.ok(ao && ao.slice(0, 4).toString() === 'OggS', 'OggS magic');
assert.equal(ao.length, 426833, 'wem→ogg size fixed');
assert.ok(svc.getVideoAudio('au-jy-20008-2') && svc.getVideoAudio('au-jy-20008-2').slice(0, 4).toString() === 'OggS');
assert.equal(svc.getVideoAudio('au-nope'), null);
assert.equal(svc.getVideoAudio('ly-10001'), null);
ok('videoAudio: wem→Ogg (OggS, 426833B) + unknown null');

// ---- 4) HTTP：列表 / Range / 缩略图 / 路径安全 ----
async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
const port = await freePort();
fs.writeFileSync(
  path.join(tmp, 'config.json'),
  JSON.stringify({
    server: { host: '127.0.0.1', port, apiKey: 'wfc-test-key-123456', servedModel: 'deepseek-flash' },
    upstream: { baseUrl: 'http://127.0.0.1:1', apiKey: 'x', model: 'x' },
    memory: { enabled: false },
    gameEditor: { gameRoot },
  }),
);
const { createApp } = await import('../src/app.js');
const app = createApp();
await app.start();
const base = `http://127.0.0.1:${port}`;
try {
  const vr = await (await fetch(`${base}/api/game-editor/videos`)).json();
  assert.equal(vr.ok, true);
  assert.equal(vr.total, 466);
  assert.equal(vr.videoCount, 749);
  assert.equal(vr.npcs.length, 466);
  assert.ok(!JSON.stringify(vr).includes('filePath'));

  const size = 30127129;
  let r = await fetch(`${base}/api/game-editor/video/ly-10001`, { headers: { Range: 'bytes=0-1' } });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('content-range'), `bytes 0-1/${size}`);
  assert.equal(r.headers.get('accept-ranges'), 'bytes');
  assert.equal((await r.arrayBuffer()).byteLength, 2);

  r = await fetch(`${base}/api/game-editor/video/ly-10001`, { headers: { Range: 'bytes=-100' } });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('content-range'), `bytes ${size - 100}-${size - 1}/${size}`);
  assert.equal((await r.arrayBuffer()).byteLength, 100);

  r = await fetch(`${base}/api/game-editor/video/ly-10001`, { headers: { Range: 'bytes=100-199' } });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('content-length'), '100');
  assert.equal(r.headers.get('content-range'), `bytes 100-199/${size}`);
  await r.arrayBuffer();

  r = await fetch(`${base}/api/game-editor/video/ly-10001`, { headers: { Range: 'bytes=99999999999-' } });
  assert.equal(r.status, 416);
  assert.equal(r.headers.get('content-range'), `bytes */${size}`);

  r = await fetch(`${base}/api/game-editor/video/ly-10001`, { method: 'HEAD' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-length'), String(size));
  assert.equal(r.headers.get('accept-ranges'), 'bytes');

  r = await fetch(`${base}/api/game-editor/video/ly-10001`, { method: 'HEAD', headers: { Range: 'bytes=0-9' } });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('content-length'), '10');

  r = await fetch(`${base}/api/game-editor/video/ly-10001`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-length'), String(size));
  await r.body.cancel();

  assert.equal((await fetch(`${base}/api/game-editor/video/nope`)).status, 404);
  assert.equal((await fetch(`${base}/api/game-editor/video/..%2F..%2Fetc%2Fpasswd`)).status, 404);

  r = await fetch(`${base}/api/game-editor/video-thumb/ly-10001`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/png');
  const b = Buffer.from(await r.arrayBuffer());
  assert.equal(b.readUInt32BE(16), 480);
  assert.equal((await fetch(`${base}/api/game-editor/video-thumb/jy-20008`)).status, 404);

  r = await fetch(`${base}/api/game-editor/video-audio/au-ly-10001-1`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'audio/ogg');
  const ab = Buffer.from(await r.arrayBuffer());
  assert.equal(ab.slice(0, 4).toString(), 'OggS');
  assert.equal(ab.length, 426833);
  r = await fetch(`${base}/api/game-editor/video-audio/au-ly-10001-1`, { headers: { Range: 'bytes=0-1' } });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('content-range'), 'bytes 0-1/426833');
  assert.equal((await r.arrayBuffer()).byteLength, 2);
  assert.equal((await fetch(`${base}/api/game-editor/video-audio/nope`)).status, 404);

  ok('HTTP: /videos 466/749, Range 206/416/HEAD, stream 200, thumb PNG, audio Ogg 200/206, traversal 404');
} finally {
  await app.stop();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}

// ---- 5) 前端接线静态检查 ----
const appJs = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
assert.ok(html.includes('data-ge-tab="video"') && html.includes('id="geVideoPane"') && html.includes('id="geVideoModal"'));
assert.ok(appJs.includes('geLoadVideoList') && appJs.includes('geOpenVideoNpc') && appJs.includes('geCaptureVideoPoster'));
assert.ok(appJs.includes('geVideoAudioAttach') && appJs.includes('geVideoAudioSync') && html.includes('id="geVideoPlayer"'));
assert.ok(appJs.includes('视频直接从游戏目录读取（只读）'), 'video-specific copy present');
assert.ok(html.includes('id="geVideoVolume"') && html.includes('id="geVideoMute"') && appJs.includes('geVideoVolumeInput'), 'custom volume control present');
assert.ok(html.includes('id="geVideoPlay"') && html.includes('id="geVideoProgress"') && html.includes('id="geVideoRate"') && html.includes('id="geVideoFullscreen"'), 'full custom control bar present');
assert.ok(!html.includes('id="geVideoPlayer" controls'), 'native video controls removed');
assert.ok(html.includes('id="geVideoPrev"') && html.includes('id="geVideoNext"') && html.includes('id="geVideoPage"'), 'video pager present');
assert.ok(appJs.includes('geVideoGoPage') && appJs.includes('videoPageSize') && appJs.includes('videoScrollTop'), 'video pagination + scroll restore wiring');
assert.ok(appJs.includes('geVideoAutoPageSize') && appJs.includes('GE_VIDEO_PAGE_ROWS'), 'adaptive page size wiring present');
assert.ok(css.includes('.ge-video-modal-box:fullscreen') && css.includes('object-fit: contain'), 'fullscreen fill layout css present');
assert.ok(appJs.includes('geVideoFsWake') && appJs.includes('ge-video-fs-idle') && css.includes('.ge-video-fs-idle'), 'fullscreen auto-hide wiring present');
ok('frontend wiring: nav button, pane, modal, canvas poster fallback, audio sync + copy + volume UI + full controls + pager + adaptive + fullscreen css/auto-hide present');

console.log(`\n全部通过（${passed} 项）。tmp=${tmp}`);
