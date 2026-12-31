/**
 * mili-tts 的 worker_threads 入口：加载官方 web wasm bundle（zh-en 前端 + yomi + trunk + FiLM adapter），
 * 在常驻 worker 里回应 {type:'speak'}。mili.js 负责队列/缓存/超时。
 *
 * 协议：收到 {id, type:'speak', text, voice, speed, pitch, seed}
 *   → 回 {type:'result', id, ok:true, wav:ArrayBuffer, synthMs, sampleRate}
 *   → 或 {type:'result', id, ok:false, reason:'voice_unavailable'|'mili_failed', detail}
 */
import fs from 'node:fs';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';

const DIR = workerData.dir;

function copyIntoWasm(mod, bytes) {
  const at = mod.reserve(bytes.length);
  new Uint8Array(mod.wasm_memory().buffer, at, bytes.length).set(bytes);
}

function loudness(audio, size) {
  const out = [];
  for (let at = 0; at < audio.length; at += size) {
    const end = Math.min(audio.length, at + size);
    let sum = 0;
    for (let i = at; i < end; i++) sum += audio[i] * audio[i];
    out.push(Math.min(1, Math.sqrt(sum / (end - at)) * 4));
  }
  return out;
}

/** 在句末补一点停顿（与官方 web/site/reading.js 的 rest/rested 同一算法）。 */
function rest(audio, seconds, sampleRate, hop) {
  if (!seconds) return audio;
  const size = sampleRate / 100;
  const loud = loudness(audio, size);
  let last = -1;
  for (let i = loud.length - 1; i >= 0; i--) if (loud[i] > 0.04) { last = i; break; }
  const frames = Math.ceil(((last + 1) * size + seconds * sampleRate - audio.length) / hop);
  if (frames <= 0) return audio;
  const out = new Float32Array(audio.length + frames * hop);
  out.set(audio);
  return out;
}

function restSeconds(text, sentence, next) {
  const spans = sentence.symbol_spans || [];
  const ends = spans.findLast(Boolean)?.utf16_end;
  const begins = next?.symbol_spans?.find(Boolean)?.utf16_start;
  if (ends === undefined || begins === undefined) return 0;
  if (/[\n\r]/.test(text.slice(ends, begins))) return 0.75;
  const mark = sentence.symbols.at(-2);
  return /^[.!?…]$/.test(mark) ? 0.5 : /^[,;]$/.test(mark) ? 0.25 : 0;
}

function wav(parts, sampleRate) {
  let length = 0;
  for (const p of parts) length += p.length;
  const buf = Buffer.allocUnsafe(44 + length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + length * 2, 4); buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(length * 2, 40);
  let at = 44;
  for (const part of parts) for (const v of part) {
    buf.writeInt16LE(Math.max(-1, Math.min(1, v)) * 32767, at); at += 2;
  }
  return buf;
}

let mod = null;
let mili = null;
let handles = null;
let sampleRate = 24000;
let hop = 1;
let initPromise = null;

async function init() {
  const files = JSON.parse(fs.readFileSync(path.join(DIR, 'files.json'), 'utf8'));
  // relaxed SIMD：与官方 web/site/worker.js 相同的探测；Node 不支持时退回 simd build。
  const relaxed = WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,15,1,13,0,65,1,253,15,65,2,253,15,253,128,2,11]));
  const cfg = files[relaxed ? 'relaxed' : 'simd'] || files.simd;
  const glue = await import(pathToFileURL(path.join(DIR, cfg.glue)).href);
  const code = fs.readFileSync(path.join(DIR, cfg.wasm.name));
  await glue.default({ module_or_path: code });
  mod = glue;
  mili = new mod.Mili();
  mili.load_yomi(fs.readFileSync(path.join(DIR, files.yomi.name)));
  copyIntoWasm(mod, fs.readFileSync(path.join(DIR, files.trunk.name)));
  mili.load_trunk();
  handles = new Map();
  for (const v of files.voices) {
    copyIntoWasm(mod, fs.readFileSync(path.join(DIR, v.file.name)));
    const handle = mili.load_adapter();
    handles.set(v.voice, handle);
    // 热一下（官方 demo 的写法），首句少一次抖动
    try { mili.speak(['<bos>', 'a', '<eos>'], new Uint8Array([0, 1, 0]), handle, 0.98, 0, 0).free(); } catch {}
  }
  sampleRate = mili.sample_rate();
  hop = mili.hop();
}

function speak(text, voice, speed, pitch, seed) {
  const h = handles.get(voice);
  if (h === undefined) return { ok: false, reason: 'voice_unavailable', detail: `未知 mili-tts 音色「${voice}」` };
  const sentences = JSON.parse(mili.read(text));
  if (!sentences.length) return { ok: false, reason: 'empty_text' };
  const parts = [];
  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i];
    const effective = Math.min(4, Math.max(0.25, speed * (s.default_speed || 1)));
    const sp = mili.speak(s.symbols, Uint8Array.from(s.tones), h, effective, pitch, seed);
    let audio = sp.audio();
    sp.free();
    const seconds = restSeconds(text, s, sentences[i + 1]);
    if (i + 1 < sentences.length && seconds) audio = rest(audio, seconds, sampleRate, hop);
    parts.push(audio);
  }
  return { ok: true, wav: wav(parts, sampleRate), sampleRate };
}

parentPort.on('message', async (msg) => {
  if (!msg || msg.type !== 'speak') return;
  const started = Date.now();
  try {
    if (!mili) await (initPromise || (initPromise = init()));
    const out = speak(msg.text, msg.voice, Number.isFinite(msg.speed) ? msg.speed : 1, Number.isFinite(msg.pitch) ? msg.pitch : 0, Number.isFinite(msg.seed) ? msg.seed : 0);
    if (!out.ok) {
      parentPort.postMessage({ type: 'result', id: msg.id, ok: false, reason: out.reason, detail: out.detail });
      return;
    }
    parentPort.postMessage({ type: 'result', id: msg.id, ok: true, wav: out.wav, synthMs: Date.now() - started, sampleRate: out.sampleRate }, [out.wav.buffer]);
  } catch (err) {
    parentPort.postMessage({ type: 'result', id: msg.id, ok: false, reason: 'mili_failed', detail: String(err?.message || err).slice(0, 300) });
  }
});

initPromise = init().catch((err) => {
  try { parentPort.postMessage({ type: 'result', id: -1, ok: false, reason: 'mili_failed', detail: String(err?.message || err).slice(0, 300) }); } catch {}
});
