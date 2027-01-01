/**
 * 演示词典（示例数据）
 * 注意：以下词条仅用于演示 SynType 的功能与交互，属于演示数据，
 * 不是官方真题词库，也不代表任何考试的真实命中率。来源字段已明确标注。
 */
import type { DictMeta, WordEntry } from '@/types'

export const DEMO_DICT_ID = 'dict-demo'

export const demoDict: DictMeta = {
  id: DEMO_DICT_ID,
  name: '演示词典（示例数据）',
  description: '用于演示功能的示例词条，非官方真题词库。可自行删除或替换为导入的词库。',
  builtin: true,
  createdAt: 0,
}

const DEMO_SOURCE = '演示数据（非官方真题词库）'
const DEMO_NOTE = '示例词条，仅用于演示同义替换训练流程'

interface DemoSeed {
  word: string
  meaning: string
  replacements: string[]
  category: WordEntry['category']
  frequency: WordEntry['frequency']
  example?: string
  exampleZh?: string
  exampleReplaced?: string
  phonetic?: string
}

const seeds: DemoSeed[] = [
  {
    word: 'relieve',
    meaning: 'v. 缓解；减轻（疼痛、压力等）',
    replacements: ['ease', 'alleviate', 'reduce', 'lessen'],
    category: '阅读与听力',
    frequency: '高频',
    phonetic: '/rɪˈliːv/',
    example: "The medicine helped relieve the patient's pain.",
    exampleZh: '这种药帮助缓解了病人的疼痛。',
    exampleReplaced: "The medicine helped ease the patient's pain.",
  },
  {
    word: 'important',
    meaning: 'adj. 重要的',
    replacements: ['crucial', 'vital', 'significant', 'essential'],
    category: '阅读与听力',
    frequency: '高频',
    phonetic: '/ɪmˈpɔːtnt/',
    example: 'Sleep plays an important role in memory.',
    exampleZh: '睡眠在记忆中起着重要作用。',
    exampleReplaced: 'Sleep plays a crucial role in memory.',
  },
  {
    word: 'cause',
    meaning: 'v. 导致；引起',
    replacements: ['lead to', 'result in', 'bring about', 'give rise to'],
    category: '阅读与听力',
    frequency: '高频',
    phonetic: '/kɔːz/',
    example: 'Heavy rain caused serious flooding in the region.',
    exampleZh: '暴雨在该地区引发了严重的洪水。',
    exampleReplaced: 'Heavy rain led to serious flooding in the region.',
  },
  {
    word: 'increase',
    meaning: 'v. 增加；上升',
    replacements: ['rise', 'grow', 'climb', 'surge'],
    category: '听力',
    frequency: '高频',
    phonetic: '/ɪnˈkriːs/',
    example: 'The number of visitors increased sharply last year.',
    exampleZh: '去年游客数量急剧增加。',
    exampleReplaced: 'The number of visitors rose sharply last year.',
  },
  {
    word: 'decrease',
    meaning: 'v. 减少；下降',
    replacements: ['decline', 'drop', 'fall', 'shrink'],
    category: '听力',
    frequency: '高频',
    phonetic: '/dɪˈkriːs/',
    example: 'Sales decreased by ten percent in the second quarter.',
    exampleZh: '第二季度销售额下降了百分之十。',
    exampleReplaced: 'Sales declined by ten percent in the second quarter.',
  },
  {
    word: 'difficult',
    meaning: 'adj. 困难的',
    replacements: ['challenging', 'demanding', 'tough', 'hard'],
    category: '阅读',
    frequency: '中频',
    example: 'The task proved more difficult than expected.',
    exampleZh: '这项任务比预期更具挑战性。',
    exampleReplaced: 'The task proved more challenging than expected.',
  },
  {
    word: 'show',
    meaning: 'v. 表明；显示',
    replacements: ['demonstrate', 'indicate', 'reveal', 'suggest'],
    category: '阅读',
    frequency: '高频',
    example: 'Recent studies show that regular exercise improves sleep.',
    exampleZh: '近期研究表明，规律锻炼能改善睡眠。',
    exampleReplaced: 'Recent studies indicate that regular exercise improves sleep.',
  },
  {
    word: 'because of',
    meaning: 'prep. phr. 因为；由于',
    replacements: ['due to', 'owing to', 'on account of', 'as a result of'],
    category: '阅读与听力',
    frequency: '高频',
    example: 'The flight was cancelled because of the storm.',
    exampleZh: '由于暴风雨，航班被取消了。',
    exampleReplaced: 'The flight was cancelled due to the storm.',
  },
  {
    word: 'solve',
    meaning: 'v. 解决；处理',
    replacements: ['address', 'tackle', 'resolve', 'deal with'],
    category: '阅读',
    frequency: '中频',
    example: 'The government has promised to solve the housing problem.',
    exampleZh: '政府承诺解决住房问题。',
    exampleReplaced: 'The government has promised to address the housing problem.',
  },
  {
    word: 'improve',
    meaning: 'v. 改善；提高',
    replacements: ['enhance', 'boost', 'strengthen', 'upgrade'],
    category: '阅读与听力',
    frequency: '中频',
    example: 'Reading widely can improve your writing skills.',
    exampleZh: '广泛阅读可以提高你的写作能力。',
    exampleReplaced: 'Reading widely can enhance your writing skills.',
  },
  {
    word: 'depend on',
    meaning: 'phr. 依赖；取决于',
    replacements: ['rely on', 'count on', 'hinge on'],
    category: '阅读',
    frequency: '中频',
    example: 'The success of the plan depends on public support.',
    exampleZh: '该计划能否成功取决于公众支持。',
    exampleReplaced: 'The success of the plan hinges on public support.',
  },
  {
    word: 'advantage',
    meaning: 'n. 优点；优势',
    replacements: ['benefit', 'merit', 'strength', 'upside'],
    category: '阅读',
    frequency: '低频',
    example: 'One advantage of living in a city is easy access to transport.',
    exampleZh: '住在城市的一个好处是交通便利。',
    exampleReplaced: 'One benefit of living in a city is easy access to transport.',
  },
  {
    word: 'finally',
    meaning: 'adv. 最终；最后',
    replacements: ['eventually', 'ultimately', 'in the end'],
    category: '阅读与听力',
    frequency: '中频',
    example: 'After many attempts, she finally passed the exam.',
    exampleZh: '经过多次尝试，她最终通过了考试。',
    exampleReplaced: 'After many attempts, she eventually passed the exam.',
  },
  {
    word: 'be responsible for',
    meaning: 'phr. 对……负责；是……的原因',
    replacements: ['account for', 'be in charge of', 'be blamed for'],
    category: '听力',
    frequency: '低频',
    example: 'Human activity is responsible for much of the pollution.',
    exampleZh: '人类活动是造成大部分污染的原因。',
    exampleReplaced: 'Human activity accounts for much of the pollution.',
  },
  {
    word: 'many',
    meaning: 'det. 许多的',
    replacements: ['numerous', 'a large number of', 'plenty of'],
    category: '阅读与听力',
    frequency: '高频',
    example: 'Many students take part-time jobs during the summer.',
    exampleZh: '许多学生在暑假做兼职。',
    exampleReplaced: 'Numerous students take part-time jobs during the summer.',
  },
  {
    word: 'rare',
    meaning: 'adj. 罕见的；稀有的',
    replacements: ['scarce', 'uncommon', 'infrequent'],
    category: '阅读',
    frequency: '低频',
    example: 'Such birds are rare in this part of the country.',
    exampleZh: '这种鸟在该国这一带很罕见。',
    exampleReplaced: 'Such birds are uncommon in this part of the country.',
  },
]

export const demoWords: WordEntry[] = seeds.map((s, i) => ({
  id: `demo-${String(i + 1).padStart(2, '0')}`,
  dictId: DEMO_DICT_ID,
  word: s.word,
  meaning: s.meaning,
  replacements: s.replacements,
  accepted: [],
  category: s.category,
  frequency: s.frequency,
  example: s.example ?? '',
  exampleZh: s.exampleZh ?? '',
  exampleReplaced: s.exampleReplaced ?? '',
  source: DEMO_SOURCE,
  note: DEMO_NOTE,
  phonetic: s.phonetic,
  createdAt: 0,
  updatedAt: 0,
}))
