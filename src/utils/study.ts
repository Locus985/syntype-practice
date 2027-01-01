/**
 * 学习调度：全部为纯函数，便于单元测试与在组件外复用。
 * 复习节奏参考间隔重复思路（简化实现，不冒充 FSRS 算法）：
 *   答对升 1 级，按级别安排下次复习；答错回落 2 级并进入错词本，10 分钟后可再练。
 */
import type { DailyStat, WordEntry, WordProgress } from '@/types'

export type ProgressMap = Record<string, WordProgress>

/** 各记忆等级对应的复习间隔（毫秒）：10 分钟 → 1 天 → 2 天 → 4 天 → 7 天 → 15 天 → 30 天 */
export const REVIEW_INTERVALS_MS = [
  10 * 60 * 1000,
  24 * 60 * 60 * 1000,
  2 * 24 * 60 * 60 * 1000,
  4 * 24 * 60 * 60 * 1000,
  7 * 24 * 60 * 60 * 1000,
  15 * 24 * 60 * 60 * 1000,
  30 * 24 * 60 * 60 * 1000,
]

export const MAX_LEVEL = REVIEW_INTERVALS_MS.length - 1

/** 连续答对多少次后自动移出错词本 */
export const WRONG_BOOK_CLEAR_STREAK = 2

export function defaultProgress(wordId: string): WordProgress {
  return {
    wordId,
    seen: 0,
    correct: 0,
    wrong: 0,
    streak: 0,
    level: 0,
    wrongBook: false,
    favorite: false,
    mastered: false,
    lastResult: '',
    lastReviewedAt: 0,
    nextReviewAt: 0,
  }
}

export function getProgress(progressMap: ProgressMap, wordId: string): WordProgress {
  return progressMap[wordId] ?? defaultProgress(wordId)
}

/** 把一次作答结果写入进度（不修改入参，返回新对象） */
export function applyAnswerToProgress(
  existing: WordProgress | undefined,
  wordId: string,
  correct: boolean,
  now: number = Date.now(),
): WordProgress {
  const p: WordProgress = { ...(existing ?? defaultProgress(wordId)) }
  p.wordId = wordId
  p.seen += 1
  p.lastReviewedAt = now
  p.lastResult = correct ? 'correct' : 'wrong'
  if (correct) {
    p.correct += 1
    p.streak += 1
    p.level = Math.min(MAX_LEVEL, p.level + 1)
    p.nextReviewAt = now + REVIEW_INTERVALS_MS[p.level]
    // 连续答对后移出错词本
    if (p.wrongBook && p.streak >= WRONG_BOOK_CLEAR_STREAK) p.wrongBook = false
  } else {
    p.wrong += 1
    p.streak = 0
    p.level = Math.max(0, p.level - 2)
    p.wrongBook = true
    p.nextReviewAt = now + REVIEW_INTERVALS_MS[0]
  }
  return p
}

/** 标记 / 取消“已掌握”：标记掌握时同时移出错词本 */
export function setMastered(p: WordProgress, mastered: boolean): WordProgress {
  const next: WordProgress = { ...p, mastered }
  if (mastered) next.wrongBook = false
  return next
}

