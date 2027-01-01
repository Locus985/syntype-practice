/**
 * 「一轮学习」的纯逻辑：
 * 一个板块接一个板块地过同一批考点词 —— 跟写 → 默写 → 听写 → 复习。
 * 参考 TypeWords 的拼写单词流程：屏幕中央一次只放一个词、右侧列出本轮词表、底部显示进度与当前板块。
 *
 * 分组规则（同一个考点词的替换词放在一起记）：
 * - 一轮的「范围」是一批考点词，每个考点词带一组替换词；
 * - 跟写 / 听写 / 复习：把每个考点词的替换词按词库顺序逐个出题，同一考点词的替换词连续排在一起；
 * - 默写：默认每个考点词出一道题（写出任意一个替换词即通过）；
 *   开启“必须写出全部替换词”后，改为按顺序逐个替换词出题、精确判定；
 * - 复习：覆盖本轮全部替换词题目，跟写 / 默写 / 听写三种提示轮流出题，
 *   前面板块出过错的考点词整组排最前，答错当场重练。
 *
 * 原地键入：
 * - liveTypingCells / feedbackTypingCells 给出「直接在单词上写」时每一格显示什么、什么颜色。
 */
import type { WordEntry } from '@/types'
import { normalizeAnswer } from '@/utils/text'
import { shuffleArray } from '@/utils/study'

/** 一轮学习的四个板块，顺序固定 */
export type RoundStage = 'follow' | 'recall' | 'dictation' | 'review'

/** 单个题目实际使用的提示方式（复习板块会在三种里轮换） */
export type RoundPromptStyle = 'follow' | 'recall' | 'dictation'

export const ROUND_STAGES: RoundStage[] = ['follow', 'recall', 'dictation', 'review']

export const ROUND_STAGE_META: Record<
  RoundStage,
  { name: string; short: string; desc: string; tip: string; icon: string }
> = {
  follow: {
    name: '跟写',
    short: '照着写替换词',
    desc: '同一个考点词的替换词一组，逐个原样摆在屏幕中央，你直接在字母上照着敲：打对的字母原地变绿，打错的变红。',
    tip: '跟写板块答错的替换词不在这里重来，它所在的考点词会排进最后的「复习」板块优先重考。',
    icon: 'pencil',
  },
  recall: {
    name: '默写',
    short: '看考点词写替换词',
    desc: '只给考点词和中文释义，隐藏全部替换词，直接在考点词下方写出任意一个被词库接受的替换词（设置里开启“必须写出全部替换词”后，按顺序逐个写）。',
    tip: '默写板块每个考点词只过一遍，答错或跳过的考点词会排进最后的「复习」板块优先重考。',
    icon: 'edit',
  },
  dictation: {
    name: '听写',
    short: '听发音写替换词',
    desc: '同一个考点词的替换词一组，逐个播放发音、把词藏起来，你在原位置听写出这个词（考点词和释义保留在屏幕上帮你定位）。',
    tip: '听不清可以点喇叭重播，重播不影响判分；答错的替换词所在的考点词会排进「复习」板块。',
    icon: 'speaker',
  },
  review: {
    name: '复习',
    short: '三种提示混合再考',
    desc: '覆盖本轮全部替换词：跟写、默写、听写三种提示轮流出题，前面板块答错或跳过的考点词整组排在最前面，答错当场重练直到写对。',
    tip: '复习板块答错的题会重新排队，直到写对或你主动结束本轮。',
    icon: 'refresh',
  },
}

/**
 * 本轮里给某个词指定的「跟写 / 听写目标替换词」（单模式旧逻辑保留）。
 * 按这个词已经作答过的次数在替换词列表里轮换；没有替换词时返回空串。
 */
export function roundTarget(entry: Pick<WordEntry, 'replacements'>, seen: number): string {
  const list = entry.replacements ?? []
  if (!list.length) return ''
  const n = Math.abs(Math.trunc(Number(seen) || 0))
  return list[n % list.length]
}

