/**
 * 一轮学习的「未完成草稿」与「完整学习报告」纯逻辑：
 * - 中途退出只保存草稿（RoundDraft），不生成、不结算完整报告；
 * - 只有所有环节（跟写、默写、听写 + 全部复习遍数）全部走完，才允许生成完整报告（StudyReport）。
 */
import {
  ANY_REP,
  ROUND_STAGE_META,
  buildStagePlan,
  normalizeReviewRounds,
  summarizeRound,
  type RoundItem,
  type RoundPromptStyle,
  type RoundStage,
  type RoundStageStat,
} from '@/utils/round'

export interface RoundWordSnapshot {
  id: string
  word: string
  meaning: string
  replacements: string[]
}

export type DraftPhase = 'answer' | 'feedback' | 'stage-done'

/** 中途退出 / 刷新后可恢复的一轮学习草稿 */
export interface RoundDraft {
  version: 1
  roundId: string
  plan: 'smart' | 'free'
  dict: string
  category: string
  freq: string
  chapterIndex: number
  chapterCount: number
  reviewRounds: number
  wordIds: string[]
  reps: Record<string, string[]>
  stageIndex: number
  reviewPass: number
  stageItems: RoundItem[]
  stageQueue: RoundItem[]
  currentKey: string | null
  currentId: string | null
  currentRepIdx: number
  currentStyle: RoundPromptStyle
  currentIsRetry: boolean
  phase: DraftPhase
  /** 已累计的活跃练习毫秒数（不含退出/关页面后的离线时间） */
  elapsedMs: number
  /** 当前环节已累计的活跃毫秒数 */
  stageElapsedMs: number
  stageFirst: Record<string, boolean>
  stageAttempts: Record<string, number>
  stageSkipped: Record<string, boolean>
  stageHitRep: Record<string, number>
  reviewPos: number
  retryStyles: Record<string, RoundPromptStyle>
  reviewTotal: number
  stages: RoundStageStat[]
  wrongIds: string[]
  skippedIds: string[]
  input: string
  revealed: boolean
  fb: {
    input: string
    correct: boolean
    matched: string | null
    viaShowAnswer: boolean
  }
  updatedAt: number
}

/** 只有完整走完一轮且进入结果页，才允许生成完整学习报告 */
export function canGenerateStudyReport(args: {
  completedAll: boolean
  phase: string
  stagesCount: number
  reviewRounds: number
}): boolean {
  return (
    args.completedAll === true &&
    args.phase === 'result' &&
    args.stagesCount === buildStagePlan(args.reviewRounds).length
  )
}

export interface StudyReport {
  id: string
  roundId: string
  /** 完成时间戳 */
  createdAt: number
  /** 各环节用时之和（毫秒，不含中途离开的时间） */
  durationMs: number
  plan: 'smart' | 'free'
  /** 练习范围说明（词典名、模式、分类等快照） */
  scopeLabel: string
  chapterIndex: number
  chapterCount: number
  reviewRounds: number
  stageLabels: string[]
  wordIds: string[]
  /** 本轮考点词快照（之后词库改动/删除也能查看报告原文） */
  words: RoundWordSnapshot[]
  wrongWordIds: string[]
  skippedWordIds: string[]
  stages: RoundStageStat[]
}

export const MAX_SAVED_REPORTS = 200

const DRAFT_PHASES: DraftPhase[] = ['answer', 'feedback', 'stage-done']
const STAGE_KEYS: RoundStage[] = ['follow', 'recall', 'dictation', 'review']

function nonNeg(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function intAtLeast(v: unknown, min: number, fallback = min): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.round(n))
}

function strArr(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : []
}

function boolMap(v: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  if (v && typeof v === 'object') {
    for (const [k, val] of Object.entries(v)) if (typeof val === 'boolean') out[k] = val
  }
  return out
}

function numMap(v: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (v && typeof v === 'object') {
    for (const [k, val] of Object.entries(v)) {
      if (typeof val === 'number' && Number.isFinite(val)) out[k] = val
    }
  }
  return out
}

