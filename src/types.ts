/** SynType 核心数据类型 */

export type PracticeMode = 'follow' | 'dictation' | 'selftest' | 'recall'

export type Category = '阅读' | '听力' | '阅读与听力'

export type Frequency = '高频' | '中频' | '低频' | ''

export interface WordEntry {
  id: string
  dictId: string
  /** 考点词（必填） */
  word: string
  /** 中文释义（必填） */
  meaning: string
  /** 高频替换词 / 短语（必填，至少一个） */
  replacements: string[]
  /** 用户答题后手动追加的“可接受答案”（不进入展示列表，仅参与判分） */
  accepted: string[]
  category: Category
  frequency: Frequency
  /** 英文例句（选填） */
  example: string
  /** 例句中文翻译（选填） */
  exampleZh: string
  /** 替换后例句（选填） */
  exampleReplaced: string
  /** 来源（选填，无法核实请留空） */
  source: string
  /** 备注（选填） */
  note: string
  /** 音标（仅演示数据或用户自行填写，系统不自动编造） */
  phonetic?: string
  createdAt: number
  updatedAt: number
}

export interface DictMeta {
  id: string
  name: string
  description: string
  /** 演示词典标记（示例词条，非官方真题词库） */
  builtin: boolean
  createdAt: number
}

export interface WordProgress {
  wordId: string
  seen: number
  correct: number
  wrong: number
  /** 连续答对次数 */
  streak: number
  /** 记忆等级 0~5，用于间隔复习 */
  level: number
  /** 是否在错词本中 */
  wrongBook: boolean
  favorite: boolean
  mastered: boolean
  lastResult: 'correct' | 'wrong' | ''
  lastReviewedAt: number
  /** 下次计划复习时间戳（毫秒） */
  nextReviewAt: number
}

export interface DailyStat {
  /** YYYY-MM-DD（本地时区） */
  date: string
  answered: number
  correct: number
  wrong: number
  /** 当天第一次作答的新词数量 */
  newWords: number
  /** 练习用时（毫秒） */
  durationMs: number
}

export interface ShortcutMap {
  skip: string
  showAnswer: string
  hint: string
  favorite: string
  mastered: string
  speak: string
}

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  skip: 'Tab',
  showAnswer: 'Escape',
  hint: 'Alt+H',
  favorite: 'F',
  mastered: '`',
  speak: 'P',
}

export interface Settings {
  theme: 'light' | 'dark' | 'system'
  /** 英美发音（speechSynthesis 语言） */
  speechAccent: 'en-US' | 'en-GB'
  autoSpeak: boolean
  showPhonetic: boolean
  keyboardSound: boolean
  /** 练习卡片字体大小（px） */
  fontSize: number
  /** 每章数量（单模式练习） */
  chapterSize: number
  /** 一轮学习每组考点词数（一组里每个考点词的替换词会连续练） */
  roundGroupSize: number
  /** 一轮学习复习倍数：正篇学完后整批词再重复复习几遍（0~10，默认 1） */
  roundReviewRounds: number
  /** 完整走完一轮后是否自动保存完整学习报告（默认 true；中途退出永远不生成报告） */
  autoSaveRoundReport: boolean
  /** 随机顺序 */
  shuffle: boolean
  /** 答对后自动进入下一题 */
  autoNext: boolean
  /** 答错后立即显示答案；关闭时只提示未命中，可手动点“显示答案” */
  showAnswerOnWrong: boolean
  /** 默写模式：必须写出全部替换词（否则输入任意一个即通过） */
  recallRequireAll: boolean
  shortcuts: ShortcutMap
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'light',
  speechAccent: 'en-US',
  autoSpeak: false,
  showPhonetic: true,
  keyboardSound: true,
  fontSize: 34,
  chapterSize: 20,
  roundGroupSize: 5,
  roundReviewRounds: 1,
  autoSaveRoundReport: true,
  shuffle: false,
  autoNext: false,
  showAnswerOnWrong: true,
  recallRequireAll: false,
  shortcuts: { ...DEFAULT_SHORTCUTS },
}

export const CATEGORIES: Category[] = ['阅读', '听力', '阅读与听力']
export const FREQUENCIES: Frequency[] = ['高频', '中频', '低频', '']

export const MODE_META: Record<
  PracticeMode,
  { name: string; short: string; desc: string; icon: string }
> = {
  follow: {
    name: '跟写',
    short: '看替换词照着打',
    desc: '显示考点词、中文释义和全部替换词，照着输入任意一个替换词，用于初次熟悉拼写。',
    icon: 'follow',
  },
  dictation: {
    name: '听写',
    short: '听发音写替换词',
    desc: '播放考点词发音并隐藏单词文本（保留中文释义），根据听到的内容写出替换词。',
    icon: 'dictation',
  },
  selftest: {
    name: '自测',
    short: '只看考点词想替换词',
    desc: '只显示考点词和中文释义，隐藏所有替换词。写出任意一个被接受的替换词即算答对。',
    icon: 'selftest',
  },
  recall: {
    name: '默写',
    short: '完整默写替换词',
    desc: '显示考点词和中文释义，依次写出词库要求的高频替换词。默认写出任意一个即通过，可在设置中改为“必须全部写出”。',
    icon: 'recall',
  },
}

/** 单个替换词在默写“全部写出”模式下的作答结果 */
export interface RecallSlotResult {
  input: string
  correct: boolean
}

export interface SessionAnswer {
  wordId: string
  firstTry: boolean
  attempts: number
  /** 最近一次输入（用于结果页展示） */
  lastInput: string
  slots?: RecallSlotResult[]
}
