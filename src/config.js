/**
 * 配置：默认值、深合并、热更新持久化、路径解析。
 *
 * 数据/静态目录在 Electron 打包后由环境变量注入（import.meta.url 在 asar 内的
 * CJS 单文件包里不可靠，因此一律走环境变量）：
 *   WFC_HOME        数据目录（便携版 = exe 同级 data/ 或 data_test/）
 *   WFC_PUBLIC_DIR  静态页面目录（便携版 = resources/public）
 *   WFC_VERSION     版本号（便携版由主进程注入）
 *
 * 测试档：命令行带 --test（或 WFC_TEST=1）时，数据目录改用 data_test/，
 * 与正式档 data/ 完全隔离（配置、NPC 记忆、日志都各一份）。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

// 打包后是 asar 内的 CJS 单文件，import.meta.url 为空会抛错；此时路径全部走环境变量，
// DEV_ROOT 退化为 cwd（仅影响开发态 package.json 版本读取的兜底）。
let DEV_ROOT = process.cwd();
try {
  if (import.meta && import.meta.url) {
    DEV_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  }
} catch {}

/** 是否测试档：--test 参数优先，兼容 WFC_TEST=1 环境变量。 */
export const IS_TEST = process.env.WFC_TEST === '1' || process.argv.includes('--test');

export const ROOT_DIR = DEV_ROOT;
export const DATA_DIR = process.env.WFC_HOME || path.join(DEV_ROOT, IS_TEST ? 'data_test' : 'data');
export const PUBLIC_DIR = process.env.WFC_PUBLIC_DIR || path.join(DEV_ROOT, 'public');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

function pkgVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(DEV_ROOT, 'package.json'), 'utf8')).version;
  } catch {
    return process.env.WFC_VERSION || '0.0.0';
  }
}
export const VERSION = process.env.WFC_VERSION || pkgVersion();

/**
 * 请求重写缓存机制白名单。后续新增机制时在这里登记，并在
 * requestRewrite.js / 管理页下拉菜单中补对应实现与选项。
 *   none  不启用
 *   exact 机制 1：模块级指纹缓存（单个 system 模块原文 + 上下文相同才复用，
 *         只有变化的模块送去重写；全部命中时不调用上游）
 */
export const REWRITE_CACHE_MODES = ['none', 'exact'];

/**
 * 思考强度白名单（0.22.0 起取代 upstream.disableThinking）。
 *   auto  不发送 reasoning_effort（跟随模型默认；DeepSeek 默认 high）
 *   low / high / max  请求体顶层补 reasoning_effort（仅 NPC 对话）
 */
export const REASONING_EFFORTS = ['auto', 'low', 'high', 'max'];

function randomKey() {
  return 'wfc-' + crypto.randomBytes(20).toString('hex');
}

/** 默认端口。端口被占用时 src/app.js 会向后顺延，并把实际端口写回配置。 */
export const DEFAULT_PORT = 8790;

