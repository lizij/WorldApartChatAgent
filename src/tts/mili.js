/**
 * mili-tts 引擎：官方 web wasm bundle（zh-en 双语共享 trunk + FiLM voice adapter），本地 CPU、24 kHz。
 *
 * 0.25.0 起替代 Kokoro 成为内置的本地神经语音引擎。只暴露两个女声：
 *   linxi（林溪，御姐向） / suqing（苏晴，温厚）
 *
 * 资源在 exe 同层 tts-engines/mili/（正式档/测试档共用）：
 *   files.json + bin/{simd,relaxed}.wasm + glue + yomi + trunk + 两个 .film.gguf。
 * Wasm 模块在 node:worker_threads 的常驻 worker 里加载（不阻塞主线程）；模型只加载一次，
 * 两个 126 KiB 的 voice adapter 常驻热切换。见 docs/mili-tts.md。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { DATA_DIR } from '../config.js';

export const ENGINE_ROOT = path.join(path.dirname(DATA_DIR), 'tts-engines');
export const ENGINE_DIR = path.join(ENGINE_ROOT, 'mili');

export const MILI_VOICES = [
  { name: 'linxi', label: '林溪（女）', gender: 'female' },
  { name: 'suqing', label: '苏晴（女）', gender: 'female' },
];

export function voiceByName(name) {
  return MILI_VOICES.find((v) => v.name === name) || null;
}

/** 读取 files.json；文件缺失/坏掉就当成未安装。 */
function readManifest() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ENGINE_DIR, 'files.json'), 'utf8'));
  } catch {
    return null;
  }
}

function manifestFiles(manifest) {
  if (!manifest) return [];
  const out = [];
  for (const k of ['simd', 'relaxed']) {
    const b = manifest[k];
    if (b?.wasm?.name) out.push(b.wasm.name);
    if (b?.glue) out.push(b.glue);
  }
  if (manifest.yomi?.name) out.push(manifest.yomi.name);
  if (manifest.trunk?.name) out.push(manifest.trunk.name);
  for (const v of manifest.voices || []) if (v?.file?.name) out.push(v.file.name);
  return out;
}

/** 引擎文件是否齐备（files.json 列出的全部文件非空）。 */
export function isInstalled() {
  const m = readManifest();
  const files = manifestFiles(m);
  if (!files.length) return false;
  return files.every((rel) => {
    try {
      return fs.statSync(path.join(ENGINE_DIR, rel)).size > 0;
    } catch {
      return false;
    }
  });
}

/** 引擎占用的字节数（只算 manifest 列出的文件）。 */
export function engineBytes() {
  const m = readManifest();
  let sum = 0;
  for (const rel of manifestFiles(m)) {
    try { sum += fs.statSync(path.join(ENGINE_DIR, rel)).size; } catch {}
  }
  return sum;
}

// —— worker 路径：开发态 src/tts/mili-worker.mjs；打包后 dist/mili-worker.cjs ——

function hereDir() {
  try {
    if (import.meta && import.meta.url) return path.dirname(fileURLToPath(import.meta.url));
  } catch {}
  if (typeof __dirname === 'string') return __dirname;
  return process.cwd();
}

function workerPath() {
  const candidates = [
    path.join(hereDir(), 'mili-worker.mjs'),
    path.join(hereDir(), 'mili-worker.cjs'),
    path.join(hereDir(), '..', '..', 'dist', 'mili-worker.cjs'),
  ];
  for (const p of candidates) if (fs.existsSync(p)) return p;
  return candidates[0];
}

// —— 常驻 worker / 串行队列 / 缓存 ——

let worker = null;
let nextId = 1;
let stopping = false;
let chain = Promise.resolve();
const pending = new Map();
const cache = new Map();
const CACHE_MAX = 8;
const TIMEOUT_MS = 120000;

function rejectAll(reason) {
  for (const [id, p] of pending) {
    clearTimeout(p.timer);
    p.resolve({ ok: false, reason, detail: null });
    pending.delete(id);
  }
}

function killWorker() {
  const w = worker;
  worker = null;
  if (w) {
    try { w.removeAllListeners(); w.terminate(); } catch {}
  }
}

