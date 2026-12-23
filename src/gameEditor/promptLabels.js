/**
 * 「世界设定」模板的中文名称。
 *
 * 旧版 WorldApart.AI.Editor.exe 只给它支持的 23 个旧模板做过中文名（见 exe 字符串表），
 * 如 `rule.worldview` → 世界观、`task.chat` → 闲聊任务、`relation.enemy.name` → 关系 · 敌人 · 名称。
 * 当前游戏新增的模板没有官方中文名：按模板内容整理成简短的中文名（见 NAMES）。
 * 兜底时从 templateText 第一行取一句当名字。
 */

const LEGACY = {
  'rule.worldview': '世界观',
  'task.chat': '闲聊任务',
  'task.persuade': '说服任务',
  'task.topic': '话题任务',
  general_requirements: '通用要求',
  'format.chat': '闲聊输出格式',
  'format.persuade': '说服输出格式',
  'format.topic': '话题输出格式',
  'state.chat_boundary': '对话警告与结束',
  'state.chat_relation_actions': '本轮关系交互',
  'rule.chat_repeat_correction': '重复回复纠正',
};
const REL = { daocompanion: '道侣', disciple: '徒弟', master: '师父', enemy: '敌人', friend: '朋友' };
const FORMAT_EXTRA = {
  'format.group_chat': '群聊输出格式',
  'format.group_director': '群聊导演输出格式',
  'format.return_director': '归来导演输出格式',
  'format.group_json_tail': '群聊结尾提醒',
};