/** 精确判定（跟写、听写、默写全部）：归一化后必须与目标词完全一致 */
export function judgeExact(input: string, target: string): { correct: boolean; matched: string | null } {
  const a = normalizeAnswer(input)
  const b = normalizeAnswer(target)
  if (!a || !b || a !== b) return { correct: false, matched: null }
  return { correct: true, matched: target }
}

// ---------------------------------------------------------------------------
// 题目：按「考点词 + 第几个替换词」出题，同一考点词的替换词连续排在一起
// ---------------------------------------------------------------------------

/** 默写“任意一个即可”时 repIdx 的取值 */
export const ANY_REP = -1

export interface RoundItem {
  /** 题目唯一标识：指定替换词为 `${wordId}#${repIdx}`，默写“任意一个”为 `${wordId}#any` */
  key: string
  wordId: string
  /** >= 0 指定某一个替换词；ANY_REP(-1) 表示默写“写出任意一个即可” */
  repIdx: number
}

export function repItemKey(wordId: string, repIdx: number): string {
  return `${wordId}#${repIdx}`
}

/**
 * 把一批考点词展开成「替换词题目」：每个考点词的替换词按词库顺序连续排列。
 * 没有替换词的考点词不产生题目。
 */
export function expandRepItems(
  wordIds: readonly string[],
  replacementsOf: (id: string) => readonly string[] | undefined,
): RoundItem[] {
  const out: RoundItem[] = []
  for (const wordId of wordIds) {
    const reps = replacementsOf(wordId) ?? []
    for (let i = 0; i < reps.length; i++) {
      out.push({ key: repItemKey(wordId, i), wordId, repIdx: i })
    }
  }
  return out
}

export interface StageItemsOptions {
  /** 本轮考点词（按顺序） */
  wordIds: readonly string[]
  /** 取某个考点词的替换词列表 */
  replacementsOf: (id: string) => readonly string[] | undefined
  /** 默写必须写出全部替换词：默写板块也逐个替换词出题、精确判定 */
  recallAll?: boolean
  /** 复习板块的考点词顺序（出过错的在前）；不传就是 wordIds 原顺序 */
  reviewWordIds?: readonly string[]
  /** 是否打乱考点词组之间的顺序（组内替换词顺序永远保持） */
  shuffle?: boolean
  rng?: () => number
}

/**
 * 某个板块的完整题目列表（固定顺序）。
 * - follow / dictation：每个考点词的全部替换词，组内连续；
 * - recall：recallAll=false → 每个考点词一题（任意一个）；recallAll=true → 每个替换词一题；
 * - review：reviewWordIds 顺序下每个考点词的全部替换词。
 */
export function buildStageItems(stage: RoundStage, o: StageItemsOptions): RoundItem[] {
  const wordIds = Array.from(new Set(o.wordIds))
  const ordered = o.shuffle ? shuffleArray(wordIds, o.rng ?? Math.random) : wordIds
  if (stage === 'recall' && !o.recallAll) {
    return ordered.map((wordId) => ({ key: repItemKey(wordId, ANY_REP), wordId, repIdx: ANY_REP }))
  }
  if (stage === 'review') {
    return expandRepItems(o.reviewWordIds ?? ordered, o.replacementsOf)
  }
  return expandRepItems(ordered, o.replacementsOf)
}

/** 复习板块答错后，把这道题重新排进队列：至少隔一题再出现 */
export function requeueItem(
  queue: readonly RoundItem[],
  item: RoundItem,
  rng: () => number = Math.random,
): RoundItem[] {
  const next = queue.filter((x) => x.key !== item.key)
  if (next.length === 0) return [item]
  const pos = 1 + Math.floor(rng() * next.length)
  next.splice(pos, 0, item)
  return next
}

