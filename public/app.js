/* 管理页逻辑：配置读写、SSE 实时日志、NPC 记忆浏览。原生 JS，无依赖。 */
'use strict';

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

let statusCache = null;
let currentKind = 'all';
let logPausedAdd = false;
// 「AI 修改记忆」草稿：{ slug, prompt, text }；仅作前端预览态，保存/取消即清空
let draftState = null;

async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) throw new Error(path + ' -> ' + r.status + ' ' + (await r.text().catch(() => '')));
  return r.json();
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function setConn(on) {
  const el = $('#connState');
  el.className = 'conn-state ' + (on ? 'online' : 'offline');
  el.lastChild.textContent = on ? ' 服务运行中' : ' 服务已断开';
}

// —— 请求重写缓存机制（短名 + 悬浮说明；后续机制在这里追加）——
const CACHE_MODE_OPTIONS = [
  {
    value: 'none',
    label: '不启用',
    desc: '每次请求都完整重写，不读取也不写入缓存。',
  },
  {
    value: 'exact',
    label: '模块指纹缓存',
    desc: '同一段设定没变就直接复用上次结果，只重写改过的段；全部命中时本轮不调用上游。',
  },
];

function cacheModeSelected() {
  return document.querySelector('input[name="rwCacheMode"]:checked')?.value || 'none';
}

function updateCacheModeHint() {
  const hint = $('#rwCacheModeHint');
  if (!hint) return;
  const mode = cacheModeSelected();
  hint.textContent = (CACHE_MODE_OPTIONS.find((x) => x.value === mode) || {}).desc || '';
}

/**
 * 记忆上限交叉校验提示：maxMemoryChars 受 maxTokens 物理约束（中文约 1.4 汉字/token），
 * 而注入预算必须 ≥ 上限，否则写得进、注入不到。
 */
function renderMemoryLimitHint(c) {
  const el = $('#memLimitHint');
  if (!el) return;
  const s = c?.memory?.summarizer || {};
  const configured = Number(s.maxMemoryChars) || 0;
  const maxTokens = Number(s.maxTokens) || 0;
  const effective = Number(c?.limits?.memoryEffectiveChars) || configured;
  const inject = Number(c?.limits?.injectEffectiveChars) || Number(c?.memory?.injectMaxChars) || 0;
  if (configured > 0 && effective > 0 && effective < configured) {
    el.textContent =
      `⚠ maxTokens（${maxTokens}）最多只写得动约 ${effective} 字，你填的 ${configured} 字超出部分写不出来。` +
      `请把 maxTokens 提到 ${Math.ceil(configured / 1.4)} 以上。`;
    el.className = 'hint warn';
    return;
  }
  el.textContent = `记忆最多 ${configured} 字，注入上限 ${inject} 字。`;
  el.className = 'hint';
}

/** 渲染单选行；每项 title 提供鼠标悬浮说明，选中项说明同时显示在下方。 */
function renderCacheModes(selected = 'none') {
  const host = $('#rwCacheModes');
  if (!host) return;
  host.innerHTML = CACHE_MODE_OPTIONS.map(
    (o) =>
      `<label class="cache-mode" title="${esc(o.desc)}">` +
      `<input type="radio" name="rwCacheMode" value="${esc(o.value)}"${o.value === selected ? ' checked' : ''} />` +
      `<span>${esc(o.label)}</span></label>`,
  ).join('');
  host.querySelectorAll('input[name="rwCacheMode"]').forEach((el) => {
    el.addEventListener('change', updateCacheModeHint);
  });
  updateCacheModeHint();
}

// 默认端口；后端在端口被占用时会自动顺延并把实际端口写回配置。
const DEFAULT_PORT = 8790;

// —— 配置 ——
async function loadStatus() {
  const s = await api('/api/status');
  statusCache = s;
  $('#version').textContent = 'v' + s.version + (s.isTest ? ' · 测试档' : '');
  $('#baseUrl').value = s.baseUrl;
  $('#apiKey').value = s.apiKey;
  $('#servedModelView').value = s.servedModel;
  $('#dataDirView').value = s.dataDir || '';
  renderPortNotice(s);
  setConn(true);
}

/** 端口被自动顺延过（已写回配置，重启也不会回到 8790）时必须告诉玩家改游戏里的 Base URL。 */
function renderPortNotice(s) {
  const el = $('#portNotice');
  if (!el) return;
  const port = Number(s?.port) || 0;
  const auto = s?.portFallback;
  if (auto && auto.to) {
    // 本次启动确实发生过顺延：强提醒，否则游戏还指着旧端口，会表现为“游戏没反应”。
    el.hidden = false;
    el.className = 'hint warn';
    el.textContent =
      `⚠ 端口 ${auto.from} 已被占用，本程序自动改用 ${port}（已保存到配置，重启仍是 ${port}）。` +
      `请把游戏里的 Base URL 改成 http://127.0.0.1:${port}/v1，否则游戏会连不上。`;
    return;
  }
  if (port && port !== DEFAULT_PORT) {
    // 玩家自己改过端口：只提示两边要一致，不说成“自动切换”。
    el.hidden = false;
    el.className = 'hint';
    el.textContent = `当前使用非默认端口 ${port}，游戏里的 Base URL 需与之一致：http://127.0.0.1:${port}/v1`;
    return;
  }
  el.hidden = true;
  el.textContent = '';
}

async function loadConfig() {
  const c = await api('/api/config');
  $('#upBaseUrl').value = c.upstream.baseUrl || '';
  $('#upModel').value = c.upstream.model || '';
  $('#upApiKey').value = '';
  $('#upApiKey').placeholder = c.upstream.apiKeySet ? '已设置（' + c.upstream.apiKey + '），留空不修改' : '未设置，请填写';
  $('#upReasoningEffort').value = c.upstream.reasoningEffort || 'auto';
  $('#upIncludeUsage').checked = !!c.upstream.includeUsage;
  $('#upConnectTimeout').value = c.upstream.connectTimeoutMs ?? 15000;
  $('#upRequestTimeout').value = c.upstream.requestTimeoutMs ?? 300000;
  $('#memEnabled').checked = !!c.memory.enabled;
  $('#memSnapshot').checked = !!c.memory.snapshotSystem;
  $('#sumEnabled').checked = !!c.memory.summarizer.enabled;
  $('#memInjectChars').value = c.memory.injectMaxChars;
  $('#sumEvery').value = c.memory.summarizer.everyTurns;
  $('#sumMaxChars').value = c.memory.summarizer.maxMemoryChars;
  renderMemoryLimitHint(c);
  $('#promptsEnabled').checked = !!c.prompts?.enabled;
  $('#promptsGlobal').value = c.prompts?.global || '';
  const rw = c.requestRewrite || {};
  $('#rwEnabled').checked = !!rw.enabled;
  $('#rwMaxTokens').value = rw.maxTokens ?? 6000;
  $('#rwTimeout').value = rw.timeoutMs ?? 60000;
  $('#rwTemperature').value = rw.temperature ?? 0.2;
  renderCacheModes(rw.cache?.mode === 'exact' ? 'exact' : 'none');
  const cast = c.multiNpc || {};
  $('#castEnabled').checked = !!cast.enabled;
  $('#castMaxCoStars').value = cast.maxCoStars ?? 1;
  $('#castMaxCalls').value = cast.maxCallsPerTurn ?? 2;
  $('#castTranscriptTurns').value = cast.transcriptTurns ?? 8;
  $('#castSpeakPolicy').value = cast.speakPolicy || 'addressed';
  $('#castOutputStyle').value = cast.outputStyle || 'script';
  $('#castTailWait').value = cast.actorTailWaitMs ?? 3000;
  $('#castAutoExitMin').value = Math.round((cast.autoExitIdleMs ?? 7200000) / 60000);
  $('#castAllowSilence').checked = cast.allowASilence !== false;
  $('#castWritesMemory').checked = !!cast.coStarWritesMemory;
  $('#castSkipOnTask').checked = cast.skipOnTask !== false;
  $('#castAutoStage').checked = !!cast.autoStage;
  const tts = c.tts || {};
  $('#ttsEnabled').checked = !!tts.enabled;
  $('#ttsReadMode').value = tts.readMode === 'dialogue' ? 'dialogue' : 'all';
  $('#ttsSkipActions').checked = tts.skipActions !== false;
  $('#ttsRate').value = tts.rate ?? 1;
  $('#ttsPitch').value = tts.pitch ?? 1;
  $('#ttsVolume').value = tts.volume ?? 0.8;
  $('#ttsMaxChars').value = tts.maxChars ?? 600;
  $('#ttsDefaultGender').value = tts.defaultGender === 'male' ? 'male' : 'female';
  updateTtsSkipVisibility();
  initTtsPlayer(tts);
  // 配置里保存的两套音色（统一 ID），用于「已失效」判断与回填
  ttsConfigVoices = {
    male: String(tts.voices?.male || ''),
    female: String(tts.voices?.female || ''),
  };
  // 音色清单要等 /api/tts/voices（枚举系统语音约 0.4s，放到切到「对话增强」页时再做）
  if (ttsVoicesLoaded) renderVoiceSelects();
  const kb = c.knowledge || {};
  $('#kbEnabled').checked = !!kb.enabled;
  $('#kbWorldbook').checked = !!kb.worldbook?.enabled;
  $('#kbPrivate').checked = !!kb.private?.enabled;
  $('#kbTopK').value = kb.recallTopK ?? 5;
  $('#kbMaxChars').value = kb.recallMaxChars ?? 800;
  $('#kbMinScore').value = kb.minScore ?? 0.5;
  loadKnowledgeStatus().catch(() => {});
}

async function loadKnowledgeStatus() {
  const el = $('#kbStatus');
  const dot = $('#kbDot');
  if (!el) return;
  try {
    const st = await api('/api/knowledge/status');
    const counts = st.counts || {};
    const fmt = (x) => Number(x || 0).toLocaleString('en-US');
    if (st.built) {
      el.textContent =
        `已建 ${fmt(counts.total)} 条：世界书 ${fmt(counts.public)} 条 · 人物卡 ${fmt(counts.private)} 条` +
        (st.stale ? ' · 设定改过，请点「重建知识库」' : '') +
        (st.enabled ? '' : ' · 尚未启用');
      if (dot) dot.className = 'kb-status-dot ' + (st.stale ? 'warn' : 'ok');
    } else {
      el.textContent = '还没建好：先设好游戏目录，再点「重建知识库」。';
      if (dot) dot.className = 'kb-status-dot';
    }
  } catch (e) {
    el.textContent = '状态读取失败：' + String(e.message || e);
    if (dot) dot.className = 'kb-status-dot warn';
  }
}

$('#saveUpstream').addEventListener('click', async () => {
  const patch = {
    upstream: {
      baseUrl: $('#upBaseUrl').value.trim(),
      model: $('#upModel').value.trim(),
      reasoningEffort: $('#upReasoningEffort').value,
      includeUsage: $('#upIncludeUsage').checked,
      connectTimeoutMs: Number($('#upConnectTimeout').value) || 15000,
      requestTimeoutMs: Number($('#upRequestTimeout').value) || 300000,
    },
  };
  const key = $('#upApiKey').value.trim();
  if (key) patch.upstream.apiKey = key;
  await api('/api/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
  $('#upApiKey').value = '';
  flashSaved('memSaved', '上游配置已保存并即时生效');
  loadStatus();
  loadConfig();
});

$('#saveMemory').addEventListener('click', async () => {
  await api('/api/config', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      memory: {
        enabled: $('#memEnabled').checked,
        snapshotSystem: $('#memSnapshot').checked,
        injectMaxChars: Number($('#memInjectChars').value) || 2000,
        summarizer: {
          enabled: $('#sumEnabled').checked,
          everyTurns: Number($('#sumEvery').value) || 4,
          maxMemoryChars: Number($('#sumMaxChars').value) || 800,
        },
      },
    }),
  });
  flashSaved('memSaved', '记忆设置已保存');
  loadConfig();
});

$('#savePrompts').addEventListener('click', async () => {
  await api('/api/config', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      prompts: { enabled: $('#promptsEnabled').checked, global: $('#promptsGlobal').value },
    }),
  });
  flashSaved('promptsSaved', '提示词设置已保存');
});

$('#saveKnowledge').addEventListener('click', async () => {
  await api('/api/config', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      knowledge: {
        enabled: $('#kbEnabled').checked,
        worldbook: { enabled: $('#kbWorldbook').checked },
        private: { enabled: $('#kbPrivate').checked },
        recallTopK: Number($('#kbTopK').value) || 5,
        recallMaxChars: Number($('#kbMaxChars').value) || 800,
        minScore: $('#kbMinScore').value.trim() === '' ? undefined : Number($('#kbMinScore').value),
      },
    }),
  });
  flashSaved('kbSaved', '知识库设置已保存');
  loadConfig();
});

$('#kbRebuild').addEventListener('click', async () => {
  const el = $('#kbStatus');
  el.textContent = '正在构建知识库…（约 2 秒）';
  try {
    const r = await api('/api/knowledge/rebuild', { method: 'POST' });
    if (r.ok) {
      const fmt = (x) => Number(x || 0).toLocaleString('en-US');
      el.textContent = `已重建 ${fmt(r.counts?.total)} 条：世界书 ${fmt(r.counts?.public)} 条 · 人物卡 ${fmt(r.counts?.private)} 条`;
      const dot = $('#kbDot'); if (dot) dot.className = 'kb-status-dot ok';
    } else {
      el.textContent = '重建失败：' + (r.error || '未知错误');
    }
  } catch (e) {
    el.textContent = '重建失败：' + String(e.message || e);
  }
});

$('#kbSearchBtn').addEventListener('click', async () => {
  const q = $('#kbSearchQ').value.trim();
  const slug = ($('#kbSearchSlug')?.value || '').trim();
  const out = $('#kbSearchOut');
  out.hidden = false;
  if (!q) { out.textContent = '请输入关键词'; return; }
  try {
    const r = await api(
      '/api/knowledge/search?q=' + encodeURIComponent(q) + (slug ? '&slug=' + encodeURIComponent(slug) : ''),
    );
    const items = r.items || [];
    out.innerHTML = items.length
      ? items
          .map(
            (x) =>
              '<div class="kb-hit"><div class="kb-hit-title">' + esc(x.title || '（无题）') +
              '<span class="kb-hit-score">相关度 ' + esc(x.score) + ' · ' + esc(x.chars) + ' 字</span></div>' +
              '<div class="kb-hit-prev">' + esc(x.preview || '') + '</div>' +
              '<div class="kb-hit-id">' + esc(x.id) + '</div></div>',
          )
          .join('')
      : '<div class="kb-hit-empty">没有命中。找 NPC 的私人人物卡时请在「NPC 名」里填对他的名字（注意同音字，例如「赤遥」不是「赤瑶」）；也确认知识库已启用。</div>';
  } catch (e) {
    out.textContent = '检索失败：' + String(e.message || e);
  }
});

$('#saveRewrite').addEventListener('click', async () => {
  await api('/api/config', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      requestRewrite: {
        enabled: $('#rwEnabled').checked,
        maxTokens: Number($('#rwMaxTokens').value) || 6000,
        timeoutMs: Number($('#rwTimeout').value) || 60000,
        temperature: Number($('#rwTemperature').value),
        cache: { mode: cacheModeSelected() },
      },
    }),
  });
  flashSaved('rwSaved', '重写设置已保存');
});

$('#saveCast').addEventListener('click', async () => {
  const want = $('#castEnabled').checked;
  if (want && !(statusCache?.multiNpc?.enabled)) {
    const ok = window.confirm(
      '多 NPC 共演开启后：\n\n' +
        '· 每轮可能多一次上游调用，token 消耗明显增加；\n' +
        '· 玩家点名配角时，首字延迟约 +1~2 秒；\n' +
        '· 配角的台词会显示在主角的气泡里（游戏只接受一条回复）。\n\n' +
        '如果同时开启「请求重写」，token 与延迟会进一步叠加。\n\n确定开启吗？',
    );
    if (!ok) {
      $('#castEnabled').checked = false;
      return;
    }
  }
  await api('/api/config', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      multiNpc: {
        enabled: want,
        maxCoStars: Number($('#castMaxCoStars').value) || 1,
        maxCallsPerTurn: Number($('#castMaxCalls').value) || 2,
        transcriptTurns: Number($('#castTranscriptTurns').value) || 8,
        speakPolicy: $('#castSpeakPolicy').value,
        outputStyle: $('#castOutputStyle').value,
        actorTailWaitMs: Number($('#castTailWait').value) || 3000,
        autoExitIdleMs: Math.round((Number($('#castAutoExitMin').value) || 120) * 60000),
        allowASilence: $('#castAllowSilence').checked,
        coStarWritesMemory: $('#castWritesMemory').checked,
        skipOnTask: $('#castSkipOnTask').checked,
        autoStage: $('#castAutoStage').checked,
      },
    }),
  });
  flashSaved('castSaved', '共演设置已保存');
  loadStatus();
  loadConfig();
});

function flashSaved(id, text) {
  const el = $('#' + id);
  el.textContent = '✓ ' + text;
  setTimeout(() => (el.textContent = ''), 2500);
}

// ============================================================
// 语音朗读（TTS）
// 声音由本页 <audio> 播放；合成在后端按需触发（不点播放就零开销）。
// 自动播放只认 SSE 新日志，不补播历史、不因日志筛选而失效。
// ============================================================

/** 自动播放水位：只播 seq 大于它的记录。 */
let ttsSeqWatermark = 0;
/** 已自动播过的 rid（手动播放不受限）。 */
const ttsPlayed = new Set();
/** 待播队列（最多 2 条，避免堆积）。 */
const ttsQueue = [];
let ttsPlaying = null; // { rid, objectUrl }
let ttsVolume = 0.8;
let ttsEnabledCache = false;

function updateTtsSkipVisibility() {
  const wrap = $('#ttsSkipWrap');
  if (!wrap) return;
  wrap.hidden = $('#ttsReadMode').value !== 'all';
}

/** 页面加载时用配置初始化播放器音量与自动播放状态。 */
function initTtsPlayer(ttsCfg) {
  ttsVolume = Number(ttsCfg?.volume ?? 0.8);
  const audio = $('#ttsAudio');
  if (audio) audio.volume = Math.min(Math.max(ttsVolume, 0), 1);
  const turningOn = !!ttsCfg?.enabled && !ttsEnabledCache;
  ttsEnabledCache = !!ttsCfg?.enabled;
  // 刚打开自动朗读：从现在起算，历史回复不补播
  if (turningOn) ttsSeqWatermark = currentMaxSeq();
}

function currentMaxSeq() {
  let max = ttsSeqWatermark;
  $$('#logList .log-item').forEach((el) => {
    const seq = Number(el.dataset.seq);
    if (Number.isFinite(seq) && seq > max) max = seq;
  });
  return max;
}

/** 取音频：fetch + blob（能读到 404/204/错误 JSON）。 */
async function ttsFetch(rid, slug, { auto = false } = {}) {
  const qs = new URLSearchParams();
  if (slug) qs.set('slug', slug);
  if (auto) qs.set('auto', '1');
  const r = await fetch(`/api/tts/audio/${encodeURIComponent(rid)}?${qs.toString()}`);
  if (r.status === 204) return null; // 该 NPC 已静音
  if (!r.ok) {
    let msg = `HTTP ${r.status}`;
    try {
      const j = await r.json();
      msg = j?.error?.message || j?.message || msg;
    } catch {}
    throw new Error(msg);
  }
  return r.blob();
}

/** 播放请求序号：换一条播放/停止时让在飞的 fetch 结果失效，避免旧结果抢占播放器。 */
let ttsReqSeq = 0;

function ttsStopInternal() {
  ttsReqSeq += 1;
  const audio = $('#ttsAudio');
  if (ttsPlaying?.objectUrl) {
    try {
      URL.revokeObjectURL(ttsPlaying.objectUrl);
    } catch {}
  }
  ttsPlaying = null;
  resetActiveTtsButton();
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load?.();
  }
}