export function defaults() {
  return {
    server: {
      host: '127.0.0.1',
      port: DEFAULT_PORT,
      // 游戏侧在 Authorization: Bearer 或 x-api-key 中携带；首次运行自动生成
      apiKey: randomKey(),
      // 对外暴露的模型 id（游戏里填这个）；任意传入 model 都会映射到上游模型
      servedModel: 'deepseek-flash',
    },
    upstream: {
      // OpenAI 兼容上游根地址；DeepSeek 官方不带 /v1（转发时自动拼接 /chat/completions）
      baseUrl: 'https://api.deepseek.com',
      apiKey: '',
      model: 'deepseek-flash',
      insecureTLS: false,
      // 思考强度：auto = 不发送 reasoning_effort（跟随模型默认，DeepSeek 默认 high）。
      // low / high / max = NPC 对话请求顶层补 reasoning_effort（只在调用方没带
      // thinking / reasoning_effort 时）。2026-10-16 实测禁用思考会让 NPC 忽略
      // system 里的复杂约束；旧的 upstream.disableThinking 已下线（旧键启动时自动清理）。
      // 默认 low（与 release/data 现用设置一致）；要跟随模型默认选 auto。
      reasoningEffort: 'low',
      // 流式请求是否额外要求上游返回 usage（stream_options.include_usage）。
      // 默认开启：执行日志可看到每轮精确 token 总数。
      // 个别游戏端可能不兼容多出的「choices: []」汇总 chunk，可关闭（关闭时按字符估算）。
      includeUsage: true,
      connectTimeoutMs: 15000,
      requestTimeoutMs: 300000,
    },
    memory: {
      enabled: true,
      // 注入给模型的长期记忆最大字符数（超出按分区优先级裁剪，身份/关系最后才动）。
      // 须 ≥ maxMemoryChars + 包装说明，否则记忆里较早的部分永远注入不到模型。
      injectMaxChars: 5600,
      // 首次见到 / system 内容变化时存档完整原文
      snapshotSystem: true,
      summarizer: {
        // 回复结束后异步压缩长期记忆（不阻塞游戏响应）
        enabled: true,
        everyTurns: 4,
        // 单次最多喂多少条新对话（摘要窗口已按行号水位切片，这里只是异常保护上限）
        recentEntries: 60,
        // 记忆体量：实测中文约 1.4 汉字/token，故 maxMemoryChars 必须与 maxTokens 匹配，
        // 否则模型物理上写不到那么长 → 每次都触发截断（调大 maxMemoryChars 不会让记忆变长）。
        maxMemoryChars: 5000, // 上限 = maxTokens × 1.4（此处 4000×1.4=5600，留有余量）
        maxTokens: 4000,
        timeoutMs: 120000,
        // 超限重试：实测 prompt 里的字数要求几乎不被遵守，而模型有能力写短；
        // 超限时把上一次输出回喂、要求压到上限内，最多重试这么多次，仍超限才机械截断。
        overLimitRetries: 2, // 0~3
        // 空闲兜底：NPC 距上次请求超过 idleFlushMs 且记忆水位落后时补压一次。
        // 解决「尾部不足 everyTurns 轮」与「累计聊不满 everyTurns 轮的短会话」永不进记忆的问题。
        idleFlushEnabled: true,
        idleFlushMs: 300000, // 5 分钟无新请求即视为本段会话已结束（扫描周期固定 5 秒，不可配）
      },
    },
    // 外置设定提示词：玩家设定的全局提示（对所有 NPC 生效），可涵盖人物设定、世界观、
    // 口吻、尺度、长度等一切内容。逐 NPC 的个人提示与「是否叠加全局」存于
    // data/npcs/<slug>/prompt.json（见 memory/store.js）。
    // 旧版配置键为 style，加载时自动迁移（见 ConfigStore 构造函数）。
    prompts: {
      enabled: true,
      global: '',
    },
    // 请求重写：转发前额外调用一次上游，把游戏 system 中与本工具外置内容
    // 冲突的部分删除或改写。默认关闭：每轮多一次 system 量级的输入+输出，首字延迟明显增加。
    requestRewrite: {
      enabled: false,
      maxTokens: 6000,
      timeoutMs: 60000,
      temperature: 0.2,
      // 缓存机制：none | exact（默认 exact）。
      // exact = 机制 1「模块级指纹缓存」：单个 system 模块原文 + 外置设定/记忆不变时
      //         复用上次已校验的草稿；只有变化的模块才送去重写，全部命中时不调用上游。
      cache: {
        mode: 'exact',
        // 全局 LRU 上限；每个机制单独一个 data/rewrite-cache-<mode>.json
        maxEntries: 1000,
        ttlDays: 7,
      },
    },
    // 多 NPC 共演：默认关闭。开启后每轮可能多一次配角请求，
    // token 与延迟都会增加；关闭时请求体与原先逐字节一致。
    multiNpc: {
      enabled: false,
      // 同时在场配角上限（当前只验证 1 个）
      maxCoStars: 1,
      // 一轮内最多几次 NPC 发言调用（1 = 只跑主角 A）
      maxCallsPerTurn: 2,
      // addressed：被点名 / 新入场 / 括号给了 B 动作才开口；always：在场每轮都接
      speakPolicy: 'addressed',
      // script：多人场景统一「名字：台词」；inherit：保持 A 的第一人称
      outputStyle: 'script',
      // 玩家点名 B 时，A 可以只给一个在旁反应
      allowASilence: true,
      // B 是否写入自己的长期记忆（默认开）
      coStarWritesMemory: true,
      transcriptTurns: 8,
      // 检测到任务/话题模块时本轮退化为单人戏
      skipOnTask: true,
      // 是否允许根据台词（括号里的动作/点名）自动进场、离场；默认关闭，只认 /invite /add /leave /remove
      autoStage: false,
      // 超时自动清场（毫秒）：默认 120 分钟，按“多久没和主角来往”计
      autoExitIdleMs: 7200000,
      // A 先说完、B 接话时，尾部插槽最多等待多久（毫秒）
      actorTailWaitMs: 3000,
      // 配角调用参数
      actorMaxTokens: 300,
      actorTimeoutMs: 20000,
    },
    log: {
      memorySize: 1000,
      maxDays: 14,
    },
    // 语音朗读（TTS）：用 Windows 内置语音（WinRT）离线合成，声音由管理页播放。
    // 默认关闭——升级后不会突然出声；关闭时不会启动任何子进程、不产生任何日志。
    // 详见 docs/tts.md。
    tts: {
      enabled: false,
      // 朗读范围：all = 全部内容；dialogue = 只读引号内对白（没有引号时自动回退 all）
      readMode: 'all',
      // all 模式下是否跳过（括号动作）
      skipActions: true,
      // 全局男/女音色，统一 ID：<引擎>:<音色>
      //   windows:Microsoft Huihui / kokoro:zf_xiaoyi / deepseek:stella
      // 配了就必须用它：取不到时报错跳过本条朗读，不会换引擎或换音色（见 docs/tts.md §19）。
      voices: { male: 'windows:Microsoft Kangkang', female: 'deepseek:stella' },
      // 性别判定失败时用哪个音色
      defaultGender: 'female',
      // 合成参数（逐 NPC 可覆盖；云端引擎不支持 rate/pitch，会被忽略）
      rate: 1.0,
      pitch: 1.0,
      // 播放音量：只在页面 <audio>.volume 生效，不参与合成与缓存
      volume: 0.8,
      // 单条朗读字数上限（超出按句截断）
      maxChars: 600,
      // Kokoro 引擎参数（音色已并入 tts.voices，这里只剩引擎自身参数）
      kokoro: {
        // 合成线程数：实测 4 最优（8 无提升，16+ 反而变慢）
        threads: 4,
      },
      // 云端引擎。目前只支持 DeepSeek（见 docs/tts.md §20）。
      cloud: {
        deepseek: {
          // auto   = 上游 Provider 是 DeepSeek 就直接复用它的地址与 Key；
          //          不是则用下面的 baseUrl/apiKey；两者都没有就提示去配置
          // manual = 始终使用下面的 baseUrl/apiKey
          mode: 'auto',
          baseUrl: 'https://api.deepseek.com',
          apiKey: '',
          timeoutMs: 60000,
        },
      },
    },
    // 游戏编辑器（v1：世界设定 + 人物设定）。gameRoot 为空时自动尝试旧编辑器的
    // %LOCALAPPDATA%\WorldApart.AI.Editor\settings.json → gameRoot；也可在管理页设置。
    gameEditor: {
      gameRoot: '',
    },
    // 游戏设定知识库（docs/knowledge-base.md；默认关 → 关时与原来逐字节一致）
    knowledge: {
      enabled: false,
      recallTopK: 5,
      recallMaxChars: 800,
      minScore: 0.5,
      // 公共世界书（scope=public）
      worldbook: { enabled: false },
      // 私人人物卡（scope=private，owner=当前 NPC slug）
      private: { enabled: false },
      // 默认 6 张世界书表（大表 tbspace/tbitem/tbskill 二期再评估，不进默认）
      worldbookTables: ['tbsect', 'tbtown', 'tbnpcrace', 'tbnpcpersonality', 'tbnpcintimacy', 'tbnpcrelationlabel'],
    },
  };
}