/** 一个板块的结算：按题目 key 统计首次对错、跳过、作答次数 */
export function summarizeStage(args: {
  stage: RoundStage
  items: readonly RoundItem[]
  first: Record<string, boolean | undefined>
  skipped: Record<string, boolean | undefined>
  attempts: Record<string, number | undefined>
  durationMs: number
  label?: string
  pass?: number
}): RoundStageStat {
  let firstCorrect = 0
  let firstWrong = 0
  let skipped = 0
  let attempts = 0
  for (const it of args.items) {
    const v = args.first[it.key]
    if (v === true) firstCorrect += 1
    else if (v === false) firstWrong += 1
    else if (args.skipped[it.key]) skipped += 1
    attempts += args.attempts[it.key] ?? 0
  }
  return {
    stage: args.stage,
    label: args.label,
    pass: args.pass,
    total: args.items.length,
    firstCorrect,
    firstWrong,
    skipped,
    attempts,
    durationMs: Math.max(0, args.durationMs),
  }
}

// ---------------------------------------------------------------------------
// 原地键入：直接在单词上写，每一格显示什么、什么颜色
// ---------------------------------------------------------------------------

/** 原地键入的三种显示方式 */
export type TypingMode =
  /** 单词原样显示（灰），打对的字母原地变绿、打错的变红（跟写） */
  | 'ghost'
  /** 单词藏起来，每个字母显示成一条下划线占位，打出来的字母盖在占位上（听写 / 默写全部） */
  | 'blank'
  /** 不显示答案长度，只给一条书写线，打出来的字直接写在线上（默写任意一个） */
  | 'free'

export type TypingCellState = 'ok' | 'bad' | 'pending' | 'typed'

export interface TypingCell {
  /** 这一格显示的字符（空格格显示空白） */
  ch: string
  state: TypingCellState
  /** 这一格代表空格：渲染成带底线的空档 */
  gap?: boolean
  /** 多打出来的字符（超出答案长度） */
  extra?: boolean
}

/** 默写“任意一个”时，空书写线的占位下划线数量 */
export const FREE_PAD = 10

/** 作答中：输入每个字符即时上色 */
export function liveTypingCells(target: string, input: string, mode: TypingMode): TypingCell[] {
  const typed = Array.from(String(input ?? ''))
  if (mode === 'free') {
    const cells: TypingCell[] = typed.map((ch) => ({ ch, state: 'typed' as const, gap: ch === ' ' }))
    for (let i = cells.length; i < FREE_PAD; i++) cells.push({ ch: '_', state: 'pending' })
    return cells
  }
  const t = Array.from(target ?? '')
  const cells: TypingCell[] = []
  for (let i = 0; i < t.length; i++) {
    const tc = t[i]
    const isGap = tc === ' '
    if (i < typed.length) {
      const vc = typed[i]
      const ok = vc.toLowerCase() === tc.toLowerCase()
      if (isGap) cells.push({ ch: ' ', state: ok ? 'ok' : 'bad', gap: true })
      else if (vc === ' ') cells.push({ ch: ' ', state: 'bad', gap: true })
      else cells.push({ ch: vc, state: ok ? 'ok' : 'bad' })
    } else if (isGap) {
      cells.push({ ch: ' ', state: 'pending', gap: true })
    } else {
      cells.push({ ch: mode === 'ghost' ? tc : '_', state: 'pending' })
    }
  }
  for (let i = t.length; i < typed.length; i++) {
    const vc = typed[i]
    cells.push({ ch: vc === ' ' ? ' ' : vc, state: 'bad', extra: true, gap: vc === ' ' })
  }
  return cells
}

/**
 * 提交后：目标词和你的输入叠在同一行上。
 * - revealed=false（隐藏答案的题答错、且设置里关了“答错后立即显示答案”）：不揭晓正确字母，只把你打的字标红/绿；
 * - revealed=true：按目标词逐格显示，打对绿、打错的位置红；多打的字母追加在末尾标红。
 */