/** 当前播放中对应的日志按钮：换一条播放时要把上一条恢复成「▶ 播放」。 */
let ttsActiveBtn = null;

function resetActiveTtsButton() {
  if (!ttsActiveBtn) return;
  const btn = ttsActiveBtn;
  btn.textContent = btn.dataset.label || '▶ 播放';
  btn.dataset.playing = '';
  btn.disabled = false;
  ttsActiveBtn = null;
}

async function ttsPlay({ rid, slug, auto = false } = {}) {
  ttsStopInternal();
  const myId = ttsReqSeq;
  let blob;
  try {
    blob = await ttsFetch(rid, slug, { auto });
  } catch (err) {
    if (myId !== ttsReqSeq) return false;
    setTtsStatus('朗读失败：' + String(err.message || err), true);
    return false;
  }
  // 合成期间玩家又点了别的（或按了停止）：丢弃这次结果
  if (myId !== ttsReqSeq) return false;
  if (!blob) {
    // 204：该 NPC 已静音。自动播放时静默跳过，手动播放要告诉玩家原因
    if (!auto) setTtsStatus('这个 NPC 已静音（可在「NPC 记忆」页开启）', true);
    return false;
  }
  const audio = $('#ttsAudio');
  if (!audio) return false;
  const url = URL.createObjectURL(blob);
  ttsPlaying = { rid, objectUrl: url };
  audio.volume = Math.min(Math.max(ttsVolume, 0), 1);
  audio.src = url;
  try {
    await audio.play();
    return true;
  } catch {
    setTtsStatus('浏览器拦截了自动播放：点一下页面任意位置即可恢复', true);
    return false;
  }
}

function setTtsStatus(text, isError = false) {
  const el = $('#ttsStatus');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'saved-hint' + (isError ? ' warn' : '');
}

/** 队列推进：串行播放，不打断当前句。 */
function ttsPump() {
  if (ttsPlaying || !ttsQueue.length) return;
  const job = ttsQueue.shift();
  ttsPlay(job).then((ok) => {
    if (!ok) {
      ttsPlaying = null;
      ttsPump();
    }
  });
}

$('#ttsAudio')?.addEventListener('ended', () => {
  ttsStopInternal();
  ttsPump();
});

/** SSE 新日志到达时调用：只有开自动朗读、且是新的 NPC 回复才播。 */
function maybeAutoPlayTts(rec) {
  const seq = Number(rec?.seq) || 0;
  if (seq > ttsSeqWatermark) ttsSeqWatermark = seq;
  if (!ttsEnabledCache) return;
  if (rec?.kind !== 'npc' || rec?.status !== 'done') return;
  if (!rec?.hasDetail || !(rec?.replyChars > 0)) return;
  if (!rec?.rid || ttsPlayed.has(rec.rid)) return;
  if (seq <= 0) return;
  ttsPlayed.add(rec.rid);
  // 防止长时间运行后 Set 无限增长
  if (ttsPlayed.size > 500) ttsPlayed.delete(ttsPlayed.values().next().value);
  ttsQueue.push({ rid: rec.rid, slug: rec.slug || null, auto: true });
  while (ttsQueue.length > 2) ttsQueue.shift();
  ttsPump();
}

// 手动播放（执行日志里的 ▶）
async function ttsPlayFromLog(rec, btn) {
  const prev = btn.textContent;
  // 记住原始文案：换播放对象 / 播完时用它恢复
  if (!btn.dataset.label) btn.dataset.label = prev;
  btn.disabled = true;
  btn.textContent = '合成中…';
  const ok = await ttsPlay({ rid: rec.rid, slug: rec.slug || null, auto: false });
  btn.disabled = false;
  if (!ok) {
    btn.textContent = btn.dataset.label;
    btn.dataset.playing = '';
    return;
  }
  btn.textContent = '■ 停止';
  btn.dataset.playing = '1';
  ttsActiveBtn = btn;
}

$('#ttsReadMode')?.addEventListener('change', updateTtsSkipVisibility);

$('#ttsEnabled')?.addEventListener('change', async () => {
  const on = $('#ttsEnabled').checked;
  ttsEnabledCache = on;
  if (on) ttsSeqWatermark = Math.max(ttsSeqWatermark, 0);
  else {
    ttsQueue.length = 0;
    ttsStopInternal();
  }
  try {
    await api('/api/config', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tts: { enabled: on } }),
    });
    setTtsStatus(on ? '自动朗读已开启（只播之后的新回复）' : '自动朗读已关闭');
  } catch (err) {
    setTtsStatus('保存失败：' + String(err.message || err), true);
  }
});

$('#saveTts')?.addEventListener('click', async () => {
  const ttsPatch = {
    readMode: $('#ttsReadMode').value,
    skipActions: $('#ttsSkipActions').checked,
    rate: Number($('#ttsRate').value),
    pitch: Number($('#ttsPitch').value),
    volume: Number($('#ttsVolume').value),
    maxChars: Number($('#ttsMaxChars').value),
    defaultGender: $('#ttsDefaultGender').value,
  };
  const male = $('#ttsVoiceMale')?.value || '';
  const female = $('#ttsVoiceFemale')?.value || '';
  // 只拦「格式明显无效」的音色（不在已知清单里）。
  // **不要**在这里拦"引擎当前不可用"——用户可能正在同一次提交里填云端 Key，
  // 那时可用性还没生效；这类校验交给后端（它会用合并后的配置判断）。
  const bad = [male, female].filter((id) => id && !ttsAllVoices.some((x) => x.id === id));
  if (bad.length) {
    setTtsStatus(`音色「${bad.join('」「')}」已失效，请重新选择后再保存`, true);
    return;
  }
  ttsPatch.voices = {};
  if (male) ttsPatch.voices.male = male;
  if (female) ttsPatch.voices.female = female;

  // 云端引擎配置（只在展开填写时提交）
  // 云端配置：mode 始终提交（它决定"复用上游还是用独立配置"）；
  // 地址与 Key 只在用户展开并填写时提交，避免把复用上游的配置覆盖成空值。
  ttsPatch.cloud = { deepseek: { mode: $('#ttsCloudMode')?.value || 'auto' } };
  const details = $('#ttsCloudDetails');
  const cloudBox = $('#ttsCloudBox');
  const expanded = (details && details.open) || (cloudBox && !cloudBox.hidden);
  if (expanded) {
    ttsPatch.cloud.deepseek.baseUrl = ($('#ttsCloudBaseUrl')?.value || '').trim();
    ttsPatch.cloud.deepseek.timeoutMs = Math.round(Number($('#ttsCloudTimeout')?.value || 60) * 1000);
    const key = ($('#ttsCloudApiKey')?.value || '').trim();
    if (key) ttsPatch.cloud.deepseek.apiKey = key;
  }

  try {
    await api('/api/config', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tts: ttsPatch }),
    });
    if ($('#ttsCloudApiKey')) $('#ttsCloudApiKey').value = '';
    ttsVolume = Number($('#ttsVolume').value) || 0.8;
    const audio = $('#ttsAudio');
    if (audio) audio.volume = Math.min(Math.max(ttsVolume, 0), 1);
    flashSaved('ttsSaved', '语音设置已保存');
    await loadTtsEngines(true);
    loadConfig();
  } catch (err) {
    setTtsStatus('保存失败：' + String(err.message || err), true);
  }
});

async function ttsPreview(gender) {
  const sel = gender === 'male' ? $('#ttsVoiceMale') : $('#ttsVoiceFemale');
  const voice = sel && sel.value ? sel.value : null;
  const info = ttsAllVoices.find((v) => v.id === voice);
  const cloud = info && info.kind === 'cloud';
  setTtsStatus(cloud ? '云端合成中…' : info && info.engine === 'mili' ? 'mili-tts 合成中…' : '合成中…');
  try {
    const r = await fetch('/api/tts/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        gender,
        voice,
        rate: Number($('#ttsRate').value),
        pitch: Number($('#ttsPitch').value),
      }),
    });
    if (!r.ok) {
      let msg = `HTTP ${r.status}`;
      try {
        const j = await r.json();
        msg = j?.error?.message || msg;
      } catch {}
      throw new Error(msg);
    }
    const blob = await r.blob();
    ttsStopInternal();
    const audio = $('#ttsAudio');
    const url = URL.createObjectURL(blob);
    ttsPlaying = { rid: null, objectUrl: url };
    audio.volume = Math.min(Math.max(ttsVolume, 0), 1);
    audio.src = url;
    await audio.play();
    setTtsStatus('试听：' + (info ? `${info.engineLabel} · ${info.label}` : voice || (gender === 'male' ? '男声' : '女声')));
  } catch (err) {
    setTtsStatus('试听失败：' + String(err.message || err), true);
  }
}

$('#ttsPreviewMale')?.addEventListener('click', () => ttsPreview('male'));
$('#ttsPreviewFemale')?.addEventListener('click', () => ttsPreview('female'));
$('#ttsRefreshVoices')?.addEventListener('click', async () => {
  setTtsStatus('重新检测音色…');
  await loadTtsEngines(true);
  const n = ttsAllVoices.filter((v) => v.available).length;
  setTtsStatus(`已重新检测（${n} 个可用音色）`);
});
$('#ttsStop')?.addEventListener('click', () => {
  ttsQueue.length = 0;
  ttsStopInternal();
  setTtsStatus('已停止');
});

/** 打开「对话增强」页时才枚举系统语音（要起一次 PowerShell，约 0.4s）。 */
let ttsVoicesLoaded = false;
/** 统一音色清单（由 /api/tts/voices 提供，含引擎来源与可用性）。 */
let ttsAllVoices = [];
/** 当前保存的两套音色（统一 ID）。 */
let ttsConfigVoices = { male: '', female: '' };
/** 各引擎状态（mili-tts、云端配置）。 */
let ttsEngines = { mili: {}, deepseek: {}, windows: {} };

/** 音色选项的显示文案：引擎 + 本地/云端 + 名称。 */
function voiceOptionText(v) {
  const kind = v.kind === 'cloud' ? '云端' : '本地';
  const base = `【${v.engineLabel}】【${kind}】${v.label}`;
  return v.available ? base : `${base}（不可用：${v.note}）`;
}

/**
 * 填充「男声/女声音色」两个下拉。
 *
 * 音色是统一 ID（`<引擎>:<音色>`），所以本地与云端可以混搭：
 * 男声选 Windows、女声选 mili-tts 或 DeepSeek 这种组合是合法的。
 * 按引擎分组（optgroup），并把来源标在每一项上。
 * 不可用的音色**保留在列表里但置灰**，而不是隐藏——让用户看出"我配过它，现在不可用"。
 */
function renderVoiceSelects() {
  for (const [selId, gender] of [
    ['#ttsVoiceMale', 'male'],
    ['#ttsVoiceFemale', 'female'],
  ]) {
    const sel = $(selId);
    if (!sel) continue;
    const prev = sel.value;
    sel.innerHTML = '';
    sel.disabled = false;

    // 该性别可选 + 不可用的音色（不可用的也列出，便于解释为什么不能用）
    const list = ttsAllVoices.filter((v) => v.gender === gender);
    const configured = gender === 'male' ? ttsConfigVoices.male : ttsConfigVoices.female;

    if (!list.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = '（没有该性别的音色）';
      sel.appendChild(o);
      sel.disabled = true;
      continue;
    }

    // 按引擎分组：本地引擎在前，云端在后
    const groups = new Map();
    for (const v of list) {
      const key = v.engine;
      if (!groups.has(key)) {
        groups.set(key, {
          label: `${v.engineLabel}（${v.kind === 'cloud' ? '云端' : '本地'}）`,
          order: v.kind === 'cloud' ? 1 : 0,
          items: [],
        });
      }
      groups.get(key).items.push(v);
    }
    for (const [, g] of [...groups.entries()].sort((a, b) => a[1].order - b[1].order)) {
      const og = document.createElement('optgroup');
      og.label = g.label;
      for (const v of g.items) {
        const o = document.createElement('option');
        o.value = v.id;
        o.textContent = voiceOptionText(v);
        if (!v.available) {
          o.disabled = true;
          o.dataset.unavailable = '1';
        }
        og.appendChild(o);
      }
      sel.appendChild(og);
    }

    const exists = (id) => !!id && list.some((v) => v.id === id);
    const usable = (id) => list.some((v) => v.id === id && v.available);
    const wanted = prev || configured;
    if (exists(wanted) && usable(wanted)) {
      sel.value = wanted;
    } else if (wanted && exists(wanted)) {
      // 用户选过、但现在不可用：**不能选中禁用的 option**（浏览器会拒绝，导致
      // 显示与实际背离）。改为额外放一个可选项，用友好名 + 失效标注。
      const v = list.find((x) => x.id === wanted);
      const o = document.createElement('option');
      o.value = wanted;
      o.textContent = `【${v.engineLabel}】${v.label}（当前不可用）`;
      sel.insertBefore(o, sel.firstChild);
      sel.value = wanted;
      sel.dataset.unavailable = wanted;
    } else if (wanted) {
      // 完全不在清单里（比如旧引擎已下线）→ 显式标为失效
      const o = document.createElement('option');
      o.value = wanted;
      o.textContent = `${wanted.split(':').pop()}（已失效，请重选）`;
      sel.insertBefore(o, sel.firstChild);
      sel.value = wanted;
      sel.dataset.unavailable = wanted;
    } else {
      // 用户从没选过：按性别自动挑第一个可用的
      const first = list.find((v) => v.available);
      sel.value = first ? first.id : '';
    }
    if (!sel.dataset.unavailable) delete sel.dataset.unavailable;
  }
  updateTtsCloudNotice();
}

/** 当前选择里是否含云端音色 → 显示联网/计费提示；含不可用音色时一并提示。 */
function updateTtsCloudNotice() {
  const el = $('#ttsCloudNotice');
  if (!el) return;
  const sels = [$('#ttsVoiceMale'), $('#ttsVoiceFemale')].filter(Boolean);
  const ids = sels.map((s) => s.value).filter(Boolean);
  const info = ids.map((id) => ttsAllVoices.find((v) => v.id === id)).filter(Boolean);

  const msgs = [];
  // 选中的音色当前不可用（引擎缺失/云端未配置）→ 明确告知这条会念不出来
  const bad = info.filter((v) => !v.available);
  if (bad.length) {
    const names = bad.map((v) => `${v.engineLabel} ${v.label}`).join('、');
    msgs.push(`所选音色（${names}）当前不可用：朗读会报错并被跳过，不会自动换成别的声音。原因：${bad[0].note || '未知'}`);
  }
  const cloud = info.filter((v) => v.kind === 'cloud' && v.available);
  if (cloud.length) {
    const names = [...new Set(cloud.map((v) => v.engineLabel))].join('、');
    msgs.push(`当前含云端音色：朗读时会联网，台词文本会发送给 ${names}，并按字符计费。`);
  }

  if (!msgs.length) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.hidden = false;
  el.textContent = msgs.join(' ');
}

/** 读取引擎状态与音色清单，刷新界面。 */
async function loadTtsEngines(force = false) {
  // 系统语音枚举要起一次 PowerShell（约 0.4s），已加载过就不再重复。
  // force=true 用于「重新检测」按钮与安装完成后刷新。
  if (ttsVoicesLoaded && !force) {
    renderVoiceSelects();
    return;
  }
  try {
    const d = await api('/api/tts/voices' + (force ? '?refresh=1' : ''));
    ttsVoicesLoaded = true;

    ttsAllVoices = Array.isArray(d.voices) ? d.voices : [];
    ttsEngines = d.engines || {};
    ttsConfigVoices = {
      male: d.current?.male || '',
      female: d.current?.female || '',
    };

    renderVoiceSelects();
    renderMiliState(ttsEngines.mili || {});
    renderCloudState();

    const notice = $('#ttsNotice');
    if (notice) {
      if (!d.ok) {
        notice.hidden = false;
        notice.textContent = d.hint || '没有可用的音色。';
      } else {
        notice.hidden = true;
        notice.textContent = '';
      }
    }
  } catch (err) {
    const notice = $('#ttsNotice');
    if (notice) {
      notice.hidden = false;
      notice.textContent = '读取语音引擎失败：' + String(err.message || err);
    }
  }
}

/** 云端引擎状态：已就绪 / 需配置，以及复用来源。 */
function renderCloudState() {
  const ds = ttsEngines.deepseek || {};
  const badge = $('#ttsCloudStatus');
  const box = $('#ttsCloudBox');
  const hint = $('#ttsCloudHint');
  if (!badge) return;

  // 注意：这是 <input readonly>，只能写 value；textContent 不生效
  badge.value = ds.ready ? (ds.source === 'upstream' ? '已就绪（复用上游配置）' : '已就绪（独立配置）') : '未配置';
  badge.className = ds.ready ? 'ok' : 'warn';
  if (hint) hint.textContent = ds.reason || '';

  // 复用上游时不需要展示填写框（除非用户主动切换成 manual）
  const mode = $('#ttsCloudMode');
  if (mode && ds.mode) mode.value = ds.mode;
  const baseUrl = $('#ttsCloudBaseUrl');
  if (baseUrl && ds.baseUrl) baseUrl.value = ds.baseUrl;
  const timeout = $('#ttsCloudTimeout');
  if (timeout && ds.timeoutMs) timeout.value = String(Math.round(ds.timeoutMs / 1000));

  // 复用上游时不需要填地址与 Key；但配置方式仍要可见（用户可能想切成 manual）
  const reuse = ds.source === 'upstream' && (ds.mode || 'auto') === 'auto';
  if (box) box.hidden = reuse;
  const details = $('#ttsCloudDetails');
  if (details && !ds.ready) {
    // 确实配不出来时自动展开；它嵌在「引擎状态与管理」里，父级也要一并展开，
    // 否则展开了也看不见。
    details.open = true;
    const parent = details.closest('.fold');
    if (parent) parent.open = true;
  }
  syncCloudSummary();
}

/** summary 文案跟随展开状态，避免"已展开却还写着展开"。 */
function syncCloudSummary() {
  const d = $('#ttsCloudDetails');
  const t = $('#ttsCloudSummaryText');
  if (!d || !t) return;
  t.textContent = d.open ? '收起地址 / API Key / 超时' : '配置地址 / API Key / 超时';
}


/** mili-tts 内置引擎状态（随包预置，无下载）。 */
function renderMiliState(state) {
  const el = $('#ttsMiliStatus');
  if (!el) return;
  const bytes = Number(state?.bytes) || 0;
  if (state?.installed || state?.ready) {
    el.value = bytes ? `已就绪（占用 ${(bytes / 1048576).toFixed(1)} MB）` : '已就绪';
  } else { el.value = '未安装（tts-engines/mili 缺失）'; }
  const hintEl = $('#ttsEngineHint');
  if (hintEl) hintEl.textContent = (state?.installed || state?.ready) ? '' : '请确认 tts-engines/mili 目录文件完整';
}

// 音色变化时刷新「含云端音色」的提示
$('#ttsVoiceMale')?.addEventListener('change', updateTtsCloudNotice);
$('#ttsVoiceFemale')?.addEventListener('change', updateTtsCloudNotice);

/** 云端引擎：切换模式时决定是否展开填写框。 */
$('#ttsCloudMode')?.addEventListener('change', () => {
  const box = $('#ttsCloudBox');
  const ds = ttsEngines.deepseek || {};
  const manual = $('#ttsCloudMode').value === 'manual';
  if (box) box.hidden = !manual && ds.source === 'upstream';
});

// summary 文案随展开状态同步
$('#ttsCloudDetails')?.addEventListener('toggle', syncCloudSummary);
/** 云端引擎：连通性测试（可用未保存的临时配置）。 */
$('#ttsCloudTest')?.addEventListener('click', async () => {
  const btn = $('#ttsCloudTest');
  const msg = $('#ttsCloudTestMsg');
  if (btn) btn.disabled = true;
  if (msg) msg.textContent = '测试中…';
  try {
    const r = await api('/api/tts/cloud/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        deepseek: {
          mode: $('#ttsCloudMode')?.value || 'auto',
          baseUrl: ($('#ttsCloudBaseUrl')?.value || '').trim(),
          apiKey: ($('#ttsCloudApiKey')?.value || '').trim(),
        },
      }),
    });
    if (msg) {
      msg.textContent = r.ok
        ? `连接成功（${r.ms} ms${r.source === 'upstream' ? '，复用上游配置' : ''}）`
        : `失败：${r.detail || r.reason || '未知错误'}`;
      msg.className = 'saved-hint ' + (r.ok ? 'ok' : 'warn');
    }
  } catch (err) {
    if (msg) {
      msg.textContent = '测试失败：' + String(err.message || err);
      msg.className = 'saved-hint warn';
    }
  } finally {
    if (btn) btn.disabled = false;
  }
});