// 当前游戏新增的模板：按内容整理的中文名（不用代码里的英文写法）。
const NAMES = {
  'task.group_chat': '议事厅群聊任务',
  'task.group_inspire': '激励任务',
  'task.group_fest': '过节任务',
  'task.group_riddle': '出灯谜任务',
  'task.group_fest_done': '洞主定了怎么过节',
  'task.group_couplet_up': '出上联任务',
  'task.group_couplet_down': '对下联任务',
  'task.group_couplet_score': '给下联打分',
  'task.group_hongbao': '收红包任务',
  'task.group_kite': '纸鸢寄语任务',
  'task.group_debate': '甜咸之辩任务',
  'task.group_director': '群聊导演任务',
  'task.return_director': '归来导演任务',

  'state.inspire_boon_trip': '激励 · 办的差事',
  'state.inspire_boon_cult': '激励 · 修炼功课',
  'state.inspire_boon_break': '激励 · 瓶颈闭关',
  'state.host_cmd': '洞主指令',

  'fresh.inspire': '近期激励',
  'fresh.jinxing': '刚玩过一局',
  'fresh.retreat': '正在闭关',
  'fresh.exp_full': '修为将满',
  'fresh.feitai_post_back': '驻守归来',
  'fresh.feitai_trip_back': '差事归来',

  'director.goal.fest_open': '主持安排 · 过节开场',
  'director.goal.fest_reply': '主持安排 · 过节接话',
  'director.phase.fest_open': '主持阶段 · 过节开场',
  'director.phase.fest_reply': '主持阶段 · 过节接话',
  'director.mustOpen': '主持规则 · 人人上场',
  'director.mustReply': '主持规则 · 点名优先',
  'director.curOpen': '主持规则 · 尚无人开口',
  'director.intent': '主持安排 · 这一拍意图',
  'director.goal.return_open': '主持安排 · 归来复盘开场',
  'director.goal.return_reply': '主持安排 · 归来复盘接话',
  'director.phase.return_open': '主持阶段 · 归来开场',
  'director.phase.return_reply': '主持阶段 · 归来追问',

  'fact.feitai_post': '事实 · 驻守中',
  'fact.feitai_trip': '事实 · 外出差事',
  'fact.feitai_harvest': '事实 · 驻守收成',

  'field.group_content': '填写说明 · 只写说的话',
  'field.group_control': '填写说明 · 会话走向',
  'field.group_next': '填写说明 · 话头交给谁',
  'field.inspire': '填写说明 · 是否说中心坎',
  'field.inspire_kind': '填写说明 · 激励的方面',
  'field.control_guide_feitai': '填写说明 · 派差办事',
  'field.control_guide_spring': '填写说明 · 约去仙泉',
  'field.control_riddle_right': '填写说明 · 灯谜猜中',
  'field.control_riddle_wrong': '填写说明 · 灯谜猜错',
  'field.control_riddle_giveup': '填写说明 · 灯谜认输',
  'field.control_cmd': '填写说明 · 洞主指令',
  'field.stance': '填写说明 · 立场选择',
  'field.couplet': '填写说明 · 对出的下联',
  'field.scores': '填写说明 · 下联打分',
  'field.who': '填写说明 · 指定的人',
  'field.amount': '填写说明 · 数额',
  'field.wish': '填写说明 · 附言祝福',
  'field.kite': '填写说明 · 纸鸢编号',

  'pet.relation.contracted': '灵宠 · 结契伙伴',
  'pet.chat.toddler': '灵宠 · 灵智两三岁',
  'pet.chat.child': '灵宠 · 灵智五六岁',
  'pet.chat.beast': '灵宠 · 兽形',
  'pet.chat.human': '灵宠 · 人形',
  'pet.chat.recall_certainty': '灵宠 · 回忆的分寸',
  'pet.memory.archive': '灵宠 · 成长记录',
  'pet.memory.recall': '灵宠 · 记得的约定',
  'pet.memory.withdrawn': '灵宠 · 取消的旧约',
  'pet.memory.no_event': '灵宠 · 往事核对（无）',
  'pet.memory.growth_event': '灵宠 · 成长经历',
  'pet.memory.unknown_agreement': '灵宠 · 核对旧事',

  'hall.field.individualRequest': '议事厅 · 逐个点名要求',
  'hall.field.discussion': '议事厅 · 是否共同商议',
  'hall.reaction': '议事厅 · 个人反应',
  'hall.listen': '议事厅 · 何时静听',
  'hall.individual': '议事厅 · 当众请你做事',
  'hall.opportunity': '议事厅 · 熟人同桌',
  'hall.listening': '议事厅 · 听大家说话',
  'hall.field.responders': '议事厅 · 谁要分别表态',
  'hall.trip.traveler': '议事厅 · 亲历差事',
  'hall.setting': '议事厅 · 场景说明',
  'hall.trip.ground': '议事厅 · 说话有据',
  'hall.trip.beat.verify': '议事厅 · 差事组 · 确认亲历',
  'hall.trip.beat.relay': '议事厅 · 差事组 · 澄清转述',
  'hall.trip.beat.ask': '议事厅 · 差事组 · 追问',
  'hall.trip.beat.yield': '议事厅 · 差事组 · 交还洞主',
  'hall.turn.named': '议事厅 · 洞主点名',
  'hall.turn.all': '议事厅 · 问所有人',
  'hall.turn.kin': '议事厅 · 提到出身',
  'hall.turn.follow': '议事厅 · 接着刚才说',
  'hall.turn.echo': '议事厅 · 接你的话',
  'hall.turn.idle': '议事厅 · 顺口接话',
  'hall.turn.chain': '议事厅 · 接上一位',
  'hall.turn.handed': '议事厅 · 话头交给你',
  'hall.turn.asked': '议事厅 · 话里提到你',
  'hall.turn.open': '议事厅 · 首次开口',
  'hall.turn.dirfirst': '议事厅 · 第一个接话',
  'hall.turn.debate': '议事厅 · 立场不同',
  'hall.turn.afterOpening': '议事厅 · 有人已开口',
  'hall.turn.away': '议事厅 · 不在府里（传音）',
  'hall.turn.awayHongbao': '议事厅 · 传音回红包',
  'hall.bid.instruction': '议事厅 · 自荐接话',
  'hall.turn.previous': '议事厅 · 接上一位的话',
  'hall.turn.public': '议事厅 · 只说公开的事',
  'hall.turn.suggest': '议事厅 · 把话头给别人',
  'hall.turn.ask': '议事厅 · 请另一位回答',
  'hall.turn.view': '议事厅 · 按关系接话',
  'hall.turn.react': '议事厅 · 回应提议',
  'hall.turn.discuss': '议事厅 · 共同商议',
  'hall.turn.knowledge': '议事厅 · 只凭所知',
  'hall.reaction.current': '议事厅 · 轮到你本人',
  'hall.reaction.invited': '议事厅 · 被点名回应',
  'hall.listen.optional': '议事厅 · 未被点名',
  'hall.listen.noAction': '议事厅 · 静听无行动',
  'hall.listen.clear': '议事厅 · 静听清空',
  'hall.listen.reason': '议事厅 · 何时值得说',
  'hall.next.unified': '议事厅 · 话头给谁',
  'hall.next.optional': '议事厅 · 话头人选',
  'hall.knowledge.self': '议事厅 · 自己的私事',
  'hall.knowledge.public': '议事厅 · 府里公事',
  'hall.knowledge.noEvent': '议事厅 · 眼下无公事',
  'hall.reason.named': '议事厅 · 原因：点名',
  'hall.reason.answer': '议事厅 · 原因：答你所问',
  'hall.reason.mentioned': '议事厅 · 原因：谈到你',
  'hall.reason.opener': '议事厅 · 原因：你挑的话头',
  'hall.reason.returned': '议事厅 · 原因：你归来',
  'hall.reason.table': '议事厅 · 原因：问全桌',
  'hall.reason.individual': '议事厅 · 原因：轮到你',
  'hall.reason.settlement': '议事厅 · 原因：有人定论',
  'hall.reason.correction': '议事厅 · 原因：有人讲经过',
  'hall.reason.handoff': '议事厅 · 原因：要你回应',
  'hall.reason.passed': '议事厅 · 原因：问题递给你',
  'hall.reason.quoted': '议事厅 · 原因：话里谈到你',
  'hall.reason.discuss': '议事厅 · 原因：交大家商量',
  'hall.reason.bid': '议事厅 · 原因：自荐',
  'hall.trip.own_records': '议事厅 · 我的归来记录',
  'hall.trip.no_record': '议事厅 · 没有归来记录',
  'hall.trip.reply': '议事厅 · 按记录回答',
  'hall.trip.destination': '议事厅 · 登记地点',
  'hall.riddle.solved': '议事厅 · 灯谜已猜中',
  'hall.fact.contract': '议事厅 · 事实与表态',
  'hall.fact.unknown': '议事厅 · 尚不知情',
  'hall.fact.heard': '议事厅 · 听说的说法',
  'hall.debate.director': '议事厅 · 辩论导演',
  'hall.debate.question': '议事厅 · 辩论收尾',
  'hall.debate.askHost': '议事厅 · 请洞主选择',
  'hall.field.decisionRequest': '议事厅 · 托大家商量',
  'hall.next.addressed': '议事厅 · 是否已答清',
  'hall.fact.options': '议事厅 · 可引用事实',
  'hall.listen.addressed': '议事厅 · 是否该接话',
  'hall.round.scope': '议事厅 · 本轮范围',
  'hall.reply.grounding': '议事厅 · 事实核对',
  'hall.reply.cooperation': '议事厅 · 共同推进',
  'hall.history.today': '议事厅 · 当前日期',
  'hall.history.date': '议事厅 · 日期格式',
  'hall.history.undated': '议事厅 · 日期未记',
  'hall.history.label': '议事厅 · 发言日期',
  'hall.couplet.ideas': '议事厅 · 拟对联',
};