function sanitizeItem(v: unknown): RoundItem | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.key !== 'string' || !o.key || typeof o.wordId !== 'string' || !o.wordId) return null
  const repIdx = typeof o.repIdx === 'number' && Number.isFinite(o.repIdx) ? Math.round(o.repIdx) : ANY_REP
  return { key: o.key, wordId: o.wordId, repIdx }
}

function sanitizeItemList(v: unknown): RoundItem[] {
  if (!Array.isArray(v)) return []
  return v.map(sanitizeItem).filter((x): x is RoundItem => x !== null)
}

function sanitizePromptStyle(v: unknown): RoundPromptStyle {
  return v === 'recall' || v === 'dictation' ? v : 'follow'
}

function sanitizeStageStat(v: unknown): RoundStageStat | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (!STAGE_KEYS.includes(o.stage as RoundStage)) return null
  return {
    stage: o.stage as RoundStage,
    label: typeof o.label === 'string' ? o.label : undefined,
    pass: typeof o.pass === 'number' && Number.isFinite(o.pass) ? o.pass : undefined,
    total: intAtLeast(o.total, 0, 0),
    firstCorrect: intAtLeast(o.firstCorrect, 0, 0),
    firstWrong: intAtLeast(o.firstWrong, 0, 0),
    skipped: intAtLeast(o.skipped, 0, 0),
    attempts: intAtLeast(o.attempts, 0, 0),
    durationMs: nonNeg(o.durationMs),
  }
}

function sanitizeStageStats(v: unknown): RoundStageStat[] {
  return Array.isArray(v) ? v.map(sanitizeStageStat).filter((x): x is RoundStageStat => x !== null) : []
}

function sanitizeSnapshots(v: unknown): RoundWordSnapshot[] {
  if (!Array.isArray(v)) return []
  const out: RoundWordSnapshot[] = []
  for (const raw of v) {
    if (!raw || typeof raw !== 'object') continue
    const o = raw as Record<string, unknown>
    if (typeof o.id !== 'string' || !o.id || typeof o.word !== 'string' || !o.word) continue
    out.push({
      id: o.id,
      word: o.word,
      meaning: typeof o.meaning === 'string' ? o.meaning : '',
      replacements: Array.isArray(o.replacements) ? o.replacements.map((x) => String(x)).filter(Boolean) : [],
    })
  }
  return out
}

/**
 * 校验并规范化未完成草稿。数据不完整或自相矛盾（例如环节进度对不上）时返回 null，绝不恢复半截坏数据。
 */
