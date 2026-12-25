/**
 * 知识库白名单（docs/knowledge-base.md §3.2）。
 *
 * 游戏有 405 张 Luban 表，但绝大多数是数值/配置表——不是「设定」。
 * 这里只列「有自然语言、可讲给 NPC 听」的少量表和逐 templateKey 白名单。
 * 注意：tbaiprompttemplate 不能用前缀一刀切（rule.* 里也有流程纠正）→ 逐 key 列。
 */

export const SCHEMA_VERSION = 1;

/** 逐 templateKey 白名单（v1 只收 2 条；其余 231 条是流程指令，不是知识）。 */
export const PROMPT_TEMPLATE_WHITELIST = ['rule.worldview', 'general_requirements'];

/**
 * 世界书表配方（默认 6 张）。
 * textFields / extraTextFields：拼成卡片正文（按顺序）；aliasFields：进 kb_alias（供命中检索）。
 */
export const WORLD_RECIPES = [
  {
    table: 'tbsect',
    kind: 'world.sect',
    idPrefix: 'world:sect',
    keyField: 'id',
    titleField: 'sectName',
    textFields: ['sectPrompt', 'feature_text', 'story_text', 'region_text'],
    extraTextFields: ['sectTagList'],
    aliasFields: ['sectName', 'short_name'],
    importance: 8,
  },
  {
    table: 'tbtown',
    kind: 'world.town',
    idPrefix: 'world:town',
    keyField: 'id',
    titleField: 'townName',
    textFields: ['townDesc'],
    aliasFields: ['townName'],
    importance: 6,
  },
  {
    table: 'tbnpcrace',
    kind: 'world.race',
    idPrefix: 'world:race',
    keyField: 'id',
    titleField: 'raceName',
    textFields: ['racePrompt'],
    aliasFields: ['raceName'],
    importance: 7,
  },
  {
    table: 'tbnpcpersonality',
    kind: 'world.personality',
    idPrefix: 'world:personality',
    keyField: 'id',
    titleField: 'personalityName',
    textFields: ['personalityPrompt'],
    extraTextFields: ['propHoverTip'],
    aliasFields: ['personalityName'],
    importance: 5,
  },
  {
    table: 'tbnpcintimacy',
    kind: 'world.intimacy',
    idPrefix: 'world:intimacy',
    keyField: 'id',
    titleField: 'intimacyName',
    textFields: ['intimacyPrompt'],
    aliasFields: ['intimacyName'],
    importance: 4,
  },
  {
    table: 'tbnpcrelationlabel',
    kind: 'world.relationlabel',
    idPrefix: 'world:relationlabel',
    keyField: 'id',
    titleField: 'label_1',
    textFields: ['label_1', 'label_2'],
    aliasFields: ['label_1', 'label_2', 'aliases_1', 'aliases_2'],
    importance: 5,
  },
];

export const DEFAULT_WORLDBOOK_TABLES = WORLD_RECIPES.map((r) => r.table);

/** 额外读的关系表（只用于 kb_link，不单独生成世界卡）。 */
export const LINK_TABLES = ['tbsectdisciple'];