/** 本地日期键 YYYY-MM-DD */
export function dateKey(d: Date = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function updateDailyStat(
  prev: DailyStat | undefined,
  date: string,
  outcome: { correct: boolean; isNewWord: boolean },
  durationMs = 0,
): DailyStat {
  const base: DailyStat = prev
    ? { ...prev }
    : { date, answered: 0, correct: 0, wrong: 0, newWords: 0, durationMs: 0 }
  base.date = date
  base.answered += 1
  if (outcome.correct) base.correct += 1
  else base.wrong += 1
  if (outcome.isNewWord) base.newWords += 1
  base.durationMs += Math.max(0, durationMs)
  return base
}

export function addDuration(prev: DailyStat | undefined, date: string, durationMs: number): DailyStat {
  const base: DailyStat = prev
    ? { ...prev }
    : { date, answered: 0, correct: 0, wrong: 0, newWords: 0, durationMs: 0 }
  base.durationMs += Math.max(0, durationMs)
  return base
}

/** 按词库原始顺序排序（导入/创建时间升序，其次按 id） */
export function sortByLibraryOrder(words: readonly WordEntry[]): WordEntry[] {
  return words.slice().sort((a, b) => a.createdAt - b.createdAt || String(a.id).localeCompare(String(b.id)))
}

export function shuffleArray<T>(list: readonly T[], rng: () => number = Math.random): T[] {
  const arr = list.slice()
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

/**
 * 智能模式选词：
 * 1. 错词本（未掌握）优先，最久没复习的在前；
 * 2. 到期复习的词（nextReviewAt <= now）；
 * 3. 从未练过的新词（按词库顺序）；
 * 4. 已学过但尚未到期的词（按到期时间升序，用于凑满一章）。
 * 已掌握的词一律跳过。
 */
export function pickSmartQueue(
  candidates: readonly WordEntry[],
  progressMap: ProgressMap,
  size: number,
  now: number = Date.now(),
): WordEntry[] {
  const wrong: Array<{ p: WordProgress; w: WordEntry }> = []
  const due: Array<{ p: WordProgress; w: WordEntry }> = []
  const fresh: WordEntry[] = []
  const rest: Array<{ p: WordProgress; w: WordEntry }> = []

  for (const w of candidates) {
    const p = progressMap[w.id]
    if (p?.mastered) continue
    if (!p || p.seen === 0) {
      fresh.push(w)
    } else if (p.wrongBook) {
      wrong.push({ p, w })
    } else if (p.nextReviewAt <= now) {
      due.push({ p, w })
    } else {
      rest.push({ p, w })
    }
  }

  const byReviewDue = (a: { p: WordProgress }, b: { p: WordProgress }) =>
    a.p.nextReviewAt - b.p.nextReviewAt || a.p.lastReviewedAt - b.p.lastReviewedAt

  wrong.sort(byReviewDue)
  due.sort(byReviewDue)
  rest.sort(byReviewDue)

  const ordered: WordEntry[] = [
    ...wrong.map((x) => x.w),
    ...due.map((x) => x.w),
    ...fresh,
    ...rest.map((x) => x.w),
  ]

  if (size <= 0) return []
  return ordered.slice(0, size)
}

export interface ChapterInfo {
  items: WordEntry[]
  chapterCount: number
  /** 实际使用的章节下标（从 0 开始，越界时收敛到最后一章） */
  index: number
  total: number
}

/** 自由模式：把候选词按每章数量切分，取出指定章节 */
export function pickFreeChapter(
  candidates: readonly WordEntry[],
  chapterIndex: number,
  size: number,
): ChapterInfo {
  const total = candidates.length
  const per = Math.max(1, Math.floor(size) || 1)
  const chapterCount = Math.max(1, Math.ceil(total / per))
  const index = Math.min(Math.max(0, Math.floor(chapterIndex) || 0), chapterCount - 1)
  const start = index * per
  return { items: candidates.slice(start, start + per), chapterCount, index, total }
}

/**
 * 错词重新排队：把当前词插回剩余队列，尽量不紧挨着下一题（至少间隔 1 题）。
 * 队列为空时放到末尾（下一题就是它）。
 */
export function requeueWord(
  queue: readonly string[],
  wordId: string,
  rng: () => number = Math.random,
): string[] {
  const next = queue.filter((id) => id !== wordId)
  if (next.length === 0) return [wordId]
  const pos = 1 + Math.floor(rng() * next.length) // [1, next.length]
  next.splice(pos, 0, wordId)
  return next
}

/** 根据记忆等级给出“下次复习时间”的人话描述 */
export function describeNextReview(nextReviewAt: number, now: number = Date.now()): string {
  if (!nextReviewAt) return '—'
  const diff = nextReviewAt - now
  if (diff <= 0) return '现在可复习'
  const minutes = Math.round(diff / 60000)
  if (minutes < 60) return `${minutes} 分钟后`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} 小时后`
  return `${Math.round(hours / 24)} 天后`
}

/** 把毫秒格式化为 m:ss 或 h:mm:ss */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(h > 0 ? 2 : 1, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}