const BOUNDARY = {
  disrobe_warm: '暖手转脱衣', disrobe: '拒绝脱衣', kiss_defer: '亲吻推后', kiss_refuse: '拒绝亲吻',
  expand_term: '追加期限', expand_place: '追加地点', expand: '得寸进尺', boast_farewell: '临别夸口',
  boast: '夸口被打趣', personal: '被拿身子打趣', limit: '越界的亲吻', force: '强迫亲吻',
  contact_limit: '接触越界', contact: '继续触碰', privacy: '窥看隐私', end: '结束对话',
  expand_three: '追加三日', return: '归来讨话', warm: '暖手讨价', heart: '心软打趣', scope: '范围之外',
  repeated_jab: '反复取笑', pressed_recall_formal: '被追问旧事（正式）', pressed_recall: '被追问旧事',
  reluctant_assent_formal: '勉强答应（正式）', reluctant_assent: '勉强答应', warning: '警告',
};
const CATEGORY = { hall: '议事厅', pet: '灵宠', field: '填写说明', fresh: '本轮状态', director: '主持安排', fact: '已知事实', state: '会话状态' };

function legacyName(key) {
  if (LEGACY[key]) return LEGACY[key];
  if (key.startsWith('relation.')) {
    const p = key.split('.');
    const rel = REL[p[1]];
    if (!rel) return '';
    if (p[2] === 'intimacy') return `关系 · ${rel} · 亲密阶段 ${p[3] || ''}`.trim();
    if (p[2] === 'name') return `关系 · ${rel} · 名称`;
    if (p[2] === 'desc') return `关系 · ${rel} · 描述`;
  }
  return '';
}

export function getPromptLabel(key, text) {
  const k = String(key || '');
  const old = legacyName(k);
  if (old) return old;
  if (FORMAT_EXTRA[k]) return FORMAT_EXTRA[k];
  if (NAMES[k]) return NAMES[k];
  if (k.startsWith('chat.boundary.')) {
    const p = k.split('.');
    const name = BOUNDARY[p[2]] || p[2] || '';
    const seq = p[3] ? `（${Number(p[3]) + 1}）` : '';
    return `对话边界 · ${name}${seq}`;
  }
  // 兜底：从模板正文第一行取一句中文当名字（新增模板未收录时用）。
  const src = String(text || '').trim();
  const first = src.split('\n')[0].replace(/^#+\s*/, '').replace(/^[-*]\s*/, '').trim();
  const task = first.match(/^任务\s*[：:]\s*(.+)$/);
  if (task) return `${task[1].trim()}任务`;
  if (first === '输出格式') return '输出格式';
  let s = first.replace(/\{[^}]*\}/g, '').split(/[。\n]/)[0].trim();
  if (s.length > 26) s = s.slice(0, 26).trim() + '…';
  const cat = CATEGORY[k.split('.')[0]];
  if (!s) return cat ? `${cat} · ${k.split('.').pop()}` : k;
  return cat ? `${cat} · ${s}` : s;
}