function getWorker() {
  if (worker) return worker;
  const w = new Worker(workerPath(), { workerData: { dir: ENGINE_DIR }, execArgv: [] });
  w.on('message', (msg) => {
    if (!msg || msg.type !== 'result') return;
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.ok) p.resolve({ ok: true, wav: Buffer.from(msg.wav), synthMs: msg.synthMs, sampleRate: msg.sampleRate });
    else p.resolve({ ok: false, reason: msg.reason || 'mili_failed', detail: msg.detail || null });
  });
  const fail = (err) => {
    const e = err?.message || String(err);
    for (const [id, p] of pending) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, reason: 'mili_failed', detail: e });
      pending.delete(id);
    }
    if (worker === w) worker = null;
  };
  w.on('error', fail);
  w.on('exit', (code) => { if (worker === w) worker = null; if (code && code !== 0) fail(new Error('worker exit ' + code)); });
  worker = w;
  return w;
}

function postJob(payload) {
  return new Promise((resolve) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      killWorker();
      resolve({ ok: false, reason: 'tts_timeout', detail: `${TIMEOUT_MS} ms` });
    }, TIMEOUT_MS);
    pending.set(id, { resolve, timer });
    try {
      getWorker().postMessage({ id, ...payload });
    } catch (err) {
      pending.delete(id);
      clearTimeout(timer);
      resolve({ ok: false, reason: 'mili_failed', detail: String(err?.message || err) });
    }
  });
}

/** 同一时刻只允许一个合成任务（与 Kokoro 的 MAX_CONCURRENCY=1 同思路）。 */
function enqueue(fn) {
  const run = chain.then(fn, fn);
  chain = run.then(() => {}, () => {});
  return run;
}

function fingerprint(parts) {
  return crypto.createHash('sha1').update(parts.join('\u0001')).digest('hex');
}

/** 粗估毫秒（官方 demo 实测：10 条 13–36 秒音频 382–1285 ms → 约 6–9 ms/字）。 */
export function estimateMs({ chars }) {
  return Math.round(120 + chars * 8);
}

/**
 * 合成一段文本。
 * @param {{text:string, voice:string, rate?:number|null, pitch?:number|null}} job
 * @returns {Promise<{ok:boolean, wav?:Buffer, reason?:string, synthMs?:number, cached?:boolean, detail?:string}>}
 */
export async function synthesize(job) {
  const text = String(job.text || '').trim();
  if (!text) return { ok: false, reason: 'empty_text' };
  if (stopping) return { ok: false, reason: 'tts_stopping' };
  if (!isInstalled()) return { ok: false, reason: 'mili_not_installed' };

  const voice = voiceByName(job.voice);
  if (!voice) {
    return {
      ok: false,
      reason: 'voice_unavailable',
      detail: `mili-tts 音色「${job.voice || '(未指定)'}」不可用。程序不会改用其它音色；请重新选择。`,
    };
  }

  const rate = Number.isFinite(Number(job.rate)) && Number(job.rate) > 0 ? Math.min(Math.max(Number(job.rate), 0.25), 4) : 1;
  // tts.pitch 是倍率（0.5~2）；mili 的 pitch 参数是半音（官方界面 -6~6），换算式 12*log2(倍率)
  const pitchMult = Number.isFinite(Number(job.pitch)) && Number(job.pitch) > 0 ? Number(job.pitch) : 1;
  const pitch = Math.max(-6, Math.min(6, 12 * Math.log2(pitchMult)));

  const key = fingerprint([text, voice.name, String(rate), String(pitch)]);
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return { ok: true, wav: hit, cached: true };
  }

  const r = await enqueue(() => (stopping ? { ok: false, reason: 'tts_stopping' } : postJob({ type: 'speak', text, voice: voice.name, speed: rate, pitch, seed: 0 })));
  if (!r.ok) {
    return { ok: false, reason: r.reason, detail: r.detail, synthMs: r.synthMs };
  }
  cache.set(key, r.wav);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return { ok: true, wav: r.wav, synthMs: r.synthMs };
}

export function shutdown() {
  stopping = true;
  rejectAll('tts_stopping');
  killWorker();
  cache.clear();
  chain = Promise.resolve();
}

export function reset() {
  stopping = false;
  rejectAll('tts_reset');
  killWorker();
  cache.clear();
  chain = Promise.resolve();
}