export function feedbackTypingCells(
  target: string,
  input: string,
  mode: TypingMode,
  opts: { revealed: boolean; correct: boolean },
): TypingCell[] {
  const typed = Array.from(String(input ?? ''))
  if (mode === 'free') {
    const cells: TypingCell[] = typed.map((ch) => ({
      ch,
      state: opts.correct ? ('ok' as const) : ('bad' as const),
      gap: ch === ' ',
    }))
    if (!cells.length) {
      for (let i = 0; i < FREE_PAD; i++) cells.push({ ch: '_', state: 'pending' })
    }
    return cells
  }
  const t = Array.from(target ?? '')
  const cells: TypingCell[] = []
  for (let i = 0; i < t.length; i++) {
    const tc = t[i]
    const isGap = tc === ' '
    if (i < typed.length) {
      const vc = typed[i]
      const ok = vc.toLowerCase() === tc.toLowerCase()
      if (opts.revealed) {
        cells.push({ ch: tc, state: ok ? 'ok' : 'bad', gap: isGap })
      } else if (isGap) {
        cells.push({ ch: ' ', state: ok ? 'ok' : 'bad', gap: true })
      } else if (vc === ' ') {
        cells.push({ ch: ' ', state: 'bad', gap: true })
      } else {
        cells.push({ ch: vc, state: ok ? 'ok' : 'bad' })
      }
    } else if (!opts.revealed) {
      cells.push(isGap ? { ch: ' ', state: 'pending', gap: true } : { ch: '_', state: 'pending' })
    } else if (isGap) {
      cells.push({ ch: ' ', state: 'pending', gap: true })
    } else {
      cells.push({ ch: tc, state: 'pending' })
    }
  }
  for (let i = t.length; i < typed.length; i++) {
    const vc = typed[i]
    cells.push({ ch: vc === ' ' ? ' ' : vc, state: 'bad', extra: true, gap: vc === ' ' })
  }
  return cells
}

/** 复习板块的三种提示方式，按位次循环 */
export const REVIEW_STYLES: RoundPromptStyle[] = ['follow', 'recall', 'dictation']

/** 复习板块第 index 题（从 0 起，含重练题）用哪种提示方式；offset 可整体错开起点 */
export function reviewStyleFor(index: number, offset = 0): RoundPromptStyle {
  const len = REVIEW_STYLES.length
  const i = ((Math.trunc(index + offset) % len) + len) % len
  return REVIEW_STYLES[i]
}

/**
 * 复习板块的出题顺序：前面板块答错或跳过的词优先（按传入顺序去重），
 * 其余本轮词按原顺序补在后面。所有返回的词都在 allIds 内。
 */