export function validateRoundDraft(raw: unknown): RoundDraft | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (o.version !== 1 || typeof o.roundId !== 'string' || !o.roundId) return null
  if (!DRAFT_PHASES.includes(o.phase as DraftPhase)) return null
  const phase = o.phase as DraftPhase
  const reviewRounds = normalizeReviewRounds(o.reviewRounds, 1)
  const planItems = buildStagePlan(reviewRounds)
  const stageIndex = intAtLeast(o.stageIndex, 0, -1)
  if (stageIndex < 0 || stageIndex >= planItems.length) return null
  if (phase === 'stage-done' && stageIndex >= planItems.length - 1) return null

  const stages = sanitizeStageStats(o.stages)
  const expectedStages = phase === 'stage-done' ? stageIndex + 1 : stageIndex
  if (stages.length !== expectedStages) return null

  const wordIds = strArr(o.wordIds)
  const stageItems = sanitizeItemList(o.stageItems)
  if (!wordIds.length || !stageItems.length) return null

  const itemByKey = new Map(stageItems.map((it) => [it.key, it]))
  const stageQueue = sanitizeItemList(o.stageQueue).filter((it) => itemByKey.has(it.key))

  let currentKey: string | null = typeof o.currentKey === 'string' ? o.currentKey : null
  let currentId: string | null = typeof o.currentId === 'string' ? o.currentId : null
  let currentRepIdx = intAtLeast(o.currentRepIdx, -1, ANY_REP)
  if (phase !== 'stage-done') {
    const cur = currentKey ? itemByKey.get(currentKey) : undefined
    if (!cur) return null
    currentId = cur.wordId
    currentRepIdx = cur.repIdx
  } else {
    currentKey = null
    currentId = null
    currentRepIdx = ANY_REP
  }

  const reps: Record<string, string[]> = {}
  if (o.reps && typeof o.reps === 'object') {
    for (const id of wordIds) {
      const list = (o.reps as Record<string, unknown>)[id]
      reps[id] = Array.isArray(list) ? list.map((x) => String(x)).filter(Boolean) : []
    }
  }

  const retryStyles: Record<string, RoundPromptStyle> = {}
  if (o.retryStyles && typeof o.retryStyles === 'object') {
    for (const [k, v] of Object.entries(o.retryStyles)) {
      if (v === 'follow' || v === 'recall' || v === 'dictation') retryStyles[k] = v
    }
  }

  const fbRaw = (o.fb && typeof o.fb === 'object' ? o.fb : {}) as Record<string, unknown>

  return {
    version: 1,
    roundId: o.roundId,
    plan: o.plan === 'free' ? 'free' : 'smart',
    dict: typeof o.dict === 'string' ? o.dict : '',
    category: typeof o.category === 'string' ? o.category : '',
    freq: typeof o.freq === 'string' ? o.freq : '',
    chapterIndex: intAtLeast(o.chapterIndex, 0, 0),
    chapterCount: intAtLeast(o.chapterCount, 1, 1),
    reviewRounds,
    wordIds,
    reps,
    stageIndex,
    reviewPass: planItems[stageIndex].stage === 'review' ? planItems[stageIndex].pass : 0,
    stageItems,
    stageQueue,
    currentKey,
    currentId,
    currentRepIdx,
    currentStyle: sanitizePromptStyle(o.currentStyle),
    currentIsRetry: !!o.currentIsRetry,
    phase,
    elapsedMs: nonNeg(o.elapsedMs),
    stageElapsedMs: nonNeg(o.stageElapsedMs),
    stageFirst: boolMap(o.stageFirst),
    stageAttempts: numMap(o.stageAttempts),
    stageSkipped: boolMap(o.stageSkipped),
    stageHitRep: numMap(o.stageHitRep),
    reviewPos: intAtLeast(o.reviewPos, 0, 0),
    retryStyles,
    reviewTotal: intAtLeast(o.reviewTotal, stageItems.length, stageItems.length),
    stages,
    wrongIds: strArr(o.wrongIds),
    skippedIds: strArr(o.skippedIds),
    input: typeof o.input === 'string' ? o.input : '',
    revealed: !!o.revealed,
    fb: {
      input: typeof fbRaw.input === 'string' ? fbRaw.input : '',
      correct: !!fbRaw.correct,
      matched: typeof fbRaw.matched === 'string' ? fbRaw.matched : null,
      viaShowAnswer: !!fbRaw.viaShowAnswer,
    },
    updatedAt: nonNeg(o.updatedAt) || Date.now(),
  }
}

/** 首页「接着上次学习」卡片用的进度摘要 */
export function summarizeDraft(draft: RoundDraft): {
  stageLabel: string
  stageIndex: number
  stageCount: number
  stageDoneCount: number
  stageTotal: number
  completedStages: number
  overallPct: number
  wordCount: number
  reviewRounds: number
  elapsedMs: number
  updatedAt: number
} {
  const plan = buildStagePlan(draft.reviewRounds)
  const stageTotal = draft.stageItems.length
  const stageDoneCount = draft.stageItems.filter(
    (it) => draft.stageFirst[it.key] !== undefined || draft.stageSkipped[it.key],
  ).length
  const ratio = draft.phase === 'stage-done' ? 1 : stageTotal > 0 ? stageDoneCount / stageTotal : 0
  const completedStages = draft.stages.length
  const overallPct = plan.length > 0 ? Math.min(99, Math.round(((completedStages + ratio) / plan.length) * 100)) : 0
  return {
    stageLabel: plan[draft.stageIndex]?.label ?? '',
    stageIndex: draft.stageIndex,
    stageCount: plan.length,
    stageDoneCount: draft.phase === 'stage-done' ? stageTotal : stageDoneCount,
    stageTotal,
    completedStages,
    overallPct,
    wordCount: draft.wordIds.length,
    reviewRounds: draft.reviewRounds,
    elapsedMs: draft.elapsedMs,
    updatedAt: draft.updatedAt,
  }
}