$$('[data-copy]').forEach((btn) =>
  btn.addEventListener('click', async () => {
    const v = $('#' + btn.dataset.copy).value;
    await navigator.clipboard.writeText(v);
    const old = btn.textContent;
    btn.textContent = '已复制';
    setTimeout(() => (btn.textContent = old), 1200);
  }),
);

// —— 游戏编辑器（v1：世界设定 + 人物设定）——
// 管理接口前缀 /api/game-editor/*；数据来自当前游戏安装的 Luban 表（catalog）+ local.ai-timeout 补丁。
const GE_LANGS = ['zh-Hans', 'zh-Hant', 'en-US'];
const GE_FIELD_LABEL = {
  speakStyle: '说话风格',
  hiddenPersona: '隐藏人设 · 实验',
  hiddenTrigger: '隐藏人设触发条件 · 实验',
  overDrive: '特殊指令 · 实验',
  propPlot: '人物背景',
  usePersonalIntimacyAttitude: '使用个人关系态度',
  attitudeByIntimacy: '亲密度态度',
  daoCompanionAttitudeByIntimacy: '道侣态度',
  daoCompanionGreeting: '道侣问候',
};
const GE_FIELD_ORDER = ['speakStyle', 'hiddenPersona', 'hiddenTrigger', 'overDrive', 'propPlot', 'usePersonalIntimacyAttitude', 'attitudeByIntimacy', 'daoCompanionAttitudeByIntimacy', 'daoCompanionGreeting'];
const geState = {
  status: null, tab: 'npc', page: 1, total: 0, pageSize: 24, q: '', only: false,
  npcList: [], npc: null, npcDraft: null, npcEntry: '', npcLang: 'zh-Hans',
  worldList: [], world: null, worldDraft: null, worldLang: 'zh-Hans',
  videoLoaded: false, videoList: [], videoSummary: null, videoNpc: null, videoQ: '', videoMissing: [],
  videoPage: 1, videoPageSize: 24, videoScrollTop: 0,
};
let geVideoLoading = false;
const geVideoPosterCache = new Map();
const geVideoPosterJobs = new Set();
let geVideoAudioNodes = [];
let geVideoAudioTimer = null;
let geVideoLastVolume = 1;

// 浏览器 textarea 会把值里的 CRLF 归一化成 LF（游戏旧补丁里 rule.worldview 是 CRLF）：
// 比较时先归一（否则没改也会被当成改动 → 把原版换行磨掉）；真要保存时把原换行风格补回去。
function geNormEol(s) { return String(s).replace(/\r\n/g, '\n'); }
function geEolFor(value, saved) {
  const s = String(value);
  return String(saved).includes('\r\n') && !s.includes('\r') ? s.replace(/\n/g, '\r\n') : s;
}
function geInitial(name) { const t = String(name || '').trim(); return t ? t.slice(0, 1) : '?'; }
function geBadge(text, cls) { return `<span class="ge-badge${cls ? ' ' + cls : ''}">${esc(text)}</span>`; }

function geActivateSub(tab) {
  geState.tab = tab;
  $$('[data-ge-tab]').forEach((b) => b.classList.toggle('active', b.dataset.geTab === tab));
  const np = $('#geNpcPane');
  const wp = $('#geWorldPane');
  const vp = $('#geVideoPane');
  const sp = $('#geSettingsPane');
  if (np) np.hidden = tab !== 'npc';
  if (wp) wp.hidden = tab !== 'world';
  if (vp) vp.hidden = tab !== 'video';
  if (sp) sp.hidden = tab !== 'settings';
  if (tab !== 'video') geCloseVideoModal();
  const title = $('#geTitle');
  if (title) title.textContent = tab === 'world' ? '世界设定' : tab === 'settings' ? '游戏目录' : tab === 'video' ? '视频管理' : '人物设定';
  geUpdateStat();
  geRenderStatusCopy();
  if (tab === 'world' && !geState.worldList.length) geLoadWorldList().catch(() => {});
  if (tab === 'video' && !geState.videoLoaded) geLoadVideoList().catch(() => {});
}

function geUpdateStat() {
  const s = geState.status;
  const el = $('#geStat');
  if (!el || !s || !s.catalog || geState.tab === 'settings') { if (el) el.textContent = ''; return; }
  if (geState.tab === 'video') {
    el.textContent = geState.videoSummary ? `${geState.videoSummary.total} 位 · ${geState.videoSummary.videoCount} 个视频` : '';
    return;
  }
  el.textContent = geState.tab === 'world' ? `${s.catalog.counts.prompts} 个世界模板` : `${s.catalog.counts.npcs} 位人物`;
}

/** 游戏编辑器各子 tab 的页头文案（按实际功能写：视频管理是只读视频库，不是设定编辑）。 */
function geRenderStatusCopy() {
  const s = geState.status;
  const el = $('#geStatus');
  const de = $('#geStatusDetail');
  if (!el || !s) return;
  if (!s.gameRoot) el.textContent = '还没有选择游戏目录。请选择 WorldApart.exe 所在的文件夹。';
  else if (!s.gameRootValid) el.textContent = '这个文件夹里没有找到游戏数据，请重新选择。';
  else if (s.catalogError) el.textContent = '读取游戏数据失败，请重新选择游戏目录。';
  else if (geState.tab === 'video') {
    const sum = geState.videoSummary;
    el.textContent = sum
      ? `已连接 · 共 ${s.catalog.counts.npcs} 位人物 · ${sum.total} 位有相关视频 · ${sum.videoCount} 个视频`
      : '已连接 · 正在读取视频…';
  } else el.textContent = `已连接 · 共 ${s.catalog.counts.npcs} 位人物 · ${s.catalog.counts.prompts} 个世界模板 · 已修改 ${s.patch.customNpcs} 位人物 / ${s.patch.customWorlds} 个世界模板`;
  if (de) {
    if (!s.catalog) de.textContent = '';
    else if (geState.tab === 'video') {
      const c = geState.videoSummary && geState.videoSummary.groupCounts;
      de.textContent = c
        ? `视频直接从游戏目录读取（只读）：留影石 ${c.liuying} 条 · 结缘 ${c.jieyuan} 条 · NPC 场景视频 ${c.scene} 条；不复制文件，也不会改动游戏文件。`
        : '视频直接从游戏目录读取（只读），不复制文件，也不会改动游戏文件。';
    } else de.textContent = '修改会另存到本工具自己的设置里，不会改动游戏文件。';
  }
}

async function geLoadStatus() {
  const s = await api('/api/game-editor/status');
  geState.status = s;
  const rootEl = $('#geGameRoot');
  if (rootEl) rootEl.textContent = s.gameRoot || '未选择游戏目录';
  const el = $('#geStatus');
  const side = $('#geSideStatus');
  if (!el) return s;
  geRenderStatusCopy();
  if (side) { side.textContent = s.catalog ? '已连接' : (s.gameRoot ? '目录无效' : '未连接'); side.className = 'ge-side-status ' + (s.catalog ? 'ok' : 'warn'); }
  const t = s.patch && s.patch.timeout;
  if (t && $('#geTimeout')) {
    $('#geTimeout').value = t.saved;
    $('#geTimeoutBase').textContent = `原版 ${t.base} 秒 · 当前${t.isCustom ? '已自定义' : '与原版一致'}`;
  }
  geUpdateStat();
  return s;
}