export function buildReviewQueue(allIds: readonly string[], priorityIds: readonly string[]): string[] {
  const valid = new Set(allIds)
  const seen = new Set<string>()
  const out: string[] = []
  for (const id of priorityIds) {
    if (valid.has(id) && !seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  for (const id of allIds) {
    if (!seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  return out
}

/** 一个板块开始时的出题队列：按词库顺序，或按设置打乱 */
export function buildStageQueue(
  allIds: readonly string[],
  shuffle: boolean,
  rng: () => number = Math.random,
): string[] {
  const base = Array.from(new Set(allIds))
  return shuffle ? shuffleArray(base, rng) : base
}

/** 实时逐字对照：用于跟写时把已经打对的字母染绿、打错的染红、还没打到的保持灰色 */
export interface TypedChar {
  ch: string
  state: 'ok' | 'bad' | 'pending'
}

export function typedFeedback(target: string, input: string): TypedChar[] {
  const t = Array.from(target)
  const v = Array.from(String(input ?? '')).map((c) => c.toLowerCase())
  return t.map((ch, i) => {
    if (i >= v.length) return { ch, state: 'pending' as const }
    return { ch, state: v[i] === ch.toLowerCase() ? ('ok' as const) : ('bad' as const) }
  })
}

/** 单个板块的结算数据 */
export interface RoundStageStat {
  stage: RoundStage
  /** 展示名（如「复习第1遍」）；旧数据缺省时退回 ROUND_STAGE_META[stage].name */
  label?: string
  /** 第几遍（复习多遍时区分 1/2/…；正篇为 1） */
  pass?: number
  /** 本板块覆盖的词数 */
  total: number
  /** 本板块内首次作答就命中的词数 */
  firstCorrect: number
  /** 本板块内首次作答未命中的词数 */
  firstWrong: number
  /** 本板块内始终没作答（跳过后没再回来）的词数 */
  skipped: number
  /** 本板块总作答次数（含答错重练） */
  attempts: number
  durationMs: number
}

/** 把各板块结算汇总成本轮总账 */
export function summarizeRound(stats: readonly RoundStageStat[]): {
  total: number
  firstCorrect: number
  firstWrong: number
  skipped: number
  attempts: number
  durationMs: number
  accuracy: number
} {
  const total = stats.reduce((a, s) => a + s.total, 0)
  const firstCorrect = stats.reduce((a, s) => a + s.firstCorrect, 0)
  const firstWrong = stats.reduce((a, s) => a + s.firstWrong, 0)
  const skipped = stats.reduce((a, s) => a + s.skipped, 0)
  const attempts = stats.reduce((a, s) => a + s.attempts, 0)
  const durationMs = stats.reduce((a, s) => a + s.durationMs, 0)
  const answered = firstCorrect + firstWrong
  return {
    total,
    firstCorrect,
    firstWrong,
    skipped,
    attempts,
    durationMs,
    accuracy: answered > 0 ? firstCorrect / answered : 0,
  }
}

/**
 * 按空格时该不该提交（而不是把空格打进去）：
 * - 输入为空 / 只有空格 → 不提交；
 * - 当前输入末尾接上一个空格后，仍是某个可接受答案的前缀、且后面还有单词没打（例如在 lead to 里刚打完 lead）→ 不提交，正常输入空格；
 * - 其余情况（比如 ease 已打完整，或短语的最后一个词也打完了）→ 返回 true，执行提交。
 */
export function shouldSubmitOnSpace(input: string, candidates: readonly string[]): boolean {
  const typed = input.trimEnd()
  if (!typed.trim()) return false
  const prefix = (typed + ' ').replace(/\s+/g, ' ').toLowerCase()
  for (const raw of candidates) {
    const c = raw.trim().replace(/\s+/g, ' ').toLowerCase()
    if (c.length > prefix.length && c.startsWith(prefix)) return false
  }
  return true
}

/** 下一板块（已经是最后一个板块时返回 null） */
export function nextStageOf(stage: RoundStage): RoundStage | null {
  const i = ROUND_STAGES.indexOf(stage)
  if (i < 0 || i >= ROUND_STAGES.length - 1) return null
  return ROUND_STAGES[i + 1]
}

/** 复习倍数合法范围：0 ~ 10（0 表示学完正篇后不安排整批复习） */
export const MAX_REVIEW_ROUNDS = 10

/** 复习倍数兜底：非数字按 fallback 处理，四舍五入并限制在 0~10 */
export function normalizeReviewRounds(value: unknown, fallback = 1): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(0, Math.min(MAX_REVIEW_ROUNDS, Math.round(n)))
}

/** 一轮学习中的一个环节（复习多遍时每遍是独立环节、独立结算） */
export interface StagePlanItem {
  stage: RoundStage
  /** 第几遍：正篇恒为 1；复习从 1 到 reviewRounds */
  pass: number
  /** 展示名：只复习 1 遍时仍叫「复习」，多遍时叫「复习第1遍」「复习第2遍」… */
  label: string
}

/**
 * 生成一轮学习的环节顺序：
 * 跟写 → 默写 → 听写（正篇学 1 遍）→ 整批复习第 1 遍 → … → 整批复习第 N 遍。
 * reviewRounds = 1 时就是原来的四板块；0 时不安排复习环节。
 */
export function buildStagePlan(reviewRounds: unknown): StagePlanItem[] {
  const r = normalizeReviewRounds(reviewRounds, 1)
  const base: StagePlanItem[] = [
    { stage: 'follow', pass: 1, label: ROUND_STAGE_META.follow.name },
    { stage: 'recall', pass: 1, label: ROUND_STAGE_META.recall.name },
    { stage: 'dictation', pass: 1, label: ROUND_STAGE_META.dictation.name },
  ]
  const reviews: StagePlanItem[] = []
  for (let p = 1; p <= r; p++) {
    reviews.push({ stage: 'review', pass: p, label: r === 1 ? '复习' : `复习第${p}遍` })
  }
  return [...base, ...reviews]
}