/** 直接访问 /round 时判断当前 URL 范围是否对应同一份草稿（对应则自动接着学） */
export function scopeMatchesDraft(
  q: { plan: 'smart' | 'free'; dict: string; category: string; freq: string; chapter: number; review: number | null },
  draft: RoundDraft,
): boolean {
  if (q.plan !== draft.plan) return false
  if (q.dict !== draft.dict || q.category !== draft.category || q.freq !== draft.freq) return false
  if (draft.plan === 'free' && q.chapter !== draft.chapterIndex) return false
  if (q.review !== null && q.review !== draft.reviewRounds) return false
  return true
}

/** 生成一份完整报告（调用前须确保 canGenerateStudyReport 为 true） */
export function buildStudyReport(input: {
  id: string
  roundId: string
  plan: 'smart' | 'free'
  scopeLabel: string
  chapterIndex: number
  chapterCount: number
  reviewRounds: number
  words: RoundWordSnapshot[]
  stages: RoundStageStat[]
  wrongWordIds: string[]
  skippedWordIds: string[]
  createdAt?: number
}): StudyReport {
  const reviewRounds = normalizeReviewRounds(input.reviewRounds, 1)
  return {
    id: input.id,
    roundId: input.roundId,
    createdAt: input.createdAt ?? Date.now(),
    durationMs: summarizeRound(input.stages).durationMs,
    plan: input.plan,
    scopeLabel: input.scopeLabel,
    chapterIndex: input.chapterIndex,
    chapterCount: Math.max(1, input.chapterCount),
    reviewRounds,
    stageLabels: buildStagePlan(reviewRounds).map((p) => p.label),
    wordIds: input.words.map((w) => w.id),
    words: input.words,
    wrongWordIds: input.wrongWordIds,
    skippedWordIds: input.skippedWordIds,
    stages: input.stages,
  }
}

/** 校验已保存报告：必须是环节数齐全的完整报告 */
export function validateStudyReport(raw: unknown): StudyReport | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (typeof o.id !== 'string' || !o.id || typeof o.roundId !== 'string' || !o.roundId) return null
  const reviewRounds = normalizeReviewRounds(o.reviewRounds, 1)
  const stages = sanitizeStageStats(o.stages)
  if (!canGenerateStudyReport({ completedAll: true, phase: 'result', stagesCount: stages.length, reviewRounds })) {
    return null
  }
  const stagePlan = buildStagePlan(reviewRounds)
  const words = sanitizeSnapshots(o.words)
  const stageLabels = Array.isArray(o.stageLabels)
    ? o.stageLabels.filter((x): x is string => typeof x === 'string')
    : []
  return {
    id: o.id,
    roundId: o.roundId,
    createdAt: nonNeg(o.createdAt) || Date.now(),
    durationMs: nonNeg(o.durationMs) || summarizeRound(stages).durationMs,
    plan: o.plan === 'free' ? 'free' : 'smart',
    scopeLabel: typeof o.scopeLabel === 'string' ? o.scopeLabel : '',
    chapterIndex: intAtLeast(o.chapterIndex, 0, 0),
    chapterCount: intAtLeast(o.chapterCount, 1, 1),
    reviewRounds,
    stageLabels: stageLabels.length === stagePlan.length ? stageLabels : stagePlan.map((p) => p.label),
    wordIds: words.map((w) => w.id),
    words,
    wrongWordIds: strArr(o.wrongWordIds),
    skippedWordIds: strArr(o.skippedWordIds),
    stages,
  }
}

export function stageMetaName(stage: RoundStage): string {
  return ROUND_STAGE_META[stage]?.name ?? stage
}