function isObject(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

export function deepMerge(base, override) {
  if (!isObject(base) || !isObject(override)) return override === undefined ? base : override;
  const out = { ...base };
  for (const [k, v] of Object.entries(override)) {
    if (v === undefined) continue;
    out[k] = isObject(base[k]) && isObject(v) ? deepMerge(base[k], v) : v;
  }
  return out;
}

// 实测中文约 1.4 汉字/token：记忆写多长受 maxTokens 物理限制，调大 maxMemoryChars 不会变长。
export const CHARS_PER_TOKEN = 1.4;

/**
 * 记忆「真正能写出来」的上限：受 maxMemoryChars 与 maxTokens 共同约束。
 * 例：maxMemoryChars=5000 但 maxTokens=2500，实际只能写约 3500 字。
 */
export function effectiveMemoryChars(cfg) {
  const s = cfg?.memory?.summarizer || {};
  const chars = Number(s.maxMemoryChars) || 0;
  const tokens = Number(s.maxTokens) || 0;
  const byTokens = tokens > 0 ? Math.floor(tokens * CHARS_PER_TOKEN) : 0;
  if (chars > 0 && byTokens > 0) return Math.min(chars, byTokens);
  return chars || byTokens || 0;
}

/** 注入预算：至少覆盖「能写出来的上限 + 包装说明」，否则写得进、注入不到。 */
export function effectiveInjectChars(cfg) {
  const target = effectiveMemoryChars(cfg);
  const configured = Number(cfg?.memory?.injectMaxChars) || 0;
  if (!target) return configured;
  const need = target + 200;
  return configured > 0 ? Math.max(configured, need) : need;
}

// 老默认值 → 新默认值：只替换「玩家没动过」的项，避免覆盖自定义。
const LEGACY_MEMORY_DEFAULTS = [
  ['memory.injectMaxChars', 3200, 5600],
  ['memory.summarizer.maxMemoryChars', 3000, 5000],
  ['memory.summarizer.maxTokens', 2500, 4000],
  ['memory.summarizer.timeoutMs', 90000, 120000],
  ['memory.summarizer.recentEntries', 40, 60],
];

function pick(obj, dotted) {
  return dotted.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
}

function assign(obj, dotted, value) {
  const keys = dotted.split('.');
  const last = keys.pop();
  const target = keys.reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
  if (target && typeof target === 'object') target[last] = value;
}

/** 老默认值一次性升级（没动过的项才升），再加「写得出来 / 注入得到」的守卫。 */
function normalizeMemory(cfg) {
  let changed = false;
  for (const [path, oldVal, newVal] of LEGACY_MEMORY_DEFAULTS) {
    if (pick(cfg, path) === oldVal) {
      assign(cfg, path, newVal);
      changed = true;
    }
  }
  const s = cfg?.memory?.summarizer;
  if (s && typeof s === 'object') {
    const chars = Number(s.maxMemoryChars) || 0;
    const tokens = Number(s.maxTokens) || 0;
    if (chars > 0 && tokens > 0) {
      const need = Math.ceil(chars / CHARS_PER_TOKEN);
      if (tokens < need) {
        s.maxTokens = Math.min(8000, need);
        changed = true;
      }
    }
  }
  if (cfg?.memory && typeof cfg.memory === 'object') {
    const target = effectiveMemoryChars(cfg);
    const inject = Number(cfg.memory.injectMaxChars) || 0;
    if (target > 0 && inject < target + 200) {
      cfg.memory.injectMaxChars = target + 200;
      changed = true;
    }
  }
  return changed;
}

/** 0.23.6 知识库召回默认值调优：只做一次（defaultsVersion:2），旧默认值才升级，玩家自定义的保持。 */
function normalizeKnowledge(cfg) {
  const k = cfg?.knowledge;
  if (!k || typeof k !== 'object') return false;
  if (k.defaultsVersion === 2) return false; // 做过一次就跳过（否则用户手动设 8/1200/.35 会被反复改回）
  if (k.recallTopK === 8) k.recallTopK = 5;
  if (k.recallMaxChars === 1200) k.recallMaxChars = 800;
  if (Number(k.minScore) === 0.35) k.minScore = 0.5;
  k.defaultsVersion = 2;
  return true;
}

/**
 * TTS 音色结构迁移（0.19.x → 0.20.0）：把「引擎 + 各引擎独立音色」收拢为统一的
 * `<engine>:<voice>` 音色 ID，这样男声可以用本地引擎、女声用云端引擎。
 *
 * 幂等：已经带 `:` 前缀的直接跳过。
 */
export function normalizeTts(cfg) {
  const t = cfg?.tts;
  if (!t || typeof t !== 'object') return false;
  let changed = false;
  const hasPrefix = (s) => typeof s === 'string' && s.includes(':');
  const v = t.voices && typeof t.voices === 'object' ? t.voices : {};

  if (!hasPrefix(v.male) || !hasPrefix(v.female)) {
    const legacyEngine = t.engine === 'kokoro' ? 'kokoro' : 'windows';
    const k = t.kokoro || {};
    const pick = (gender) => {
      const cur = String(v[gender] || '').trim();
      if (hasPrefix(cur)) return cur;
      if (legacyEngine === 'kokoro') {
        const kv = gender === 'male' ? k.voiceMale : k.voiceFemale;
        return `kokoro:${kv || (gender === 'male' ? 'zm_yunxi' : 'zf_xiaoxiao')}`;
      }
      // 裸名一律视作 Windows 系统语音
      return cur ? `windows:${cur}` : '';
    };
    t.voices = {
      male: pick('male') || 'windows:Microsoft Kangkang',
      female: pick('female') || 'windows:Microsoft Huihui',
    };
    changed = true;
  }

  // 旧字段只作为迁移来源，迁完就删，避免双来源（见 docs/contributing.md）
  if ('engine' in t) {
    delete t.engine;
    changed = true;
  }
  if (t.kokoro && typeof t.kokoro === 'object') {
    for (const k of ['voiceMale', 'voiceFemale']) {
      if (k in t.kokoro) {
        delete t.kokoro[k];
        changed = true;
      }
    }
  }
  // 云端配置兜底（老配置没有这一段）
  if (!t.cloud || typeof t.cloud !== 'object') {
    t.cloud = { deepseek: { mode: 'auto', baseUrl: 'https://api.deepseek.com', apiKey: '', timeoutMs: 60000 } };
    changed = true;
  }
  return changed;
}

/**
 * 配置仓库：启动时加载/生成，运行期可热更新（管理页保存后即时生效）。
 */
export class ConfigStore {
  constructor() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const d = defaults();
    let user = {};
    let existed = false;
    try {
      user = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      existed = true;
    } catch {}

    // 旧版 style → prompts 自动迁移（向后兼容，不丢玩家已填的全局提示词）。
    // 两个键并存时以 prompts 为准，随后删除旧键，保持单一来源。
    let migrated = false;
    if (user && typeof user === 'object' && user.style && typeof user.style === 'object') {
      if (!user.prompts || typeof user.prompts !== 'object') {
        user.prompts = user.style;
      }
      delete user.style;
      migrated = true;
    }

    // 0.22.0：upstream.disableThinking 已下线 → 删旧键。
    // 不映射到任何新档位（low 仍是开思考，不等价；旧开关实测无效）。
    if (user && typeof user === 'object' && user.upstream && 'disableThinking' in user.upstream) {
      delete user.upstream.disableThinking;
      migrated = true;
    }

    // 0.12.x 的 requestRewrite.cache.enabled（布尔）→ cache.mode（机制名）。
    // 保留玩家原有选择：enabled=true → exact，false → none；删掉旧键，避免双来源。
    const rwCache = user && typeof user === 'object' ? user.requestRewrite?.cache : null;
    if (rwCache && typeof rwCache === 'object') {
      const legacyEnabled = 'enabled' in rwCache;
      if (typeof rwCache.mode !== 'string') {
        rwCache.mode = rwCache.enabled === false ? 'none' : 'exact';
        migrated = true;
      }
      if (legacyEnabled) {
        delete rwCache.enabled;
        // 旧版逐 NPC 上限固定为 4；升级到全局 LRU 时回到新默认 1000。
        if (rwCache.maxEntries === 4) rwCache.maxEntries = 1000;
        migrated = true;
      }
      if (!REWRITE_CACHE_MODES.includes(rwCache.mode)) {
        rwCache.mode = 'none';
        migrated = true;
      }
    }

    this.cfg = deepMerge(d, user);
    if (normalizeMemory(this.cfg)) migrated = true;
    if (normalizeKnowledge(this.cfg)) migrated = true;
    if (normalizeTts(this.cfg)) migrated = true;
    this.firstRun = !existed;
    if (!existed || migrated) this.persist();
  }

  get() {
    return this.cfg;
  }

  /** 局部更新（深合并到对应段）并落盘；返回更新后的完整配置。 */
  update(patch) {
    this.cfg = deepMerge(this.cfg, patch);
    normalizeMemory(this.cfg);
    normalizeTts(this.cfg);
    this.persist();
    return this.cfg;
  }

  persist() {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(this.cfg, null, 2), 'utf8');
  }
}

export function upstreamChatUrl(baseUrl) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  return /\/chat\/completions$/.test(base) ? base : base + '/chat/completions';
}