let geFileInputHooked = false;
async function geChooseGameDir() {
  let dir = '';
  if (window.wfc && typeof window.wfc.pickDirectory === 'function') {
    dir = await window.wfc.pickDirectory(geState.status?.gameRoot || '');
  } else {
    const inp = $('#geDirPicker');
    if (inp) inp.click();
    return;
  }
  if (!dir) return;
  await geApplyGameDir(dir);
}
async function geApplyGameDir(dir) {
  try {
    await api('/api/game-editor/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ gameRoot: dir }) });
    geResetVideoState();
    await geLoadStatus();
    await geLoadNpcList(1);
  } catch (e) { const el = $('#geStatus'); if (el) el.textContent = '连接失败：' + String(e.message || e); }
}
async function geFileDirPicked(ev) {
  const f = ev.target.files && ev.target.files[0];
  if (!f) return;
  const p = f.path || '';
  if (p) return geApplyGameDir(p);
  const rel = (f.webkitRelativePath || '').split('/')[0] || '';
  const el = $('#geStatus'); if (el) el.textContent = '浏览器里拿不到文件夹位置，请在桌面窗口里使用「选择游戏目录…」' + (rel ? '（你选了：' + rel + '）' : '');
}

function geAvatarHtml(name, id, cls, has) {
  return `<div class="${cls}"><span>${esc(geInitial(name))}</span>${has ? `<img src="/api/game-editor/portrait/${id}" alt="" loading="lazy" onerror="this.remove()" />` : ''}</div>`;
}

function geCardHtml(it) {
  return `<div class="ge-npc-card${it.isCustom ? ' is-custom' : ''}" data-ge-npc="${it.id}">
    ${geAvatarHtml(it.name, it.id, 'ge-npc-cover', it.hasPortrait)}
    <div class="ge-npc-meta"><div class="ge-npc-name">${esc(it.name || '#' + it.id)}${it.isCustom ? geBadge('已自定义', 'custom') : ''}</div>
    <div class="ge-npc-sub">${esc(it.title || '—')} · ${it.id}</div><div class="ge-npc-sub">${it.hasPersona ? '人设与背景' : '仅背景'}</div></div></div>`;
}

async function geLoadNpcList(page = 1) {
  if ($('#geNpcSearch')) geState.q = $('#geNpcSearch').value.trim();
  if ($('#geOnlyChanged')) geState.only = $('#geOnlyChanged').checked;
  const qs = new URLSearchParams({ q: geState.q, page: String(page), pageSize: String(geState.pageSize), onlyChanged: geState.only ? '1' : '0' });
  const r = await api('/api/game-editor/npcs?' + qs.toString());
  geState.page = r.page;
  geState.total = r.total;
  geState.npcList = r.items;
  $('#geNpcCount').textContent = `共 ${r.total} 位 · 第 ${r.page} 页`;
  const pages = Math.max(1, Math.ceil(r.total / r.pageSize));
  $('#geNpcPage').textContent = `${r.page} / ${pages}`;
  if (r.total > 0 && r.page > pages) return geLoadNpcList(pages);
  $('#geNpcPrev').disabled = r.page <= 1;
  $('#geNpcNext').disabled = r.page >= pages;
  $('#geNpcList').innerHTML = r.items.length ? r.items.map(geCardHtml).join('') : '<p class="hint">没有匹配的人物。</p>';
  $$('#geNpcList [data-ge-npc]').forEach((el) => el.addEventListener('click', () => geOpenNpc(Number(el.dataset.geNpc))));
}

function geNpcEntries(n) {
  const rank = (k) => { const i = GE_FIELD_ORDER.indexOf(k); return i < 0 ? 99 : i; };
  const arr = [];
  for (const f of [...n.fields].sort((a, b) => rank(a.key) - rank(b.key))) {
    const lab = GE_FIELD_LABEL[f.key] || f.label || f.key;
    if (f.kind === 'tiers') {
      for (const t of f.tiers) arr.push({ value: `t:${f.key}:${t.tier}`, label: `${lab} · 阶段 ${t.tier}` });
    } else arr.push({ value: `f:${f.key}`, label: f.kind === 'bool' ? lab : lab });
  }
  return arr;
}
function geNpcEntryField(n, value) {
  if (!value) return null;
  const p = value.split(':');
  if (p[0] === 'f') return { kind: n.fields.find((x) => x.key === p[1])?.kind, field: n.fields.find((x) => x.key === p[1]) };
  if (p[0] === 't') { const f = n.fields.find((x) => x.key === p[1]); const t = f && f.tiers.find((x) => String(x.tier) === p[2]); return { kind: 'tiers', field: f, tier: t }; }
  return null;
}
function geNpcDraftKey(fieldKey, tier, lang) { return `${fieldKey}|${tier === undefined ? '' : tier}|${lang}`; }
function geInitNpcDraft(n) {
  const d = {};
  for (const f of n.fields) {
    if (f.kind === 'lang') for (const l of GE_LANGS) d[geNpcDraftKey(f.key, undefined, l)] = f.values[l].saved;
    else if (f.kind === 'bool') d[geNpcDraftKey(f.key, undefined, '')] = f.saved;
    else if (f.kind === 'tiers') for (const t of f.tiers) for (const l of GE_LANGS) d[geNpcDraftKey(f.key, t.tier, l)] = t.values[l].saved;
  }
  geState.npcDraft = d;
}
function geNpcDraftSaved(n, entry) {
  const inf = geNpcEntryField(n, entry);
  if (!inf) return '';
  if (inf.kind === 'bool') return !!inf.field.saved;
  if (inf.kind === 'tiers') return inf.tier ? inf.tier.values[geState.npcLang].saved : '';
  return inf.field.values[geState.npcLang].saved;
}
function geNpcDraftBase(n, entry) {
  const inf = geNpcEntryField(n, entry);
  if (!inf) return '';
  if (inf.kind === 'bool') return !!inf.field.base;
  if (inf.kind === 'tiers') return inf.tier ? inf.tier.values[geState.npcLang].base : '';
  return inf.field.values[geState.npcLang].base;
}
function geSetNpcDraft(entry, val) {
  const inf = geNpcEntryField(geState.npc, entry);
  if (!inf) return;
  if (inf.kind === 'bool') geState.npcDraft[geNpcDraftKey(inf.field.key, undefined, '')] = !!val;
  else if (inf.kind === 'tiers') geState.npcDraft[geNpcDraftKey(inf.field.key, inf.tier.tier, geState.npcLang)] = val;
  else geState.npcDraft[geNpcDraftKey(inf.field.key, undefined, geState.npcLang)] = val;
}
function geGetNpcDraft(entry) {
  const inf = geNpcEntryField(geState.npc, entry);
  if (!inf) return '';
  if (inf.kind === 'bool') return geState.npcDraft[geNpcDraftKey(inf.field.key, undefined, '')];
  if (inf.kind === 'tiers') return geState.npcDraft[geNpcDraftKey(inf.field.key, inf.tier.tier, geState.npcLang)];
  return geState.npcDraft[geNpcDraftKey(inf.field.key, undefined, geState.npcLang)];
}
function geNpcIsDirty(n) {
  for (const f of n.fields) {
    if (f.kind === 'lang') { for (const l of GE_LANGS) if (geNormEol(geState.npcDraft[geNpcDraftKey(f.key, undefined, l)]) !== geNormEol(f.values[l].saved)) return true; }
    else if (f.kind === 'bool') { if (geState.npcDraft[geNpcDraftKey(f.key, undefined, '')] !== f.saved) return true; }
    else if (f.kind === 'tiers') for (const t of f.tiers) for (const l of GE_LANGS) if (geNormEol(geState.npcDraft[geNpcDraftKey(f.key, t.tier, l)]) !== geNormEol(t.values[l].saved)) return true;
  }
  return false;
}
function geNpcDirtyCount(n) {
  let c = 0;
  for (const f of n.fields) {
    if (f.kind === 'lang') { for (const l of GE_LANGS) if (geNormEol(geState.npcDraft[geNpcDraftKey(f.key, undefined, l)]) !== geNormEol(f.values[l].saved)) c++; }
    else if (f.kind === 'bool') { if (geState.npcDraft[geNpcDraftKey(f.key, undefined, '')] !== f.saved) c++; }
    else if (f.kind === 'tiers') for (const t of f.tiers) for (const l of GE_LANGS) if (geNormEol(geState.npcDraft[geNpcDraftKey(f.key, t.tier, l)]) !== geNormEol(t.values[l].saved)) c++;
  }
  return c;
}

function geRenderNpcEditArea() {
  const n = geState.npc;
  const area = $('#geNpcEditArea');
  if (!n || !area) return;
  const inf = geNpcEntryField(n, geState.npcEntry);
  const hint = $('#geNpcFieldHint');
  if (!inf) { area.innerHTML = ''; return; }
  if (hint) hint.textContent = inf.field.kind === 'bool' ? '勾选后启用。' : '';
  if (inf.field.kind === 'bool') {
    area.innerHTML = `<label class="check ge-bool-edit"><input type="checkbox" id="geNpcEditBool"${geGetNpcDraft(geState.npcEntry) ? ' checked' : ''} /> ${esc(GE_FIELD_LABEL[inf.field.key] || inf.field.key)}</label>`;
    const cb = $('#geNpcEditBool');
    if (cb) cb.addEventListener('change', () => { geSetNpcDraft(geState.npcEntry, cb.checked); geRenderNpcEditMeta(); });
    return;
  }
  const val = geGetNpcDraft(geState.npcEntry);
  const base = geNpcDraftBase(n, geState.npcEntry);
  const saved = geNpcDraftSaved(n, geState.npcEntry);
  const max = inf.field.key === 'speakStyle' ? 8000 : 24000;
  area.innerHTML = `<textarea id="geNpcEditText" class="ge-textarea" data-ge-max="${max}" data-ge-fkey="${esc(inf.field.key)}">${esc(val)}</textarea>
    <div class="ge-edit-meta"><span id="geNpcCharCount">${val.length} / ${max}</span><span class="ge-edit-saved">${geNormEol(val) === geNormEol(saved) ? '与上次保存一致' : '有未保存修改'}</span></div>
    <div class="ge-edit-links"><button class="ge-linkbtn" id="geNpcUndo">撤销此项修改</button><button class="ge-linkbtn" id="geNpcResetField">恢复此项原版</button><label class="check ge-orig-toggle"><input type="checkbox" id="geNpcOrigToggle" /> 原版对照</label></div>
    <pre id="geNpcOrigBox" class="ge-orig-box" hidden>${esc(base)}</pre>`;
  const ta = $('#geNpcEditText');
  if (ta) ta.addEventListener('input', () => {
    geSetNpcDraft(geState.npcEntry, ta.value);
    geRenderNpcEditMeta();
  });
  const undo = $('#geNpcUndo'); if (undo) undo.addEventListener('click', () => { geSetNpcDraft(geState.npcEntry, saved); geRenderNpcEditor(); });
  const rst = $('#geNpcResetField'); if (rst) rst.addEventListener('click', () => geResetNpcField(inf.field.key));
  const ot = $('#geNpcOrigToggle'); if (ot) ot.addEventListener('change', () => { const b = $('#geNpcOrigBox'); if (b) b.hidden = !ot.checked; });
}

function geRenderNpcEditMeta() {
  const n = geState.npc; if (!n) return;
  const saved = geNpcDraftSaved(n, geState.npcEntry);
  const cur = geGetNpcDraft(geState.npcEntry);
  const sm = document.querySelector('.ge-edit-saved');
  if (sm) sm.textContent = geNormEol(cur) === geNormEol(saved) ? '与上次保存一致' : '有未保存修改';
  const ta = $('#geNpcEditText');
  if (ta) {
    const max = Number(ta.dataset.geMax) || 24000;
    const cc = $('#geNpcCharCount');
    if (cc) { cc.textContent = `${ta.value.length} / ${max}`; cc.className = ta.value.length > max ? 'ge-over' : ''; }
  }
  const dirty = $('#geNpcDirty'); if (dirty) dirty.textContent = geNpcDirtyCount(n) ? `草稿：${geNpcDirtyCount(n)} 项更改` : '没有未保存修改';
}

function geResetNpcField(fieldKey) {
  const n = geState.npc;
  const f = n.fields.find((x) => x.key === fieldKey);
  if (!f) return;
  if (f.kind === 'lang') for (const l of GE_LANGS) geState.npcDraft[geNpcDraftKey(f.key, undefined, l)] = f.values[l].base;
  else if (f.kind === 'bool') geState.npcDraft[geNpcDraftKey(f.key, undefined, '')] = f.base;
  else if (f.kind === 'tiers') for (const t of f.tiers) for (const l of GE_LANGS) geState.npcDraft[geNpcDraftKey(f.key, t.tier, l)] = t.values[l].base;
  geRenderNpcEditor();
}
function geResetNpcAll() {
  const n = geState.npc; if (!n) return;
  for (const f of n.fields) geResetNpcFieldQuiet(f);
  geRenderNpcEditor();
}
function geResetNpcFieldQuiet(f) {
  if (f.kind === 'lang') for (const l of GE_LANGS) geState.npcDraft[geNpcDraftKey(f.key, undefined, l)] = f.values[l].base;
  else if (f.kind === 'bool') geState.npcDraft[geNpcDraftKey(f.key, undefined, '')] = f.base;
  else if (f.kind === 'tiers') for (const t of f.tiers) for (const l of GE_LANGS) geState.npcDraft[geNpcDraftKey(f.key, t.tier, l)] = t.values[l].base;
}

function geNpcMiniList() {
  const n = geState.npc;
  return `<div class="ge-detail-side"><div class="ge-detail-side-title">人物</div>${geState.npcList.map((it) => `<div class="ge-mini${it.id === n.id ? ' active' : ''}" data-ge-mini="${it.id}"><span class="ge-mini-ava">${esc(geInitial(it.name))}</span><span class="ge-mini-name">${esc(it.name || '#' + it.id)}</span>${it.isCustom ? geBadge('已自定义') : ''}</div>`).join('')}<div class="ge-detail-side-foot">${geState.npcList.length} 位 · 第 ${geState.page} / ${Math.max(1, Math.ceil(geState.total / geState.pageSize))} 页</div></div>`;
}

function geRenderNpcEditor() {
  const n = geState.npc;
  const host = $('#geNpcEditor');
  if (!n) return;
  if (!geState.npcDraft) geInitNpcDraft(n);
  const entries = geNpcEntries(n);
  if (!geState.npcEntry || !entries.some((e) => e.value === geState.npcEntry)) {
    geState.npcEntry = entries.find((e) => e.value === 'f:speakStyle')?.value || entries[0]?.value || '';
  }
  host.hidden = false;
  host.innerHTML = `<div class="ge-detail-wrap">${geNpcMiniList()}<div class="ge-detail-body">
    <button class="ge-linkbtn ge-back" id="geNpcBack">‹ 返回人物库</button>
    <div class="ge-detail-head">${geAvatarHtml(n.name, n.id, 'ge-detail-ava', !!n.portrait)}<div><div class="ge-detail-name">${esc(n.name || '#' + n.id)}</div><div class="ge-detail-sub">${esc(n.title || '—')} · 编号 ${n.id}</div></div><div class="ge-detail-tags">${geBadge(n.hasPersona ? '人设与背景' : '仅背景')}${n.isCustom ? geBadge('已自定义', 'custom') : ''}</div></div>
    <p class="ge-detail-note">这里列出的都是游戏里这个人物的设定。编号相同的人物共用同一份设定。修改保存后，重新启动游戏生效。</p>
    <div class="ge-selectrow"><select id="geNpcFieldSel" class="ge-select">${entries.map((e) => `<option value="${esc(e.value)}"${e.value === geState.npcEntry ? ' selected' : ''}>${esc(e.label)}</option>`).join('')}</select><select id="geNpcLangSel" class="ge-select ge-lang-select">${GE_LANGS.map((l) => `<option value="${l}"${l === geState.npcLang ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    <p class="ge-field-hint" id="geNpcFieldHint"></p>
    <div id="geNpcEditArea"></div>
    <div class="ge-footer-actions"><button class="btn" id="geNpcResetAll">恢复此人物原版</button><button class="btn primary" id="geNpcSaveBtn">保存此人物</button><span class="saved-hint" id="geNpcDirty">没有未保存修改</span><span class="saved-hint" id="geNpcHint"></span></div>
  </div></div>`;
  host.querySelector('#geNpcBack').addEventListener('click', geBackToNpcList);
  host.querySelector('#geNpcFieldSel').addEventListener('change', (e) => { geState.npcEntry = e.target.value; geRenderNpcEditor(); });
  host.querySelector('#geNpcLangSel').addEventListener('change', (e) => { geState.npcLang = e.target.value; geRenderNpcEditor(); });
  host.querySelector('#geNpcResetAll').addEventListener('click', geResetNpcAll);
  host.querySelector('#geNpcSaveBtn').addEventListener('click', geSaveNpc);
  host.querySelectorAll('[data-ge-mini]').forEach((el) => el.addEventListener('click', () => geOpenNpc(Number(el.dataset.geMini))));
  geRenderNpcEditArea();
  const dirty = $('#geNpcDirty'); if (dirty) dirty.textContent = geNpcDirtyCount(n) ? `草稿：${geNpcDirtyCount(n)} 项更改` : '没有未保存修改';
}

async function geOpenNpc(id) {
  const r = await api('/api/game-editor/npcs/' + encodeURIComponent(id));
  geState.npc = r.npc;
  geState.npcDraft = null;
  geState.npcEntry = ''; geState.npcLang = 'zh-Hans';
  $('#geNpcListView').hidden = true;
  $('#geNpcEditor').hidden = false;
  geRenderNpcEditor();
  const main = $('.ge-main'); if (main) main.scrollTop = 0;
}
function geBackToNpcList() {
  geState.npc = null; geState.npcDraft = null;
  $('#geNpcEditor').hidden = true; $('#geNpcEditor').innerHTML = '';
  $('#geNpcListView').hidden = false;
}

function geCollectNpcChanges() {
  const n = geState.npc; const out = [];
  for (const f of n.fields) {
    if (f.kind === 'lang') {
      for (const l of GE_LANGS) {
        const val = geState.npcDraft[geNpcDraftKey(f.key, undefined, l)];
        if (geNormEol(val) !== geNormEol(f.values[l].saved)) out.push({ table: f.key === 'propPlot' ? 'tbnpcbasecfg' : 'tbnpcaipersona', key: n.id, field: f.key, lang: l, value: geEolFor(val, f.values[l].saved) });
      }
    } else if (f.kind === 'bool') {
      const val = geState.npcDraft[geNpcDraftKey(f.key, undefined, '')];
      if (val !== f.saved) out.push({ table: 'tbnpcaipersona', key: n.id, field: f.key, value: !!val });
    } else if (f.kind === 'tiers') {
      for (const t of f.tiers) for (const l of GE_LANGS) {
        const val = geState.npcDraft[geNpcDraftKey(f.key, t.tier, l)];
        if (geNormEol(val) !== geNormEol(t.values[l].saved)) out.push({ table: 'tbnpcaipersona', key: n.id, field: f.key, tier: t.tier, lang: l, value: geEolFor(val, t.values[l].saved) });
      }
    }
  }
  return out;
}

async function geSaveNpc() {
  const hint = $('#geNpcHint'); const changes = geCollectNpcChanges();
  if (!changes.length) { hint.textContent = '没有改动。'; return; }
  hint.textContent = '保存中…';
  try {
    const r = await api('/api/game-editor/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ changes, expectedSignature: geState.status?.patch?.signature }) });
    const msg = `已保存（备份 ${r.backup}）。重启游戏后生效。`;
    await geLoadStatus(); await geOpenNpc(geState.npc.id); await geLoadNpcList(geState.page);
    $('#geNpcHint').textContent = msg;
  } catch (e) { hint.textContent = '保存失败：' + String(e.message || e); }
}

// —— 世界设定 ——
async function geLoadWorldList() {
  const q = $('#geWorldSearch') ? $('#geWorldSearch').value.trim() : '';
  const r = await api('/api/game-editor/world?q=' + encodeURIComponent(q));
  geState.worldList = r.items;
  $('#geWorldList').innerHTML = r.items.length ? r.items.map((it) => `<div class="ge-world-item${it.isCustom ? ' is-custom' : ''}" data-ge-world="${esc(it.key)}"><div class="ge-world-main"><div class="ge-world-name">${esc(it.label || it.key)}</div></div>${it.isCustom ? geBadge('已自定义', 'custom') : ''}</div>`).join('') : '<p class="hint">没有匹配的模板。</p>';
  $$('#geWorldList [data-ge-world]').forEach((el) => el.addEventListener('click', () => geOpenWorld(el.dataset.geWorld)));
}
async function geOpenWorld(key) {
  const r = await api('/api/game-editor/world/' + encodeURIComponent(key));
  geState.world = r.world;
  geState.worldDraft = {};
  for (const l of GE_LANGS) geState.worldDraft[l] = r.world.values[l].saved;
  geState.worldLang = 'zh-Hans';
  geRenderWorldEditor();
}
function geRenderWorldEditor() {
  const w = geState.world; if (!w) return;
  const host = $('#geWorldEditor'); host.hidden = false;
  const val = geState.worldDraft[geState.worldLang];
  const v = w.values[geState.worldLang];
  host.innerHTML = `<div class="ge-detail-body"><div class="ge-detail-head"><div><div class="ge-detail-name">${esc(w.label || w.key)}</div><div class="ge-detail-sub">世界设定 · 修改会影响所有使用这个模板的人物</div></div><div class="ge-detail-tags">${geBadge('世界设定')}${w.isCustom ? geBadge('已自定义', 'custom') : ''}</div></div>
    <div class="ge-selectrow"><span class="ge-select ge-select-static">${esc(w.label || w.key)}</span><select id="geWorldLangSel" class="ge-select ge-lang-select">${GE_LANGS.map((l) => `<option value="${l}"${l === geState.worldLang ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    <p class="ge-field-hint">原版里带花括号的词会被自动替换：${esc((v.vars || []).join(' ')) || '（无）'}。保存后重新启动游戏才会生效；旧对话可能还在用旧内容。</p>
    <textarea id="geWorldEditText" class="ge-textarea">${esc(val)}</textarea>
    <div class="ge-edit-meta"><span id="geWorldCharCount">${val.length} / 24000</span><span class="ge-edit-saved">${geNormEol(val) === geNormEol(v.saved) ? '与上次保存一致' : '有未保存修改'}</span></div>
    <div class="ge-edit-links"><button class="ge-linkbtn" id="geWorldReset">恢复此模板原版</button><label class="check ge-orig-toggle"><input type="checkbox" id="geWorldOrigToggle" /> 原版对照</label></div>
    <pre id="geWorldOrigBox" class="ge-orig-box" hidden>${esc(v.base)}</pre>
    <div class="ge-footer-actions"><button class="btn primary" id="geWorldSaveBtn">保存此模板</button><span class="saved-hint" id="geWorldHint"></span></div></div>`;
  const ta = $('#geWorldEditText');
  if (ta) ta.addEventListener('input', () => { geState.worldDraft[geState.worldLang] = ta.value; const cc = $('#geWorldCharCount'); if (cc) cc.textContent = `${ta.value.length} / 24000`; });
  const ls = $('#geWorldLangSel'); if (ls) ls.addEventListener('change', (e) => { geState.worldLang = e.target.value; geRenderWorldEditor(); });
  const rs = $('#geWorldReset'); if (rs) rs.addEventListener('click', () => { geState.worldDraft[geState.worldLang] = v.base; geRenderWorldEditor(); });
  const ot = $('#geWorldOrigToggle'); if (ot) ot.addEventListener('change', () => { const b = $('#geWorldOrigBox'); if (b) b.hidden = !ot.checked; });
  const sb = $('#geWorldSaveBtn'); if (sb) sb.addEventListener('click', geSaveWorld);
}
async function geSaveWorld() {
  if (!geState.world) return;
  const w = geState.world; const changes = [];
  for (const l of GE_LANGS) {
    const val = geState.worldDraft[l]; const saved = w.values[l].saved;
    if (geNormEol(val) !== geNormEol(saved)) changes.push({ table: 'tbaiprompttemplate', key: w.key, field: 'templateText', lang: l, value: geEolFor(val, saved) });
  }
  if (!changes.length) { $('#geWorldHint').textContent = '没有改动。'; return; }
  $('#geWorldHint').textContent = '保存中…';
  try {
    const r = await api('/api/game-editor/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ changes, expectedSignature: geState.status?.patch?.signature }) });
    const msg = `已保存（备份 ${r.backup}）。重启游戏后生效。`;
    await geLoadStatus(); await geOpenWorld(w.key); await geLoadWorldList();
    $('#geWorldHint').textContent = msg;
  } catch (e) { $('#geWorldHint').textContent = '保存失败：' + String(e.message || e); }
}

async function geSaveTimeout() {
  const v = Number($('#geTimeout').value);
  if (!Number.isInteger(v) || v < 30 || v > 1800) { $('#geTimeoutHint').textContent = '须为 30–1800 的整数'; return; }
  try {
    await api('/api/game-editor/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ changes: [{ table: 'tbconstants', key: 100, field: 'CHAT_API_TIMEOUT_SECONDS', value: v }], expectedSignature: geState.status?.patch?.signature }) });
    $('#geTimeoutHint').textContent = '已保存。重启游戏后生效。'; await geLoadStatus();
  } catch (e) { $('#geTimeoutHint').textContent = '保存失败：' + String(e.message || e); }
}

// —— 视频管理（子 tab，只读）——
function geVideoDur(s) {
  const x = Number(s) || 0;
  const m = Math.floor(x / 60);
  const sec = Math.round(x % 60);
  return m ? `${m}:${String(sec).padStart(2, '0')}` : `${x.toFixed(1)} 秒`;
}
function geVideoSize(b) {
  const n = Number(b) || 0;
  if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
  if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
  return Math.round(n / 1024) + ' KB';
}

function geResetVideoState() {
  geState.videoLoaded = false;
  geState.videoList = [];
  geState.videoSummary = null;
  geState.videoNpc = null;
  geState.videoMissing = [];
  geState.videoPage = 1;
  geState.videoScrollTop = 0;
  geVideoPosterCache.clear();
  geVideoPosterJobs.clear();
  const lv = $('#geVideoListView');
  const nv = $('#geVideoNpcView');
  if (lv) lv.hidden = false;
  if (nv) { nv.hidden = true; nv.innerHTML = ''; }
  const list = $('#geVideoList'); if (list) list.innerHTML = '';
  const c = $('#geVideoCount'); if (c) c.textContent = '';
  const pg = $('#geVideoPage'); if (pg) pg.textContent = '';
  const prev = $('#geVideoPrev'); if (prev) prev.disabled = true;
  const next = $('#geVideoNext'); if (next) next.disabled = true;
}

async function geLoadVideoList() {
  if (geVideoLoading) return;
  if (geState.videoLoaded) { geRenderVideoList(); return; }
  geVideoLoading = true;
  try {
    const r = await api('/api/game-editor/videos');
    geState.videoList = r.npcs || [];
    geState.videoSummary = { total: r.total || 0, videoCount: r.videoCount || 0, groupCounts: r.groupCounts || {} };
    geState.videoMissing = r.missing || [];
    geState.videoLoaded = true;
    geRenderVideoList();
    geUpdateStat();
    geRenderStatusCopy();
  } catch (e) {
    const el = $('#geVideoCount'); if (el) el.textContent = '视频索引读取失败：' + String(e.message || e);
  } finally {
    geVideoLoading = false;
  }
}

function geVideoCardHtml(v) {
  const thumb = v.hasThumb ? `<img src="/api/game-editor/video-thumb/${encodeURIComponent(v.id)}" data-ge-video-poster="${esc(v.id)}" loading="lazy" alt="" />` : `<img data-ge-video-poster="${esc(v.id)}" loading="lazy" alt="" />`;
  return `<div class="ge-video-card" data-ge-video-id="${esc(v.id)}">
    <div class="ge-video-thumb">${thumb}<span class="ge-video-play">▶</span></div>
    <div class="ge-video-meta"><div class="ge-video-title">${esc(v.title || v.id)}</div>
    <div class="ge-video-sub">${esc(geVideoDur(v.durationSec))} · ${esc(geVideoSize(v.size))}</div></div></div>`;
}

// 视频库每页 3 整行：列数随 .ge-card-grid 的 auto-fill 宽度自适应（minmax(168px,1fr) + gap 12）。
const GE_VIDEO_GRID_MIN = 168;
const GE_VIDEO_GRID_GAP = 12;
const GE_VIDEO_PAGE_ROWS = 3;
function geVideoAutoPageSize() {
  const list = $('#geVideoList');
  const w = list ? list.clientWidth : 0;
  if (!w) return geState.videoPageSize || 24;
  const cols = Math.max(1, Math.floor((w + GE_VIDEO_GRID_GAP) / (GE_VIDEO_GRID_MIN + GE_VIDEO_GRID_GAP)));
  return cols * GE_VIDEO_PAGE_ROWS;
}

function geRenderVideoList() {
  const q = String(geState.videoQ || '').trim().toLowerCase();
  let arr = geState.videoList || [];
  if (q) arr = arr.filter((n) => `${n.id} ${n.name} ${n.title || ''}`.toLowerCase().includes(q));
  const totalVideos = arr.reduce((s, n) => s + (n.videoCount || 0), 0);
  const autoSize = geVideoAutoPageSize();
  if (autoSize !== geState.videoPageSize) {
    const firstIndex = Math.max(0, (geState.videoPage - 1) * (geState.videoPageSize || 24));
    geState.videoPageSize = autoSize;
    geState.videoPage = Math.floor(firstIndex / autoSize) + 1;
  }
  const size = geState.videoPageSize || 24;
  const pages = Math.max(1, Math.ceil(arr.length / size));
  const page = Math.min(Math.max(1, geState.videoPage || 1), pages);
  geState.videoPage = page;
  const pageArr = arr.slice((page - 1) * size, page * size);
  const count = $('#geVideoCount');
  if (count) count.textContent = `共 ${arr.length} 位 · ${totalVideos} 个视频`;
  const pg = $('#geVideoPage'); if (pg) pg.textContent = `${page} / ${pages}`;
  const prev = $('#geVideoPrev'); if (prev) prev.disabled = page <= 1;
  const next = $('#geVideoNext'); if (next) next.disabled = page >= pages;
  const list = $('#geVideoList');
  if (!list) return;
  list.innerHTML = pageArr.length ? pageArr.map((n) => {
    const c = n.counts || {};
    const bits = [];
    if (c.liuying) bits.push(`留影石 ${c.liuying}`);
    if (c.jieyuan) bits.push(`结缘 ${c.jieyuan}`);
    if (c.scene) bits.push(`场景 ${c.scene}`);
    return `<div class="ge-npc-card" data-ge-video-npc="${n.id}">${geAvatarHtml(n.name, n.id, 'ge-npc-cover', n.hasPortrait)}
      <div class="ge-npc-meta"><div class="ge-npc-name">${esc(n.name || 'NPC ' + n.id)}</div>
      <div class="ge-npc-sub">${esc(n.title || '—')} · ${n.id}</div><div class="ge-npc-sub">${esc(bits.join(' · '))}</div></div></div>`;
  }).join('') : '<p class="hint">没有匹配的人物。</p>';
  $$('#geVideoList [data-ge-video-npc]').forEach((el) => el.addEventListener('click', () => geOpenVideoNpc(Number(el.dataset.geVideoNpc))));
}

function geVideoGoPage(page) {
  geState.videoPage = page;
  geRenderVideoList();
  const main = $('.ge-main'); if (main) main.scrollTop = 0;
}

function geOpenVideoNpc(id) {
  const n = (geState.videoList || []).find((x) => x.id === id);
  if (!n) return;
  const main = $('.ge-main'); if (main) geState.videoScrollTop = main.scrollTop;
  geState.videoNpc = n;
  $('#geVideoListView').hidden = true;
  const host = $('#geVideoNpcView'); host.hidden = false;
  const missing = (geState.videoMissing || []).filter((x) => x.npcId === n.id);
  const missingNote = missing.length ? `<p class="hint">留影石有 ${missing.length} 条条目在游戏数据里暂无视频目录（${missing.map((x) => x.entryId).join('、')}）。</p>` : '';
  host.innerHTML = `<div class="ge-detail-body"><button class="ge-linkbtn ge-back" id="geVideoBack">‹ 返回视频库</button>
    <div class="ge-detail-head">${geAvatarHtml(n.name, n.id, 'ge-detail-ava', n.hasPortrait)}<div><div class="ge-detail-name">${esc(n.name || 'NPC ' + n.id)}</div><div class="ge-detail-sub">${esc(n.title || '—')} · 编号 ${n.id}</div></div><div class="ge-detail-tags">${geBadge(n.videoCount + ' 个视频')}</div></div>
    <p class="ge-detail-note">只读预览：视频直接从游戏目录读取，不复制文件。点击卡片播放。</p>${missingNote}
    ${n.groups.map((g) => `<section class="ge-video-group"><div class="ge-video-group-title">${esc(g.label)} <span class="muted">${g.videos.length} 个</span></div><div class="ge-video-grid">${g.videos.map(geVideoCardHtml).join('')}</div></section>`).join('')}</div>`;
  host.querySelector('#geVideoBack').addEventListener('click', geBackToVideoList);
  host.querySelectorAll('[data-ge-video-id]').forEach((el) => el.addEventListener('click', () => geOpenVideoModal(el.dataset.geVideoId)));
  geHydrateVideoPosters(host);
  if (main) main.scrollTop = 0;
}

function geBackToVideoList() {
  geState.videoNpc = null;
  const host = $('#geVideoNpcView'); if (host) { host.hidden = true; host.innerHTML = ''; }
  const lv = $('#geVideoListView'); if (lv) lv.hidden = false;
  geRenderVideoList();
  const main = $('.ge-main');
  if (main) {
    const top = geState.videoScrollTop || 0;
    main.scrollTop = top;
    requestAnimationFrame(() => { if (!geState.videoNpc) main.scrollTop = top; });
  }
}

// 官方截图没有/加载失败时：用浏览器 <video> 自带解码能力在本地 canvas 截首帧（不新增后端子进程）。
function geHydrateVideoPosters(host) {
  host.querySelectorAll('img[data-ge-video-poster]').forEach((img) => {
    const id = img.dataset.geVideoPoster;
    if (!id) return;
    if (geVideoPosterCache.has(id)) { img.src = geVideoPosterCache.get(id); return; }
    if (img.getAttribute('src')) {
      img.addEventListener('error', () => { img.removeAttribute('src'); geCaptureVideoPoster(id); }, { once: true });
    } else geCaptureVideoPoster(id);
  });
}

function geCaptureVideoPoster(id) {
  if (!id || geVideoPosterCache.has(id) || geVideoPosterJobs.has(id)) return;
  geVideoPosterJobs.add(id);
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'metadata';
  v.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:2px;height:2px;opacity:0';
  document.body.appendChild(v);
  let done = false;
  const cleanup = () => { try { v.remove(); } catch {} geVideoPosterJobs.delete(id); };
  const finish = (ok) => {
    if (done) return; done = true;
    try {
      if (ok && v.videoWidth) {
        const cw = 320; const ch = Math.max(1, Math.round((v.videoHeight * cw) / v.videoWidth));
        const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
        cv.getContext('2d').drawImage(v, 0, 0, cw, ch);
        const url = cv.toDataURL('image/jpeg', 0.72);
        geVideoPosterCache.set(id, url);
        document.querySelectorAll('img[data-ge-video-poster]').forEach((im) => { if (im.dataset.geVideoPoster === id) im.src = url; });
      }
    } catch {}
    cleanup();
  };
  v.addEventListener('loadeddata', () => { try { v.currentTime = (v.duration || 0) > 0.2 ? Math.min(1, v.duration * 0.1) : 0; } catch {} });
  v.addEventListener('seeked', () => finish(true), { once: true });
  v.addEventListener('loadeddata', () => { if ((v.duration || 0) <= 0.2) finish(true); });
  v.addEventListener('error', () => finish(false), { once: true });
  setTimeout(() => finish(false), 8000);
  v.src = '/api/game-editor/video/' + encodeURIComponent(id);
}

function geFindVideoMeta(id) {
  const n = geState.videoNpc;
  if (!n) return null;
  for (const g of n.groups || []) for (const v of g.videos || []) if (v.id === id) return { v, g };
  return null;
}
// —— 视频声音：mp4 无音轨 → 按 segments.json 的时间点配 Wwise .wem 转出的 Ogg 音轨（<audio> 同步） ——
function geVideoAudioClear() {
  if (geVideoAudioTimer) { clearInterval(geVideoAudioTimer); geVideoAudioTimer = null; }
  for (const it of geVideoAudioNodes) { try { it.a.pause(); it.a.removeAttribute('src'); it.a.load(); } catch {} }
  geVideoAudioNodes = [];
}
function geVideoAudioSync() {
  const v = $('#geVideoPlayer'); if (!v) return;
  const t = Number(v.currentTime) || 0;
  for (const it of geVideoAudioNodes) {
    const active = !v.paused && !v.ended && t >= it.startSec - 0.05 && t < it.endSec + 0.05;
    if (!active) { if (!it.a.paused) it.a.pause(); continue; }
    const want = Math.max(0, t - it.startSec);
    try { if (Math.abs((it.a.currentTime || 0) - want) > 0.25) it.a.currentTime = want; } catch {}
    it.a.volume = v.volume; it.a.muted = v.muted; it.a.playbackRate = v.playbackRate;
    if (it.a.paused) { const r = it.a.play(); if (r && r.catch) r.catch(() => {}); }
  }
}
function geVideoAudioPlay() {
  if (!geVideoAudioNodes.length) return;
  geVideoAudioSync();
  if (!geVideoAudioTimer) geVideoAudioTimer = setInterval(geVideoAudioSync, 60);
}
function geVideoAudioPause() {
  if (geVideoAudioTimer) { clearInterval(geVideoAudioTimer); geVideoAudioTimer = null; }
  for (const it of geVideoAudioNodes) { try { it.a.pause(); } catch {} }
}
function geVideoAudioSeek() { geVideoAudioSync(); }
function geVideoAudioVolume() {
  const v = $('#geVideoPlayer'); if (!v) return;
  for (const it of geVideoAudioNodes) { it.a.volume = v.volume; it.a.muted = v.muted; }
}
function geVideoAudioRate() {
  const v = $('#geVideoPlayer'); if (!v) return;
  for (const it of geVideoAudioNodes) it.a.playbackRate = v.playbackRate;
}
// —— 统一自绘的播放控件条（不用原生 controls：mp4 无音轨会让原生音量控件置灰、风格割裂） ——
let geVideoUiSeeking = false;
let geVideoFsIdleTimer = null;
const GE_VIDEO_FS_IDLE_MS = 2200;
function geVideoClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function geVideoUpdateUI() {
  const v = $('#geVideoPlayer'); if (!v) return;
  const d = Number.isFinite(v.duration) ? v.duration : 0;
  const time = $('#geVideoTime'); if (time) time.textContent = `${geVideoClock(v.currentTime)} / ${geVideoClock(d)}`;
  const prog = $('#geVideoProgress');
  if (prog) {
    if (!geVideoUiSeeking) { prog.max = String(d || 1); prog.value = String(Math.min(v.currentTime, d || 0)); }
    const pct = d ? Math.min(100, (v.currentTime / d) * 100) : 0;
    let buf = 0;
    try { if (v.buffered.length) buf = v.buffered.end(v.buffered.length - 1); } catch {}
    const bpct = d ? Math.min(100, (buf / d) * 100) : 0;
    prog.style.background = `linear-gradient(to right, var(--accent) 0%, var(--accent) ${pct}%, #6b7785 ${pct}%, #6b7785 ${bpct}%, #39414a ${bpct}%, #39414a 100%)`;
  }
  const play = $('#geVideoPlay'); if (play) { play.textContent = v.paused ? '▶' : '⏸'; play.setAttribute('aria-label', v.paused ? '播放' : '暂停'); }
  const rate = $('#geVideoRate'); if (rate && String(rate.value) !== String(v.playbackRate)) rate.value = String(v.playbackRate);
  const fs = $('#geVideoFullscreen'); if (fs) fs.textContent = document.fullscreenElement ? '退出全屏' : '全屏';
}
function geVideoPlayClick() {
  const v = $('#geVideoPlayer'); if (!v) return;
  const box = document.querySelector('.ge-video-modal-box');
  if (box && box.classList.contains('ge-video-fs-idle')) { geVideoFsWake(); return; }
  if (v.paused || v.ended) { const r = v.play(); if (r && r.catch) r.catch(() => {}); } else v.pause();
}
function geVideoProgressInput(e) {
  const v = $('#geVideoPlayer'); if (!v) return;
  v.currentTime = Math.max(0, Number(e.target.value) || 0);
  geVideoUpdateUI();
}
function geVideoRateChange(e) {
  const v = $('#geVideoPlayer'); if (!v) return;
  v.playbackRate = Number(e.target.value) || 1;
  geVideoUpdateUI();
}
function geVideoFullscreenClick() {
  const box = document.querySelector('.ge-video-modal-box');
  if (!box) return;
  if (document.fullscreenElement) { try { document.exitFullscreen(); } catch {} }
  else if (box.requestFullscreen) { try { box.requestFullscreen().catch(() => {}); } catch {} }
}
function geVideoFsWake() {
  const box = document.querySelector('.ge-video-modal-box');
  if (!box) return;
  box.classList.remove('ge-video-fs-idle');
  if (geVideoFsIdleTimer) { clearTimeout(geVideoFsIdleTimer); geVideoFsIdleTimer = null; }
  if (!document.fullscreenElement) return;
  const v = $('#geVideoPlayer');
  if (v && !v.paused && !v.ended) {
    geVideoFsIdleTimer = setTimeout(() => {
      geVideoFsIdleTimer = null;
      if (document.fullscreenElement) box.classList.add('ge-video-fs-idle');
    }, GE_VIDEO_FS_IDLE_MS);
  }
}
function geVideoFsStop() {
  if (geVideoFsIdleTimer) { clearTimeout(geVideoFsIdleTimer); geVideoFsIdleTimer = null; }
  const box = document.querySelector('.ge-video-modal-box');
  if (box) box.classList.remove('ge-video-fs-idle');
}
// 原生的 video 音量控件因 mp4 无音轨被 Chromium 置灰 → 弹层底部自带可用的音量滑杆 + 静音/解除静音。
function geVideoVolumeUpdate() {
  const v = $('#geVideoPlayer'); if (!v) return;
  const sl = $('#geVideoVolume'); const btn = $('#geVideoMute'); const val = $('#geVideoVolumeValue');
  const eff = v.muted ? 0 : v.volume;
  if (sl) sl.value = String(eff);
  if (val) val.textContent = Math.round(eff * 100) + '%';
  if (btn) {
    btn.textContent = eff <= 0 ? '🔇' : (eff < 0.5 ? '🔉' : '🔊');
    const unl = v.muted || v.volume === 0;
    btn.setAttribute('aria-label', unl ? '取消静音' : '静音');
    btn.title = unl ? '取消静音' : '静音';
  }
}
function geVideoVolumeInput(e) {
  const v = $('#geVideoPlayer'); if (!v) return;
  const n = Math.max(0, Math.min(1, Number(e.target.value) || 0));
  v.muted = false; v.volume = n;
  if (n > 0) geVideoLastVolume = n;
  geVideoVolumeUpdate();
}
function geVideoMuteClick() {
  const v = $('#geVideoPlayer'); if (!v) return;
  if (v.muted || v.volume === 0) {
    if (v.volume === 0) v.volume = geVideoLastVolume || 0.5;
    v.muted = false;
  } else {
    geVideoLastVolume = v.volume || 1;
    v.muted = true;
  }
  geVideoVolumeUpdate();
}
function geVideoAudioAttach(tracks) {
  geVideoAudioClear();
  const v = $('#geVideoPlayer');
  geVideoAudioNodes = (tracks || []).map((t) => {
    const a = new Audio('/api/game-editor/video-audio/' + encodeURIComponent(t.id));
    a.preload = 'auto';
    if (v) { a.volume = v.volume; a.muted = v.muted; a.playbackRate = v.playbackRate; }
    a.load();
    return { a, startSec: Number(t.startSec) || 0, endSec: Number(t.endSec) || 0 };
  });
}

function geOpenVideoModal(id) {
  const m = geFindVideoMeta(id); if (!m) return;
  const modal = $('#geVideoModal'); const p = $('#geVideoPlayer');
  if (!modal || !p) return;
  const title = $('#geVideoModalTitle'); if (title) title.textContent = `${geState.videoNpc.name} · ${m.v.title}`;
  p.poster = geVideoPosterCache.get(id) || '';
  p.src = '/api/game-editor/video/' + encodeURIComponent(id);
  modal.hidden = false;
  geVideoFsStop();
  geVideoAudioAttach(m.v.audioTracks);
  geVideoVolumeUpdate();
  p.playbackRate = 1;
  const rate = $('#geVideoRate'); if (rate) rate.value = '1';
  geVideoUpdateUI();
  const r = p.play(); if (r && r.catch) r.catch(() => {});
}
function geCloseVideoModal() {
  const modal = $('#geVideoModal'); const p = $('#geVideoPlayer');
  geVideoFsStop();
  geVideoAudioClear();
  geVideoUiSeeking = false;
  try { if (document.fullscreenElement) document.exitFullscreen(); } catch {}
  if (p) { try { p.pause(); } catch {} p.removeAttribute('src'); try { p.load(); } catch {} }
  if (modal) modal.hidden = true;
}

function geOnShow() {
  geLoadStatus().then(() => {
    if (geState.status?.gameRootValid && geState.status?.catalog) geLoadNpcList(geState.page || 1).catch(() => {});
    else if (!geState.status?.gameRoot) geActivateSub('settings');
  }).catch((e) => { const el = $('#geStatus'); if (el) el.textContent = '连接失败：' + String(e.message || e); });
}

(function geWire() {
  const bind = (sel, ev, fn) => { const el = $(sel); if (el) el.addEventListener(ev, fn); };
  bind('#gePickDir', 'click', () => geChooseGameDir().catch((e) => { $('#geStatus').textContent = '选择目录失败：' + String(e.message || e); }));
  bind('#geDirPicker', 'change', geFileDirPicked);
  bind('#geReload', 'click', () => geOnShow());
  $$('[data-ge-tab]').forEach((b) => b.addEventListener('click', () => geActivateSub(b.dataset.geTab)));
  bind('#geNpcGo', 'click', () => geLoadNpcList(1).catch(() => {}));
  bind('#geNpcSearch', 'keydown', (e) => { if (e.key === 'Enter') geLoadNpcList(1).catch(() => {}); });
  bind('#geOnlyChanged', 'change', () => geLoadNpcList(1).catch(() => {}));
  bind('#geNpcPrev', 'click', () => { if (geState.page > 1) geLoadNpcList(geState.page - 1).catch(() => {}); });
  bind('#geNpcNext', 'click', () => geLoadNpcList(geState.page + 1).catch(() => {}));
  bind('#geWorldGo', 'click', () => geLoadWorldList().catch(() => {}));
  bind('#geWorldSearch', 'keydown', (e) => { if (e.key === 'Enter') geLoadWorldList().catch(() => {}); });
  bind('#geTimeoutSave', 'click', () => geSaveTimeout());
  bind('#geVideoGo', 'click', () => { geState.videoQ = $('#geVideoSearch')?.value || ''; geVideoGoPage(1); });
  bind('#geVideoSearch', 'keydown', (e) => { if (e.key === 'Enter') { geState.videoQ = $('#geVideoSearch')?.value || ''; geVideoGoPage(1); } });
  bind('#geVideoPrev', 'click', () => { if (geState.videoPage > 1) geVideoGoPage(geState.videoPage - 1); });
  bind('#geVideoNext', 'click', () => geVideoGoPage(geState.videoPage + 1));
  bind('#geVideoModalClose', 'click', geCloseVideoModal);
  const gvModal = $('#geVideoModal');
  if (gvModal) gvModal.addEventListener('click', (e) => { if (e.target === gvModal) geCloseVideoModal(); });
  const gvBox = document.querySelector('.ge-video-modal-box');
  if (gvBox) {
    gvBox.addEventListener('mousemove', geVideoFsWake);
    gvBox.addEventListener('pointerdown', geVideoFsWake);
  }
  document.addEventListener('keydown', (e) => {
    if (!gvModal || gvModal.hidden) return;
    if (e.key === 'Escape') { geCloseVideoModal(); return; }
    if (e.target && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(e.target.tagName)) return;
    geVideoFsWake();
    const v = $('#geVideoPlayer'); if (!v) return;
    if (e.key === ' ') { e.preventDefault(); geVideoPlayClick(); }
    else if (e.key === 'ArrowRight') { v.currentTime = Math.min(v.duration || 0, v.currentTime + 5); }
    else if (e.key === 'ArrowLeft') { v.currentTime = Math.max(0, v.currentTime - 5); }
    else if (e.key === 'm' || e.key === 'M') geVideoMuteClick();
    else if (e.key === 'f' || e.key === 'F') geVideoFullscreenClick();
  });
  const gvPlayer = $('#geVideoPlayer');
  if (gvPlayer) {
    gvPlayer.addEventListener('play', geVideoAudioPlay);
    gvPlayer.addEventListener('pause', geVideoAudioPause);
    gvPlayer.addEventListener('ended', geVideoAudioPause);
    gvPlayer.addEventListener('timeupdate', geVideoAudioSync);
    gvPlayer.addEventListener('seeked', geVideoAudioSeek);
    gvPlayer.addEventListener('volumechange', geVideoAudioVolume);
    gvPlayer.addEventListener('volumechange', geVideoVolumeUpdate);
    gvPlayer.addEventListener('ratechange', geVideoAudioRate);
    gvPlayer.addEventListener('play', geVideoUpdateUI);
    gvPlayer.addEventListener('pause', geVideoUpdateUI);
    gvPlayer.addEventListener('ended', geVideoUpdateUI);
    gvPlayer.addEventListener('loadedmetadata', geVideoUpdateUI);
    gvPlayer.addEventListener('durationchange', geVideoUpdateUI);
    gvPlayer.addEventListener('timeupdate', geVideoUpdateUI);
    gvPlayer.addEventListener('progress', geVideoUpdateUI);
    gvPlayer.addEventListener('play', geVideoFsWake);
    gvPlayer.addEventListener('pause', geVideoFsWake);
    gvPlayer.addEventListener('ended', geVideoFsWake);
    gvPlayer.addEventListener('click', geVideoPlayClick);
    gvPlayer.addEventListener('dblclick', geVideoFullscreenClick);
  }
  const gvv = $('#geVideoVolume');
  if (gvv) gvv.addEventListener('input', geVideoVolumeInput);
  const gvm = $('#geVideoMute');
  if (gvm) gvm.addEventListener('click', geVideoMuteClick);
  const gvPlay = $('#geVideoPlay'); if (gvPlay) gvPlay.addEventListener('click', geVideoPlayClick);
  const gvProg = $('#geVideoProgress');
  if (gvProg) {
    gvProg.addEventListener('input', geVideoProgressInput);
    gvProg.addEventListener('pointerdown', () => { geVideoUiSeeking = true; });
    gvProg.addEventListener('pointerup', () => { geVideoUiSeeking = false; geVideoUpdateUI(); });
    gvProg.addEventListener('change', () => { geVideoUiSeeking = false; geVideoUpdateUI(); });
  }
  const gvRate = $('#geVideoRate'); if (gvRate) gvRate.addEventListener('change', geVideoRateChange);
  const gvFs = $('#geVideoFullscreen'); if (gvFs) gvFs.addEventListener('click', geVideoFullscreenClick);
  document.addEventListener('fullscreenchange', () => { geVideoUpdateUI(); geVideoFsWake(); });
  let geVideoResizeTimer = null;
  window.addEventListener('resize', () => {
    if (geState.tab !== 'video' || !geState.videoLoaded || geState.videoNpc) return;
    clearTimeout(geVideoResizeTimer);
    geVideoResizeTimer = setTimeout(() => { if (geState.tab === 'video' && geState.videoLoaded && !geState.videoNpc) geRenderVideoList(); }, 120);
  });
})();

// —— Tabs ——
const TAB_KEY = 'wfc.tab';
const TAB_NAMES = new Set($$('.tab').map((t) => t.dataset.tab));

/** 切换 tab；remember=true 时写入 localStorage 与 location.hash。 */
function activateTab(name, { remember = true } = {}) {
  const key = TAB_NAMES.has(name) ? name : 'overview';
  $$('.tab').forEach((x) => x.classList.toggle('active', x.dataset.tab === key));
  $$('.tab-pane').forEach((x) => x.classList.remove('active'));
  const pane = $('#tab-' + key);
  if (pane) pane.classList.add('active');
  if (key === 'npcs') {
    loadNpcs();
    // NPC 详情里有「专属音色」下拉，需要音色清单才能渲染；
    // 已加载过时 loadTtsEngines 会直接返回，不会重复枚举。
    loadTtsEngines();
  }
  if (key === 'labs') loadKnowledgeStatus().catch(() => {});
  if (key === 'enhance') loadTtsEngines();
  if (key === 'editor') geOnShow();
  if (!remember) return;
  try {
    localStorage.setItem(TAB_KEY, key);
  } catch {}
  if (location.hash !== '#' + key) {
    try {
      history.replaceState(null, '', '#' + key);
    } catch {
      location.hash = key;
    }
  }
}

$$('.tab').forEach((t) => t.addEventListener('click', () => activateTab(t.dataset.tab)));
window.addEventListener('hashchange', () => activateTab(location.hash.slice(1), { remember: false }));

// 初始 tab：地址栏 hash 优先，其次上次停留的页面
let lastTab = '';
try {
  lastTab = localStorage.getItem(TAB_KEY) || '';
} catch {}
activateTab(location.hash.slice(1) || lastTab, { remember: false });

// —— 对话增强：页内 3 个分区（请求重写 / 多 NPC 共演 / 语音朗读）——
const ENHANCE_TABS = new Set($$('.enh-nav-btn').map((b) => b.dataset.enhTab));
function activateEnhanceTab(name) {
  const key = ENHANCE_TABS.has(name) ? name : 'rewrite';
  $$('.enh-nav-btn').forEach((b) => {
    const on = b.dataset.enhTab === key;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $$('.enh-pane').forEach((p) => p.classList.toggle('active', p.dataset.enhPane === key));
}
$$('.enh-nav-btn').forEach((b) => b.addEventListener('click', () => activateEnhanceTab(b.dataset.enhTab)));
activateEnhanceTab('rewrite');

// —— 日志 ——
function kindOf(rec) {
  return rec.kind || 'server';
}
function kindBadge(rec) {
  const bad = rec.status === 'error' || rec.status === 'upstream_error';
  const kind = kindOf(rec);
  // 少量“按 status 才有意义”的记录：类型名本身会误导（server 默认叫“服务异常”，
  // 但端口顺延是正常的自愈行为，不是故障）。
  const byStatus = rec.status === 'port_fallback' ? '端口已切换' : '';
  const label = bad ? '错误' : esc(byStatus || kindLabel(kind));
  const cls = bad ? 'err' : rec.status === 'port_fallback' ? 'port_fallback' : kind;
  return `<span class="badge ${cls}" title="日志类型：${esc(kind)}">${label}<span class="badge-code">${esc(kind)}</span></span>`;
}

function fmtTok(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '—';
  return Math.round(v).toLocaleString('en-US');
}

function tokenTag(rec) {
  const tk = rec.tokens;
  if (!tk || tk.total == null) return '';
  const prefix = tk.estimated ? '≈' : '';
  return `<span class="log-tok" title="token 总数${tk.estimated ? '（估算）' : ''}">${prefix}${fmtTok(tk.total)} tok</span>`;
}

/** 中性提示（notes）的展示文案：是兜底说明，不是故障。 */
function noteLabel(n) {
  if (n === 'reply_wrapped_json') return '已按模板补全 JSON';
  return String(n || '');
}

// ============================================================
// 日志标识中文对照
// 日志文件本身仍写英文码（便于 grep 与历史比对、反馈问题时引用），
// 只在界面上翻成中文；英文原文以小号灰字附在后面，两者都可见。
// ============================================================

const KIND_LABELS = {
  npc: 'NPC 对话',
  costar: '配角',
  compressor: '游戏压缩器',
  summary: '记忆压缩',
  memory_edit: '记忆修改',
  probe: '探测',
  idle_flush: '空闲补压记忆',
  config: '配置变更',
  memory_write: '记忆落盘',
  auth: '鉴权失败',
  server: '程序',
  tts: '语音朗读',
};

const STATUS_LABELS = {
  done: '完成',
  ok: '成功',
  error: '失败',
  failed: '失败',
  updated: '已更新',
  queued: '已排队',
  skipped: '已跳过',
  started: '已启动',
  stopped: '已停止',
  port_fallback: '端口已自动切换',
  upstream_error: '上游报错',
};

/** 请求重写各模块的失败原因。 */
const REWRITE_ERROR_LABELS = {
  rewrite_output_format_missing: '找不到「## 输出格式」这一节',
  rewrite_output_format_changed: '「## 输出格式」的 JSON 结构被改动',
  rewrite_empty: '模型返回空内容',
  rewrite_too_short: '重写后太短（不足原文 30%）',
  rewrite_too_long: '重写后太长（超过原文 150%）',
  rewrite_duplicate_module: '有模块被重复输出',
  rewrite_parse_failed: '模型输出格式无法解析',
  rewrite_module_missing: '漏掉了某个模块',
  rewrite_cast_name_changed: '配角的名字被改动',
  rewrite_cast_identity_changed: '配角的身份被改动',
  all_modules_failed: '所有模块都重写失败，本轮未生效',
};

const CAST_REJECT_REASONS = {
  unknown: '没有这个角色',
  self: '就是当前主角，不能当配角',
  not_enabled: '这个角色没开启共演',
  no_intake: '这个角色还没有档案（还没见过面）',
};

const CAST_SKIP_REASONS = {
  task: '这是游戏任务轮，配角本轮不接话',
  no_card: '配角缺少角色档案，本轮不接话',
  no_costar: '场上没有配角',
};

/** 上游/网络类错误的常见原文 → 中文。认不出的保留原文。 */
const ERROR_TEXT_LABELS = {
  'fetch failed': '连不上上游（网络中断或地址填错）',
  'This operation was aborted': '请求被中断（可能是超时或关窗）',
  摘要响应为空: '上游返回了空内容',
  改写响应为空: '上游返回了空内容',
  摘要超时: '摘要请求超时',
  记忆改写超时: '记忆改写请求超时',
  配角调用超时: '配角请求超时',
  请求重写超时: '请求重写超时',
  客户端已断开: '游戏端提前断开了连接',
  stage_save_failed: '保存在场状态失败',
  cast_actor_failed: '配角请求失败',
  summary_failed: '记忆压缩失败',
  tts_no_voice: '系统里没有可用的中文语音，请在 Windows 设置里添加',
  tts_timeout: '语音合成超时（系统语音 20 秒 / mili-tts 120 秒）',
  tts_powershell_failed: '调用系统语音失败（可能被安全策略拦截）',
  tts_empty_text: '这条回复里没有可朗读的文字',
  tts_empty_audio: '系统语音返回了空音频（文本可能全是符号）',
  tts_stopping: '程序正在退出，已跳过朗读',
  not_plain_text: '回复里没有可朗读的纯文本',
  empty_text: '这条回复里没有可朗读的文字',
  // mili-tts 引擎
  mili_failed: 'mili-tts 合成失败（不会改用其它音色）',
  mili_not_installed: 'mili-tts 引擎文件缺失（不会改用系统语音）',
  engine_unavailable: '你选择的引擎不可用，朗读已跳过（不会改用其它音色）',
  voice_unavailable: '所选音色不可用，朗读已跳过（不会改用其它音色）',
  engine_not_installed: '这个语音引擎还没安装，请先在「对话增强 → 语音朗读」里下载',
  // 云端引擎
  cloud_failed: '云端合成失败（不会改用本地音色）',
  cloud_auth_failed: '云端 API Key 无效或无权限，请检查云端引擎配置',
  cloud_content_risk: '云端内容审核未通过，本条已跳过',
  cloud_rate_limited: '云端请求过于频繁（并发超限），请稍后重试',
  cloud_busy: '云端服务繁忙，请稍后重试',
  cloud_timeout: '云端合成超时（不会改用本地音色）',
  checksum_mismatch: '下载的文件校验不通过（已删除，可重试）',
  incomplete_after_install: '安装不完整，请重试',
  already_running: '已经在下载中了',
  download_failed: '下载失败（网络或镜像不可用）',
};

function kindLabel(kind) {
  return KIND_LABELS[kind] || String(kind || '');
}

function statusLabel(status) {
  return STATUS_LABELS[status] || String(status || '');
}

function rewriteErrorLabel(code) {
  const s = String(code || '');
  const [head, ...rest] = s.split(':');
  const cn = REWRITE_ERROR_LABELS[head];
  if (!cn) return s;
  const tail = rest.length ? '（模块 ' + rest.join(' ') + '）' : '';
  return cn + tail;
}

/**
 * 单条 warning 的中文含义。认不出的码原样返回中文为空，由调用方只显示原文。
 * @returns {string} 中文说明（可能为空串）
 */
function warningLabel(w) {
  const s = String(w ?? '');
  const [head, ...rest] = s.split(':');
  switch (head) {
    case 'memory_over_limit': {
      const m = /^(\d+)>(\d+)$/.exec(rest.join(':'));
      return m
        ? `记忆 ${m[1]} 字超过上限 ${m[2]} 字，已按板块裁剪较多，可能丢内容`
        : '记忆超过上限，已按板块裁剪较多';
    }
    case 'cast_stage_cleared':
      return rest[0] === 'scene'
        ? '换了场景，上回在场的配角已自动清场'
        : '上回在场的配角闲了太久（超过超时时间），已自动清场';
    case 'cast_overflow':
      return '一次进了多个配角，只保留最近一位';
    case 'cast_command_rejected': {
      const [name, reason] = rest;
      return `指令没能让「${name}」入场：${CAST_REJECT_REASONS[reason] || reason}`;
    }
    case 'cast_command_noop':
      return `「${rest[0]}」本来就不在场，离场指令没起作用`;
    case 'cast_point_ignored':
      return '本轮发言次数已用完，忽略了这次点名';
    case 'cast_skipped':
      return CAST_SKIP_REASONS[rest[0]] || '共演本轮未生效';
    case 'cast_plan_failed':
      return `共演规划出错：${rest.join(':')}`;
    case 'cast_a_wrote_costar':
      return '主角自己写出了配角的台词，已按配角处理';
    case 'costar_slot_missed':
      return '没找到插入配角台词的位置，本轮配角台词没插进去';
    case 'costar_fallback':
      return '主角回复不是标准 JSON，配角台词没能插进去';
    case 'costar_silent':
      return '配角该开口，但没说出内容';
    case 'prompt_load_failed':
      return `读取这个 NPC 的个人提示词失败：${rest.join(':')}`;
    case 'snapshot_failed':
      return `保存 system 原文存档失败：${rest.join(':')}`;
    case 'memory_init_failed':
      return `初始化记忆失败：${rest.join(':')}`;
    case 'rewrite_skipped':
      if (rest[0] === 'only_fact_modules') return '本轮只有游戏结算事实模块，没有需要重写的设定，已跳过';
      if (rest[0] === 'mixed_fact_module') {
        return '有一条消息把游戏事实和设定混在了一起，已整条原样透传（该设定本轮未被改写）';
      }
      return '没有可重写的文本 system，跳过了请求重写';
    case 'rewrite_failed': {
      const last = rest[rest.length - 1] || '';
      const why = REWRITE_ERROR_LABELS[last];
      if (/^module\d+$/.test(rest[0] || '')) {
        return `第 ${rest[0].replace('module', '')} 个 system 模块重写失败，已回退原文：${why || last}`;
      }
      return `请求重写未生效：${why || last || '未知原因'}`;
    }
    case 'reply_not_json':
      return '模型没按 JSON 格式回复，已尝试按模板补全，游戏仍可能显示异常';
    case 'reply_not_json_stream':
      return '模型没按 JSON 格式回复，流式已原样发出，游戏可能显示异常';
    case 'reply_repaired':
      return '回复里的 JSON 有瑕疵，已自动修复';
    case 'style_bracket_moved':
      return '回复开头是括号动作，已自动把括号段挪到台词后（避免被游戏判为括号旁白并重答）';
    case 'style_bracket_leading_stream':
      return '流式回复以括号动作开头（已发出，无法回改），可能被游戏判为括号旁白重答';
    case 'reply_wrapped_json':
      return '已按模板补全 JSON';
    default:
      return '';
  }
}

/** 通用错误文本的中文化；认不出的原样返回。 */
function errorTextLabel(text) {
  const s = String(text ?? '').trim();
  if (!s) return '';
  if (ERROR_TEXT_LABELS[s]) return ERROR_TEXT_LABELS[s];
  const head = s.split(':')[0];
  if (ERROR_TEXT_LABELS[head]) return ERROR_TEXT_LABELS[head] + '：' + s.slice(head.length + 1);
  // 上游 401/402/429 这类带状态码的
  const up = /^上游 (\d{3})[:：]/.exec(s);
  if (up) {
    const code = up[1];
    const hint =
      {
        401: 'API Key 无效或已过期',
        402: '账户余额不足',
        403: '没有权限',
        429: '请求太频繁被限流',
        500: '上游服务出错',
        502: '上游网关出错',
        503: '上游服务暂时不可用',
      }[code] || '上游返回错误';
    return `${hint}（HTTP ${code}）`;
  }
  return s;
}

/** warning 渲染：中文说明 + 英文原码（原码始终可见，便于反馈时引用）。 */
function warningHtml(w) {
  const raw = String(w ?? '');
  const cn = warningLabel(raw);
  if (!cn) return `<span class="log-code">${esc(raw)}</span>`;
  return `${esc(cn)}<span class="log-code">${esc(raw)}</span>`;
}

function originLabel(origin) {
  return (
    {
      game: '游戏原始',
      game_rewritten: '游戏重写后',
      memory: '外置记忆',
      recall: '知识回忆',
      prompt: '外置提示词',
      style: '外置提示词',
      cast: '共演现场',
      format: '格式提醒',
      history: '历史对话',
      player: '玩家本轮',
      internal: '内部调用',
      other: '其他',
    }[origin] || origin || ''
  );
}

function renderDetail(d) {
  const req = d.request || {};
  const effortLabel = { low: '低', high: '高', max: '最高' }[req.reasoning_effort] || req.reasoning_effort || '';
  const meta = [
    req.model ? `模型 ${req.model}` : '',
    req.stream ? '流式' : '非流式',
    req.messageCount != null ? `${req.messageCount} 条消息` : '',
    req.temperature != null ? `temperature ${req.temperature}` : '',
    req.max_tokens != null ? `max_tokens ${req.max_tokens}` : '',
    effortLabel ? `思考强度 ${effortLabel}` : '',
    req.thinking ? `thinking ${JSON.stringify(req.thinking)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const messages = (d.messages || [])
    .map(
      (m) => `<div class="msg-item origin-${esc(m.origin || 'game')}">
        <div class="msg-meta">
          <span class="msg-role">${esc(m.role)}</span>
          <span class="msg-origin">${esc(originLabel(m.origin))}</span>
          <span class="msg-origin">${m.chars != null ? m.chars + ' 字' : ''}</span>
        </div>
        <pre class="detail-pre">${esc(m.content || '')}</pre>
      </div>`,
    )
    .join('');

  const reasoning = d.reasoning
    ? `<pre class="detail-pre">${esc(d.reasoning)}${d.reasoningTruncated ? '\n…（思维链过长，已截断）' : ''}</pre>`
    : `<p class="detail-note">${
        d.kind === 'summary' || d.kind === 'memory_edit'
          ? '内部调用已禁用思考，无思维链。'
          : '上游未返回思维链（可能未开启思考，或该模型不支持 reasoning_content）。'
      }</p>`;

  const replyLabel =
    d.kind === 'summary' ? '生成结果（记忆正文）' : d.kind === 'memory_edit' ? '生成草稿' : '完整回复';
  const reply = d.reply
    ? `<pre class="detail-pre">${esc(d.reply)}</pre>`
    : '<p class="detail-note">（无回复文本）</p>';
  const error = d.error
    ? `<p class="detail-note warn">错误：${esc(errorTextLabel(d.error))}<span class="log-code">${esc(d.error)}</span></p>`
    : '';

  const tk = d.tokens;
  const tokenLine =
    tk && tk.total != null
      ? `<div class="token-usage">
          <span class="token-usage-title">Token 用量</span>
          <span class="token-usage-total">${tk.estimated ? '≈' : ''}${fmtTok(tk.total)} tok</span>
          <span class="token-usage-source">${tk.estimated ? '字符估算' : '上游 usage'}</span>
          ${
            d.rewrite && d.rewrite.tokens && d.rewrite.tokens.total != null
              ? `<span class="token-usage-source">另：重写 ${d.rewrite.tokens.estimated ? '≈' : ''}${fmtTok(d.rewrite.tokens.total)} tok</span>`
              : ''
          }
        </div>`
      : '';

  const ca = d.cast;
  let castBlock = '';
  if (ca && (ca.coStar || ca.bLine || ca.messages?.length || ca.notes?.length || ca.commands?.length)) {
    const bTok =
      ca.tokens && ca.tokens.total != null
        ? `${ca.tokens.estimated ? '≈' : ''}${fmtTok(ca.tokens.total)} tok`
        : '—';
    const bMessages = (ca.messages || [])
      .map(
        (m) => `<div class="msg-item origin-internal">
          <div class="msg-meta"><span class="msg-role">${esc(m.role)}</span><span class="msg-origin">${esc(m.chars != null ? m.chars + ' 字' : '')}</span></div>
          <pre class="detail-pre">${esc(m.content || '')}</pre>
        </div>`,
      )
      .join('');
    const orderText = ca.order === 'B' ? '配角先开口 → 主角后接' : '主角先开口 → 配角后接';
    castBlock = `
      <div class="detail-section">
        <h5>共演 · 配角 ${esc(ca.coStar?.name || '（无）')}${ca.coStar?.slug ? `（${esc(ca.coStar.slug)}）` : ''}</h5>
        ${ca.commands?.length ? `<p class="detail-note">指令：${esc(ca.commands.join('、'))}</p>` : ''}
        ${ca.notes?.length ? `<p class="detail-note">本场变化：${esc(ca.notes.join(''))}</p>` : ''}
        <p class="detail-note">${esc(orderText)} · 台词${ca.inserted ? '已插入' : '未插入'}${ca.slotFailed ? '（插槽定位失败）' : ''} · 配角台词 ${ca.bLineChars ?? 0} 字 · 耗时 ${ca.timing?.durationMs ?? '—'}ms · token ${bTok}${ca.error ? ` · ${esc(ca.error)}` : ''}</p>
        ${ca.bLine ? `<pre class="detail-pre cast-line">${esc(ca.bLine)}</pre>` : '<p class="detail-note">（本轮配角未开口）</p>'}
        ${bMessages ? `<details class="rw-details"><summary>配角请求（${(ca.messages || []).length} 条消息）</summary>${bMessages}</details>` : ''}
        ${ca.reply ? `<details class="rw-details"><summary>配角原始回复（${String(ca.reply).length} 字）</summary><pre class="detail-pre">${esc(ca.reply)}</pre></details>` : ''}
      </div>`;
  }

  const rw = d.rewrite;
  let rewriteBlock = '';
  if (rw) {
    const rwTok = rw.cacheHit
      ? '0'
      : rw.tokens && rw.tokens.total != null
        ? `${rw.tokens.estimated ? '≈' : ''}${fmtTok(rw.tokens.total)} tok`
        : '—';
    const rwMessages = (rw.messages || [])
      .map(
        (m) => `<div class="msg-item origin-internal">
          <div class="msg-meta"><span class="msg-role">${esc(m.role)}</span><span class="msg-origin">${esc(originLabel(m.origin))}</span><span class="msg-origin">${m.chars != null ? m.chars + ' 字' : ''}</span></div>
          <pre class="detail-pre">${esc(m.content || '')}</pre>
        </div>`,
      )
      .join('');
    const rwLabel =
      rw.status === 'done'
        ? '成功'
        : rw.status === 'partial'
          ? '部分成功（失败模块已回退原文）'
          : '失败（已回退原文）';
    const modules = Array.isArray(rw.modules)
      ? rw.modules
      : rw.originalSystem != null
        ? [
            {
              index: 0,
              title: '主 system',
              status: rw.status,
              changed: true,
              original: rw.originalSystem,
              rewritten: rw.rewrittenSystem,
              removed: rw.removed,
              added: rw.added,
              removedCount: rw.removedCount,
              addedCount: rw.addedCount,
            },
          ]
        : [];
    const changedModules = modules.filter((m) => m.changed || m.repaired || m.status !== 'done');
    const unchangedModules = modules.filter((m) => !m.changed && !m.repaired && m.status === 'done');
    const moduleHtml = changedModules
      .map(
        (m) => `<div class="rw-module">
          <h6>模块 #${m.id ?? m.index}${m.id != null ? `（消息 #${m.index}）` : ''} · ${esc(m.title || '')} · ${
            m.status === 'done'
              ? m.dropped
                ? '已整模块删除（整节均与设定冲突）'
                : m.repaired
                  ? m.changed
                    ? '已改写（格式已修复）'
                    : '格式已修复（内容未变）'
                  : '已改写'
              : '未改动（校验未通过：' + esc(rewriteErrorLabel(m.error || '校验失败')) + '）'
          }</h6>
          <p class="detail-note">${m.originalChars ?? '—'} 字 → ${m.rewrittenChars ?? '—'} 字 · 删除 ${m.removedCount ?? 0} 行 / 新增 ${m.addedCount ?? 0} 行</p>
          ${m.removed && m.removed.length ? `<p class="detail-note">删除的原文行：</p><pre class="detail-pre">${esc(m.removed.join('\n'))}</pre>` : ''}
          ${m.added && m.added.length ? `<p class="detail-note">新增/改写后的行：</p><pre class="detail-pre">${esc(m.added.join('\n'))}</pre>` : ''}
          ${m.original != null ? `<details class="rw-details"><summary>原始内容（${String(m.original).length} 字）</summary><pre class="detail-pre">${esc(m.original)}</pre></details>` : ''}
          ${m.draft != null ? `<details class="rw-details"><summary>模型草稿（未采用，${String(m.draft).length} 字）</summary><pre class="detail-pre">${esc(m.draft)}</pre></details>` : ''}
          ${m.dropped ? '<p class="detail-note">该模块已从发给上游的请求中移除。</p>' : ''}
          ${m.rewritten != null && !m.dropped ? `<details class="rw-details"><summary>${m.status === 'done' ? '重写后内容' : '实际采用（已回退原文）'}（${String(m.rewritten).length} 字）</summary><pre class="detail-pre">${esc(m.rewritten)}</pre></details>` : ''}
        </div>`,
      )
      .join('');
    rewriteBlock = `
      <div class="detail-section">
        <h5>请求重写 · ${rwLabel}</h5>
        <p class="detail-note">耗时 ${rw.timing?.durationMs ?? '—'}ms · 额外 token ${rwTok} · 模块 ${rw.moduleCount ?? modules.length} 个，改写 ${rw.changedCount ?? changedModules.length} 个${rw.droppedCount ? `（整模块删除 ${rw.droppedCount} 个）` : ''}${rw.repairedCount ? `，修复格式 ${rw.repairedCount} 个` : ''}，失败 ${rw.failedCount ?? 0} 个${rw.cachedModules ? `，缓存命中 ${rw.cachedModules} 个` : ''}${rw.skippedFacts ? `，事实模块透传 ${rw.skippedFacts} 个` : ''} · 删除 ${rw.removedCount ?? 0} 行 / 新增 ${rw.addedCount ?? 0} 行${rw.error ? ` · 原因：${esc(rewriteErrorLabel(rw.error))}` : ''}${rw.cacheHit ? ` · <strong>缓存全命中</strong>（省 ${rw.savedDurationMs || 0}ms / ${fmtTok(rw.savedTokens || 0)} tok${rw.cacheAgeMs != null ? `，缓存 ${Math.round(rw.cacheAgeMs / 1000)} 秒前` : ''}）` : ''}</p>
        ${moduleHtml || '<p class="detail-note">（没有发生改写的模块）</p>'}
        ${unchangedModules.length ? `<p class="detail-note">未改动模块：${unchangedModules.map((m) => esc(m.title || '')).join('、')}</p>` : ''}
        <details class="rw-details"><summary>重写调用 Prompt（${(rw.messages || []).length} 条消息）</summary>${rwMessages || '<p class="detail-note">（无）</p>'}</details>
      </div>`;
  }

  return `${tokenLine}${error}${castBlock}${rewriteBlock}
    <div class="detail-bar">
      <span class="detail-note">${esc(meta)}</span>
      <span class="detail-actions">
        <button class="btn sm" data-copy-detail="prompt">复制 Prompt</button>
        <button class="btn sm" data-copy-detail="reasoning">复制思维链</button>
        <button class="btn sm" data-copy-detail="reply">复制回复</button>
      </span>
    </div>
    <div class="detail-section">
      <h5>发送给上游的 Prompt（${(d.messages || []).length} 条消息）</h5>
      ${messages || '<p class="detail-note">（无）</p>'}
    </div>
    <div class="detail-section"><h5>思维链</h5>${reasoning}</div>
    <div class="detail-section"><h5>${replyLabel}</h5>${reply}</div>`;
}

function bindDetailActions(host) {
  host.querySelectorAll('[data-copy-detail]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const d = host._detail || {};
      let text = '';
      if (btn.dataset.copyDetail === 'prompt') {
        text = (d.messages || [])
          .map((m) => `[${m.role} · ${originLabel(m.origin)}]\n${m.content || ''}`)
          .join('\n\n');
      } else if (btn.dataset.copyDetail === 'reasoning') {
        text = d.reasoning || '';
      } else {
        text = d.reply || '';
      }
      try {
        await navigator.clipboard.writeText(text);
        const old = btn.textContent;
        btn.textContent = '已复制';
        setTimeout(() => (btn.textContent = old), 1200);
      } catch {}
    });
  });
}

async function toggleLogDetail(div, rec) {
  const label = div.querySelector('.log-expand');
  const open = div.dataset.expanded === '1';
  if (open) {
    div.dataset.expanded = '';
    div.setAttribute('aria-expanded', 'false');
    div.classList.remove('expanded');
    if (label) label.textContent = '详情 ▾';
    const host = div.querySelector('.log-detail');
    if (host) host.hidden = true;
    return;
  }

  div.dataset.expanded = '1';
  div.setAttribute('aria-expanded', 'true');
  div.classList.add('expanded');
  if (label) label.textContent = '收起 ▴';

  let host = div.querySelector('.log-detail');
  if (!host) {
    host = document.createElement('div');
    host.className = 'log-detail';
    host.innerHTML = '<p class="detail-note">加载详情…</p>';
    div.appendChild(host);
  }
  host.hidden = false;
  if (host.dataset.loaded === '1') return;

  try {
    const d = await api('/api/logs/' + encodeURIComponent(rec.rid) + '/detail');
    host._detail = d.detail;
    host.innerHTML = renderDetail(d.detail);
    host.dataset.loaded = '1';
    bindDetailActions(host);
  } catch (err) {
    const msg = String(err.message || err);
    host.innerHTML = msg.includes('404')
      ? '<p class="detail-note">详情已过期或不存在（服务仅保留最近 14 天的详情）。</p>'
      : `<p class="detail-note warn">加载详情失败：${esc(msg)}</p>`;
  }
}

function renderLog(rec) {
  const t = new Date(rec.ts).toLocaleTimeString('zh-CN', { hour12: false });
  const div = document.createElement('div');
  div.className = 'log-item ' + kindOf(rec);
  div.dataset.status = rec.status || '';
  div.dataset.rid = rec.rid || '';
  div.dataset.seq = rec.seq == null ? '' : String(rec.seq);
  if (rec.hasDetail) div.classList.add('has-detail');
  let body = '';

  if (rec.kind === 'npc' || rec.kind === 'compressor' || rec.kind === 'probe') {
    const timing = [];
    if (rec.contentTtftMs != null) timing.push('内容首字 ' + rec.contentTtftMs + 'ms');
    else if (rec.ttftMs != null) timing.push('首字节 ' + rec.ttftMs + 'ms');
    if (rec.durationMs != null) timing.push('总耗时 ' + rec.durationMs + 'ms');
    if (rec.kind === 'npc') {
      // 0.11.1 的历史记录把纯文本兜底放进了 warnings；按中性提示渲染，不再标红。
      const warnList = (rec.warnings || []).filter((w) => w !== 'reply_wrapped_json');
      const noteList = [...(rec.notes || []), ...(rec.warnings || []).filter((w) => w === 'reply_wrapped_json')];
      body = `
        <div class="log-line"><span class="who">玩家：</span>${esc(rec.playerText || '')}</div>
        ${rec.replyPreview ? `<div class="log-reply">${esc(rec.replyPreview)}</div>` : ''}
        <div class="log-meta">
          ${rec.slug ? `<span class="log-slug">${esc(rec.slug)}</span>${rec.variant ? `<span class="tag">变体 ${esc(rec.variant)}</span>` : ''}` : ''}
          ${rec.isNewNpc ? '<span class="tag">新建档</span>' : ''}
          ${rec.injectChars ? `<span>注入记忆 ${rec.injectChars} 字</span>` : ''}
          ${rec.promptChars || rec.styleChars ? `<span>外置提示词 ${rec.promptChars || rec.styleChars} 字</span>` : ''}
          ${
            rec.rewrite
              ? `<span class="${rec.rewrite.status === 'done' ? '' : 'warn'}">重写${
                  rec.rewrite.status === 'done'
                    ? '成功'
                    : rec.rewrite.status === 'partial'
                      ? '部分成功'
                      : '失败'
                }${
                  rec.rewrite.cacheHit
                    ? ` ${rec.rewrite.cacheMode === 'exact' ? '机制 1 ' : ''}缓存全命中 · 省 ${
                        rec.rewrite.savedDurationMs
                          ? Math.round(rec.rewrite.savedDurationMs / 1000) + 's'
                          : '—'
                      } / ${fmtTok(rec.rewrite.savedTokens || 0)} tok`
                    : `${
                        rec.rewrite.changedModules != null
                          ? ` 改写 ${rec.rewrite.changedModules}/${rec.rewrite.modules} 模块`
                          : ''
                      }${rec.rewrite.cachedModules ? `（缓存 ${rec.rewrite.cachedModules} 个）` : ''}${
                        rec.rewrite.skippedFacts ? ` · 事实透传 ${rec.rewrite.skippedFacts} 个` : ''
                      }${rec.rewrite.durationMs != null ? ' ' + rec.rewrite.durationMs + 'ms' : ''}${
                        rec.rewriteTokens != null ? ' · ' + fmtTok(rec.rewriteTokens) + ' tok' : ''
                      }`
                }</span>`
              : ''
          }
          ${tokenTag(rec)}
          ${timing.map((x) => `<span>${x}</span>`).join('')}
          ${warnList.length ? `<span class="warn">⚠ ${warnList.map(warningHtml).join('；')}</span>` : ''}
          ${noteList.length ? `<span class="tag">${esc(noteList.map(noteLabel).join('；'))}</span>` : ''}
        </div>`;
    } else {
      body = `<div class="log-meta">${esc(rec.modelIn || '')} → ${esc(rec.modelOut || '')} ${tokenTag(rec)} ${timing.map((x) => `<span>${x}</span>`).join('')}</div>`;
    }
  } else if (rec.kind === 'summary') {
    const fittedTag =
      rec.fitted && rec.preTruncateChars > rec.memoryChars
        ? `<span class="tag" title="记忆长期贴着上限，每轮会按板块预算收一点，属于正常压缩">已按板块压缩 ${rec.preTruncateChars - rec.memoryChars} 字</span>`
        : '';
    body = `<div class="log-line">${esc(rec.slug || '')} 记忆压缩 ${rec.status === 'done' ? '完成' : '失败'}</div>
      <div class="log-meta">${rec.durationMs != null ? `<span>${rec.durationMs}ms</span>` : ''}${rec.memoryChars != null ? `<span>${rec.memoryChars} 字</span>` : ''}${fittedTag}${tokenTag(rec)}${rec.warnings && rec.warnings.length ? `<span class="warn">⚠ ${rec.warnings.map(warningHtml).join('；')}</span>` : ''}${rec.error ? `<span class="warn">${esc(errorTextLabel(rec.error))}<span class="log-code">${esc(rec.error)}</span></span>` : ''}</div>`;
  } else if (rec.kind === 'memory_edit') {
    const act = rec.action === 'save' ? '保存记忆' : 'AI 改写记忆';
    body = `<div class="log-line">${esc(rec.slug || '')} ${act} ${rec.status === 'done' ? '完成' : '失败'}</div>
      <div class="log-meta">${rec.durationMs != null ? `<span>${rec.durationMs}ms</span>` : ''}${rec.generatedChars != null ? `<span>生成 ${rec.generatedChars} 字</span>` : ''}${rec.memoryChars != null ? `<span>${rec.memoryChars} 字</span>` : ''}${tokenTag(rec)}${rec.backup ? `<span>备份 ${esc(rec.backup)}</span>` : ''}${rec.error ? `<span class="warn">${esc(errorTextLabel(rec.error))}<span class="log-code">${esc(rec.error)}</span></span>` : ''}</div>`;
  } else if (rec.kind === 'costar') {
    body = `<div class="log-line"><span class="who">配角：</span>${esc(rec.actor || '')} <span class="muted">（为 ${esc(rec.slug || '')} 配戏${
      rec.turnId ? ' · ' + esc(String(rec.turnId).slice(-4)) : ''
    }）</span></div>
      ${rec.replyPreview ? `<div class="log-reply">${esc(rec.replyPreview)}</div>` : ''}
      <div class="log-meta">
        ${rec.order != null ? `<span>第 ${rec.order} 次</span>` : ''}
        ${rec.mode ? `<span>${rec.mode === 'head' ? '配角先说' : '配角接话'}</span>` : ''}
        ${rec.durationMs != null ? `<span>${rec.durationMs}ms</span>` : ''}
        ${tokenTag(rec)}
        ${rec.warnings && rec.warnings.length ? `<span class="warn">⚠ ${rec.warnings.map(warningHtml).join('；')}</span>` : ''}
        ${rec.error ? `<span class="warn">${esc(errorTextLabel(rec.error))}<span class="log-code">${esc(rec.error)}</span></span>` : ''}
      </div>`;
  } else if (rec.kind === 'server' && rec.status === 'port_fallback') {
    body = `<div class="log-line warn">端口 ${esc(String(rec.from ?? ''))} 已被占用，已自动切换到 ${esc(
      String(rec.to ?? ''),
    )}</div>
      <div class="log-meta"><span>实际端口已写入配置，重启仍使用该端口</span><span>请把游戏 Base URL 改成 http://127.0.0.1:${esc(
        String(rec.to ?? ''),
      )}/v1</span></div>`;
  } else if (rec.kind === 'auth') {
    body = `<div class="log-line warn">鉴权失败（游戏端的 API Key 与本程序不一致）：${esc(rec.path || '')} @ ${esc(rec.ip || '')}</div>`;
  } else if (rec.kind === 'idle_flush') {
    body = `<div class="log-line">${esc(rec.slug || '')} 空闲补压记忆：已排队</div>
      <div class="log-meta">
        ${rec.turns != null ? `<span>已聊 ${rec.turns} 轮</span>` : ''}
        ${rec.lastSummaryTurn != null ? `<span>上次压到第 ${rec.lastSummaryTurn} 轮</span>` : ''}
        ${rec.idleMs != null ? `<span>已空闲 ${Math.round(rec.idleMs / 60000)} 分钟</span>` : ''}
      </div>`;
  } else if (rec.kind === 'memory_write') {
    body = `<div class="log-line">${esc(rec.slug || '')} 记忆落盘 ${rec.status === 'error' ? '失败' : '完成'}</div>
      <div class="log-meta">${rec.error ? `<span class="warn">${esc(errorTextLabel(rec.error))}<span class="log-code">${esc(rec.error)}</span></span>` : ''}</div>`;
  } else if (rec.kind === 'tts') {
    // 成功的朗读只落盘、不进界面；能走到这里的只有失败，所以按异常渲染
    const what = rec.action === 'preview' ? '试听' : rec.action === 'install' ? '引擎安装' : rec.action === 'cloud_test' ? '云端连接测试' : '朗读';
    const engineTag =
      rec.engineLabel || (rec.engine === 'mili' ? 'mili-tts' : rec.engine === 'windows' ? 'Windows 语音' : rec.engine === 'deepseek' ? 'DeepSeek（云端）' : '');
    // 音色：优先显示友好名，退回原始 ID
    const voiceTag = rec.voiceLabel || rec.voice || '';
    body = `<div class="log-line warn">${esc(rec.slug || '')} ${what}失败</div>
      <div class="log-meta">
        ${engineTag ? `<span>${esc(engineTag)}</span>` : ''}
        ${voiceTag ? `<span>${esc(voiceTag)}</span>` : ''}
        ${rec.chars != null ? `<span>${rec.chars} 字</span>` : ''}
        ${
          rec.error
            ? `<span class="warn">${esc(errorTextLabel(rec.error))}<span class="log-code">${esc(rec.error)}</span></span>`
            : ''
        }
      </div>`;
  } else {
    const st = statusLabel(rec.status);
    const errCn = rec.error ? errorTextLabel(rec.error) : '';
    body = `<div class="log-line"${rec.status ? ` title="原始 status：${esc(rec.status)}"` : ''}>${esc(kindLabel(rec.kind))}${st ? ' · ' + esc(st) : ''}${
      errCn ? ` · <span class="warn">${esc(errCn)}</span>` : ''
    }</div>
      <div class="log-meta">${
        rec.error ? `<span class="log-code">${esc(rec.error)}</span>` : ''
      }</div>`;
  }

  const canPlay =
    rec.kind === 'npc' && rec.status === 'done' && rec.hasDetail && Number(rec.replyChars) > 0;
  div.innerHTML = `<div class="log-head">${kindBadge(rec)}<span>${t}</span><span>#${rec.seq}</span>${
    canPlay ? `<button class="btn sm log-play" type="button" title="朗读这条回复">▶ 播放</button>` : ''
  }${
    rec.hasDetail ? '<span class="log-expand">详情 ▾</span>' : ''
  }</div><div class="log-body">${body}</div>`;

  if (canPlay) {
    const btn = div.querySelector('.log-play');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      // 正在播这条：再点一次就是停止（ttsStopInternal 会恢复按钮文案）
      if (btn.dataset.playing === '1') {
        ttsStopInternal();
        return;
      }
      ttsPlayFromLog(rec, btn);
    });
  }

  if (rec.hasDetail) {
    div.setAttribute('role', 'button');
    div.setAttribute('tabindex', '0');
    div.setAttribute('aria-expanded', 'false');
    div.addEventListener('click', (e) => {
      if (e.target.closest('button, a, input, textarea, .log-detail')) return;
      const sel = window.getSelection?.();
      if (sel && sel.toString()) return;
      toggleLogDetail(div, rec);
    });
    div.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target.closest('button, a, input, textarea, .log-detail')) return;
      e.preventDefault();
      toggleLogDetail(div, rec);
    });
  }
  return div;
}

function matchFilter(rec) {
  if (currentKind === 'all') return true;
  // 0.11.1 曾把纯文本兜底写进 warnings；它不算错误，历史记录也按中性提示处理。
  if (currentKind === 'error-only') {
    return (
      rec.status === 'error' ||
      rec.status === 'upstream_error' ||
      (rec.warnings || []).some((w) => w !== 'reply_wrapped_json')
    );
  }
  return kindOf(rec) === currentKind;
}

/** 批量渲染：按时间倒序（最新在上），用于首次快照与筛选结果。 */
function renderLogs(records) {
  const list = $('#logList');
  list.innerHTML = '';
  records
    .filter(matchFilter)
    .slice()
    .sort((a, b) => {
      const byTime = String(b.ts || '').localeCompare(String(a.ts || ''));
      return byTime !== 0 ? byTime : (Number(b.seq) || 0) - (Number(a.seq) || 0);
    })
    .forEach((r) => list.appendChild(renderLog(r)));
  if ($('#autoScroll').checked) list.scrollTop = 0;
}

/** 实时新日志：插到顶部；关闭自动滚动时保持当前阅读位置。 */
function addLog(rec) {
  if (!matchFilter(rec)) return;
  const list = $('#logList');
  const prevTop = list.scrollTop;
  const prevHeight = list.scrollHeight;
  list.prepend(renderLog(rec));
  while (list.children.length > 500) list.removeChild(list.lastElementChild);
  if ($('#autoScroll').checked) list.scrollTop = 0;
  else list.scrollTop = prevTop + (list.scrollHeight - prevHeight);
}

$$('#kindFilters .chip').forEach((chip) =>
  chip.addEventListener('click', () => {
    $$('#kindFilters .chip').forEach((x) => x.classList.remove('active'));
    chip.classList.add('active');
    currentKind = chip.dataset.kind;
    api('/api/logs?limit=300')
      .then((d) => renderLogs(d.records))
      .catch(() => {});
  }),
);

$('#clearLogView').addEventListener('click', () => ($('#logList').innerHTML = ''));

function connectEvents() {
  const es = new EventSource('/api/events');
  es.onopen = () => setConn(true);
  es.onerror = () => setConn(false);
  es.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'snapshot') {
      renderLogs(msg.records);
    } else if (msg.type === 'log') {
      // 自动朗读必须先于 addLog：addLog 会因当前日志筛选而丢弃记录
      maybeAutoPlayTts(msg.record);
      addLog(msg.record);
    }
  };
}

// —— NPC ——
async function loadNpcs() {
  const d = await api('/api/npcs');
  $('#npcCount').textContent = d.npcs.length ? `(${d.npcs.length})` : '';
  const list = $('#npcList');
  if (!d.npcs.length) {
    list.innerHTML = '<p class="hint">尚无 NPC 建档。进行一次游戏对话后会自动出现。</p>';
    return;
  }
  list.innerHTML = '';
  d.npcs.forEach((n) => {
    const div = document.createElement('div');
    div.className = 'npc-item';
    const name = n.rawNames[0] || n.slug;
    const g = n.lastGame || {};
    div.innerHTML = `
      <div class="name">${esc(name)}${n.variants.length ? n.variants.map((v) => `<span class="tag">~${esc(v)}</span>`).join('') : ''}${n.promptChars ? '<span class="tag">个人提示词</span>' : ''}${n.castEnabled ? '<span class="tag">共演已启用</span>' : ''}${n.voiceEnabled === false ? '<span class="tag">已静音</span>' : ''}${(n.aliases || []).length ? '<span class="tag">别名 ' + n.aliases.length + '</span>' : ''}</div>
      <div class="sub">${n.turns} 轮${g.relation ? ' · ' + esc(g.relation) : ''}${g.scene ? ' · ' + esc(g.scene) : ''} · ${n.lastSeen ? new Date(n.lastSeen).toLocaleString('zh-CN', { hour12: false }) : '还未对话'}</div>`;
    div.addEventListener('click', () => {
      $$('.npc-item').forEach((x) => x.classList.remove('active'));
      div.classList.add('active');
      loadNpcDetail(n.slug, name);
    });
    list.appendChild(div);
  });
}

/** NPC 详情里的「专属音色」选项：与「对话增强 → 语音朗读」同源，按引擎分组。 */
function renderNpcVoiceOptions(selectedId) {
  const groups = new Map();
  for (const v of ttsAllVoices) {
    if (!groups.has(v.engine)) {
      groups.set(v.engine, {
        label: `${v.engineLabel}（${v.kind === 'cloud' ? '云端' : '本地'}）`,
        order: v.kind === 'cloud' ? 1 : 0,
        items: [],
      });
    }
    groups.get(v.engine).items.push(v);
  }
  let html = '';
  for (const [, g] of [...groups.entries()].sort((a, b) => a[1].order - b[1].order)) {
    html += `<optgroup label="${esc(g.label)}">`;
    for (const v of g.items) {
      html += `<option value="${esc(v.id)}" ${v.id === selectedId ? 'selected' : ''}${v.available ? '' : ' disabled'}>${esc(voiceOptionText(v))}</option>`;
    }
    html += '</optgroup>';
  }
  return html;
}

async function loadNpcDetail(slug, name) {
  const d = await api('/api/npcs/' + encodeURIComponent(slug));
  // 音色清单用于详情里的「专属音色」下拉；没加载过就先取一次
  // （用户可能直接打开 NPC 页，没先经过「对话增强」页）。
  if (!ttsVoicesLoaded) {
    try {
      await loadTtsEngines();
    } catch {}
  }
  const g = d.state?.lastGame || {};
  const st = d.prompt || { useGlobal: true, text: '' };
  const hasDraft = !!draftState && draftState.slug === slug;
  const convs = d.conversations
    .slice()
    .reverse()
    .map((c) => {
      const who = c.role === 'player' ? '玩家' : esc(name);
      const meta = [c.game_time, c.scene, c.emotion, c.control, c.reply_json_ok === false ? '⚠非JSON' : null].filter(Boolean).join(' · ');
      return `<div class="conv-item ${c.role}"><div class="meta">${esc(who)} · ${esc(meta)}</div><div>${esc(c.content)}</div></div>`;
    })
    .join('');
  const draftBlock = hasDraft
    ? `
    <label>草稿预览（可直接编辑；保存后用此内容覆盖记忆）</label>
    <textarea id="memDraft" class="mem-draft" rows="14">${esc(draftState.text)}</textarea>
    <div class="act-row">
      <button class="btn sm" id="memCancel">取消</button>
      <button class="btn primary sm" id="memSave">保存（自动备份）</button>
    </div>
    <p class="hint">保存前会先把当前记忆按时间戳备份到该 NPC 目录下的 <code>backups/</code>。</p>`
    : '';
  $('#npcDetail').innerHTML = `
    <h3>${esc(name)} <span class="muted">${esc(slug)}</span></h3>
    <div class="log-meta">
      ${d.state?.variants?.length ? `<span>心境变体：${d.state.variants.map(esc).join('、')}</span>` : ''}
      ${g.gameTime ? `<span>${esc(g.gameTime)}</span>` : ''}
      ${g.scene ? `<span>${esc(g.scene)}</span>` : ''}
      ${g.relation ? `<span>关系：${esc(g.relation)}</span>` : ''}
      ${g.title ? `<span>名份：${esc(g.title)}</span>` : ''}
    </div>
    <h4>长期记忆（注入模型的内容）</h4>
    <pre>${esc(d.memory.replace(/^#.*\n/, '').replace(/^>.*\n/g, '').trim() || '（暂无）')}</pre>
    <h4>AI 修改记忆</h4>
    <div class="mem-edit">
      <label>一次性修改要求（交给当前上游模型按此指令改写上面的记忆，生成草稿）</label>
      <textarea id="memEditPrompt" rows="4" placeholder="例如：删掉【未了之事】里已经了结的酒钱条目；并补上一条「她讨厌雨天」。">${esc(hasDraft ? draftState.prompt : '')}</textarea>
      <div class="act-row"><span class="saved-hint" id="memStatus"></span><button class="btn sm" id="memRewrite">AI 生成草稿</button></div>
      ${draftBlock}
    </div>
    <h4>个人提示词（本 NPC 专属，可写人物设定、口吻、尺度等一切内容）</h4>
    <label class="check small"><input type="checkbox" id="npcPromptUseGlobal" ${st.useGlobal !== false ? 'checked' : ''} /> 叠加全局提示词（取消勾选则只用本 NPC 提示词）</label>
    <textarea id="npcPromptText" rows="6" placeholder="例如：她其实早已认出玩家，只是装作不认识；性格更热情主动，会主动找话题；或更严肃寡言，只用短句……">${esc(st.text)}</textarea>
    <div class="act-row"><button class="btn primary sm" id="saveNpcPrompt">保存本 NPC 提示词</button><span class="saved-hint" id="npcPromptSaved"></span></div>
    <h4>共演：是否允许作为配角</h4>
    <label class="check small"><input type="checkbox" id="npcCastEnabled" ${d.castEnabled ? 'checked' : ''} ${d.hasIntake ? '' : 'disabled'} /> 允许被邀请到其他 NPC 的对话中（默认关闭）</label>
    <p class="hint">${d.hasIntake ? '只有勾选并保存后，玩家在括号里提到该 NPC 或用 /invite 才会把它拉进场。' : '该 NPC 没有 intake 存档，无法启用共演。'}</p>
    <div class="act-row"><button class="btn primary sm" id="saveNpcCast">保存共演开关</button><span class="saved-hint" id="npcCastSaved"></span></div>
    <h4>共演：在场状态</h4>
    <p class="hint">${
      d.stage?.onStage?.length
        ? '当前在场：' + d.stage.onStage.map((x) => esc(x.name || x.slug)).join('、') + (d.stage.sceneKey ? '（' + esc(d.stage.sceneKey) + '）' : '')
        : '当前没有配角在场。玩家可用括号把别的 NPC 拉进来。'
    }</p>
    ${d.hasIntake ? '' : '<p class="hint">该 NPC 没有 intake 存档（从未成功对话过），不能作为配角入场。</p>'}
    <div class="act-row"><button class="btn sm" id="clearStage">清空在场</button><span class="saved-hint" id="stageSaved"></span></div>
    <h4>共演：别名（每行一个，用于识别点名）</h4>
    <textarea id="npcAliases" rows="3" placeholder="例如：梦儿&#10;小弦娘">${esc((d.aliases || []).join('\n'))}</textarea>
    <div class="act-row"><button class="btn primary sm" id="saveAliases">保存别名</button><span class="saved-hint" id="aliasSaved"></span></div>
    <h4>语音朗读（本 NPC）</h4>
    <p class="hint">当前音色：<strong>${esc(
      d.voiceResolved?.engineLabel
        ? `【${d.voiceResolved.engineLabel}】【${d.voiceResolved.kind === 'cloud' ? '云端' : '本地'}】${d.voiceResolved.voiceLabel || d.voiceResolved.voiceName}`
        : '不可用',
    )}</strong>
      （${d.voiceResolved?.gender === 'male' ? '男声' : '女声'}）· 判定依据：${esc(d.voiceResolved?.reason || '')}</p>
    ${
      d.voiceResolved?.problem
        ? `<p class="hint warn">${esc(d.voiceResolved.problem.detail || '所选音色不可用')}</p>`
        : ''
    }
    <p class="hint">性别判定依据：${esc(d.gender?.reason || '未知')}${
      d.gender?.decided === false ? '（未判定，用的是默认音色）' : ''
    }</p>
    ${
      d.voice?.gender && d.voice.gender !== 'auto'
        ? `<p class="hint warn">该 NPC 被强制指定为${d.voice.gender === 'male' ? '男声' : '女声'}。若这是早前手工设置的，建议改回「自动判定」——旧版本的性别判定有误。</p>`
        : ''
    }
    <label class="check small"><input type="checkbox" id="npcVoiceEnabled" ${d.voice?.enabled !== false ? 'checked' : ''} /> 参与自动朗读（取消勾选即静音；手动点 ▶ 仍可播）</label>
    <div class="grid three advanced">
      <label>性别<select id="npcVoiceGender">
        <option value="auto" ${(d.voice?.gender || 'auto') === 'auto' ? 'selected' : ''}>自动判定</option>
        <option value="male" ${d.voice?.gender === 'male' ? 'selected' : ''}>强制男声</option>
        <option value="female" ${d.voice?.gender === 'female' ? 'selected' : ''}>强制女声</option>
      </select></label>
      <label>语速（留空跟全局）<input type="number" id="npcVoiceRate" min="0.5" max="3" step="0.05" value="${d.voice?.rate ?? ''}" placeholder="跟随全局" /></label>
      <label>音调（留空跟全局）<input type="number" id="npcVoicePitch" min="0.5" max="2" step="0.05" value="${d.voice?.pitch ?? ''}" placeholder="跟随全局" /></label>
    </div>
    <label>本 NPC 专属音色（留空按上面的性别自动选）
      <select id="npcVoicePick">
        <option value="">跟随性别（用全局配置的音色）</option>
        ${renderNpcVoiceOptions(d.voice?.voice || '')}
      </select>
    </label>
    <div class="act-row">
      <button class="btn sm" id="clearNpcTtsCache">清空本 NPC 的云端语音缓存</button>
      <span class="saved-hint" id="npcTtsCacheMsg"></span>
    </div>
    <div class="act-row">
      <button class="btn primary sm" id="saveNpcVoice">保存语音设置</button>
      <button class="btn sm" id="previewNpcVoice">试听本 NPC</button>
      <span class="saved-hint" id="npcVoiceSaved"></span>
    </div>
    <h4>最近对话（最新在上）</h4>
    ${convs || '<p class="hint">暂无对话。</p>'}`;
  $('#saveNpcPrompt').addEventListener('click', async () => {
    await api('/api/npcs/' + encodeURIComponent(slug) + '/prompt', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        useGlobal: $('#npcPromptUseGlobal').checked,
        text: $('#npcPromptText').value,
      }),
    });
    flashSaved('npcPromptSaved', '已保存');
    loadNpcs();
  });

  $('#saveNpcCast').addEventListener('click', async () => {
    try {
      await api('/api/npcs/' + encodeURIComponent(slug) + '/cast', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: $('#npcCastEnabled').checked }),
      });
      flashSaved('npcCastSaved', '已保存');
      loadNpcs();
    } catch (err) {
      $('#npcCastSaved').textContent = '保存失败：' + String(err.message || err);
    }
  });

  $('#clearStage').addEventListener('click', async () => {
    await api('/api/npcs/' + encodeURIComponent(slug) + '/stage', { method: 'DELETE' });
    await loadNpcDetail(slug, name);
    flashSaved('stageSaved', '已清空在场');
  });

  $('#saveAliases').addEventListener('click', async () => {
    const names = $('#npcAliases')
      .value.split(/[\n,，]/)
      .map((x) => x.trim())
      .filter(Boolean);
    try {
      await api('/api/npcs/' + encodeURIComponent(slug) + '/aliases', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ names }),
      });
      flashSaved('aliasSaved', '别名已保存');
      loadNpcs();
    } catch (err) {
      $('#aliasSaved').textContent = '保存失败：' + String(err.message || err);
    }
  });

  $('#saveNpcVoice').addEventListener('click', async () => {
    const rateRaw = $('#npcVoiceRate').value.trim();
    const pitchRaw = $('#npcVoicePitch').value.trim();
    try {
      const raw = {
        enabled: $('#npcVoiceEnabled').checked,
        gender: $('#npcVoiceGender').value,
        // 空串 = 跟随全局：传 null 让服务端清掉覆盖
        rate: rateRaw === '' ? null : Number(rateRaw),
        pitch: pitchRaw === '' ? null : Number(pitchRaw),
      };
      const pick = $('#npcVoicePick');
      if (pick) raw.voice = pick.value || '';
      await api('/api/npcs/' + encodeURIComponent(slug) + '/voice', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(raw),
      });
      loadNpcs();
      // 先重渲染详情（会重建提示元素），再写「已保存」，否则提示会被新元素覆盖掉
      await loadNpcDetail(slug, name);
      flashSaved('npcVoiceSaved', '已保存');
    } catch (err) {
      const el = $('#npcVoiceSaved');
      if (el) el.textContent = '保存失败：' + String(err.message || err);
    }
  });

  $('#previewNpcVoice').addEventListener('click', async () => {
    const gender = $('#npcVoiceGender').value;
    const isAuto = gender === 'auto';
    const resolved = isAuto ? d.voiceResolved?.gender || 'female' : gender;
    // 优先用详情页里选的专属音色，其次用后端已解析出的那个
    const pickSel = $('#npcVoicePick');
    const pickedId = (pickSel && pickSel.value) || d.voiceResolved?.voiceId || null;
    const info = ttsAllVoices.find((v) => v.id === pickedId);
    const rateRaw = $('#npcVoiceRate').value.trim();
    const pitchRaw = $('#npcVoicePitch').value.trim();
    setTtsStatus(info && info.kind === 'cloud' ? '云端合成中…' : info && info.engine === 'mili' ? 'mili-tts 合成中…' : '合成中…');
    try {
      const r = await fetch('/api/tts/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          gender: resolved,
          voice: pickedId,
          ...(rateRaw === '' ? {} : { rate: Number(rateRaw) }),
          ...(pitchRaw === '' ? {} : { pitch: Number(pitchRaw) }),
        }),
      });
      if (!r.ok) {
        let msg = `HTTP ${r.status}`;
        try {
          const j = await r.json();
          msg = j?.error?.message || msg;
        } catch {}
        throw new Error(msg);
      }
      const blob = await r.blob();
      ttsStopInternal();
      const audio = $('#ttsAudio');
      const url = URL.createObjectURL(blob);
      ttsPlaying = { rid: null, objectUrl: url };
      audio.src = url;
      await audio.play();
      setTtsStatus('试听：' + (info ? `${info.engineLabel} · ${info.label}` : resolved === 'male' ? '男声' : '女声'));
    } catch (err) {
      setTtsStatus('试听失败：' + String(err.message || err), true);
    }
  });

  // 清空本 NPC 的云端语音缓存
  $('#clearNpcTtsCache').addEventListener('click', async () => {
    const el = $('#npcTtsCacheMsg');
    try {
      const r = await api('/api/npcs/' + encodeURIComponent(slug) + '/tts-cache', { method: 'DELETE' });
      if (el) el.textContent = `已清空（删除 ${r.removed} 个文件）`;
    } catch (err) {
      if (el) el.textContent = '清空失败：' + String(err.message || err);
    }
  });

  // AI 修改记忆：生成草稿
  $('#memRewrite').addEventListener('click', async () => {
    const status = $('#memStatus');
    const prompt = $('#memEditPrompt').value.trim();
    if (!prompt) {
      status.textContent = '请先填写修改要求';
      return;
    }
    const btn = $('#memRewrite');
    btn.disabled = true;
    status.textContent = '生成中…（调用上游模型）';
    try {
      const r = await api('/api/npcs/' + encodeURIComponent(slug) + '/memory/rewrite', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt }),
      });
      draftState = { slug, prompt, text: r.draft };
      await loadNpcDetail(slug, name);
    } catch (err) {
      btn.disabled = false;
      status.textContent = '生成失败：' + String(err.message || err);
    }
  });

  if (hasDraft) {
    $('#memSave').addEventListener('click', async () => {
      const status = $('#memStatus');
      status.textContent = '保存中…';
      try {
        const r = await api('/api/npcs/' + encodeURIComponent(slug) + '/memory', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: $('#memDraft').value }),
        });
        draftState = null;
        await loadNpcDetail(slug, name);
        $('#memStatus').textContent = '✓ 已保存并覆盖' + (r.backup ? '（备份：' + r.backup + '）' : '');
      } catch (err) {
        status.textContent = '保存失败：' + String(err.message || err);
      }
    });
    $('#memCancel').addEventListener('click', () => {
      draftState = null;
      loadNpcDetail(slug, name);
    });
  }
}

// 初始化
renderCacheModes('none');
loadStatus().catch(() => setConn(false));
loadConfig().catch(() => {});
connectEvents();
