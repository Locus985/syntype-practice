<script setup lang="ts">
/**
 * 一轮学习（TypeWords 式「拼写单词」流程）：
 * 同一批词依次经过四个板块 —— 跟写 → 默写 → 听写 → 复习。
 * 屏幕中央一次只放一个词；右侧是本轮词表；底部是当前板块与进度。
 * 练的对象始终是「替换词」，不是考点词本身。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import {
  addAcceptedAnswer,
  appState,
  clearRoundDraft,
  progressOf,
  pushToast,
  recordAnswer,
  saveRoundDraft,
  saveRoundReport,
  setWordMastered,
  toggleFavorite,
  wordMap,
} from '@/stores/app'
import { uid } from '@/utils/id'
import {
  buildStudyReport,
  canGenerateStudyReport,
  scopeMatchesDraft,
  validateRoundDraft,
  type DraftPhase,
  type RoundDraft,
  type StudyReport,
} from '@/utils/roundReport'
import type { WordEntry } from '@/types'
import { buildHint, getAcceptedList, judgeAnswer, normalizeAnswer } from '@/utils/text'
import {
  ANY_REP,
  ROUND_STAGE_META,
  buildReviewQueue,
  buildStageItems,
  buildStagePlan,
  feedbackTypingCells,
  judgeExact,
  liveTypingCells,
  normalizeReviewRounds,
  repItemKey,
  requeueItem,
  reviewStyleFor,
  shouldSubmitOnSpace,
  summarizeRound,
  summarizeStage,
  type RoundItem,
  type RoundPromptStyle,
  type StagePlanItem,
  type RoundStageStat,
  type TypingCell,
  type TypingMode,
} from '@/utils/round'
import { formatDuration, pickFreeChapter, pickSmartQueue, sortByLibraryOrder } from '@/utils/study'
import { playCorrectSound, playFinishSound, playKeySound, playWrongSound } from '@/utils/sound'
import { cancelSpeech, isSpeechSupported, speakText } from '@/utils/speech'

const route = useRoute()
const router = useRouter()

type Phase = 'loading' | 'empty' | 'answer' | 'feedback' | 'stage-done' | 'result'
type Plan = 'smart' | 'free'

interface SavedQuery {
  plan: Plan
  dict: string
  category: string
  freq: string
  chapter: number
  /** URL 指定的复习倍数；null 表示用设置里的默认值 */
  review: number | null
}

interface RoundState {
  /** 本轮唯一标识：刷新或重新进入时用来匹配未完成的草稿 */
  roundId: string
  plan: Plan
  chapterIndex: number
  chapterCount: number
  /** 本轮全部考点词 id（按出题顺序，固定不变；同一考点词的替换词成组出题） */
  wordIds: string[]
  /** 本轮每个考点词的替换词快照（本轮内固定，避免中途编辑词库把题打乱） */
  reps: Record<string, string[]>
  /** 当前环节在 stagePlan 里的下标（正篇 0~2，后面是复习第 1~N 遍） */
  stageIndex: number
  /** 本轮复习倍数：正篇学完后整批词再重复复习几遍（0~10） */
  reviewRounds: number
  /** 当前是复习第几遍（非复习环节为 0） */
  reviewPass: number
  /** 当前板块全部题目（固定顺序；同一考点词的替换词连续排在一起） */
  stageItems: RoundItem[]
  /** 当前板块待作答队列（当前题不在其中） */
  stageQueue: RoundItem[]
  /** 当前题 key（对应 stageItems 里的某一项） */
  currentKey: string | null
  /** 当前题的考点词 id */
  currentId: string | null
  /** 当前题考的是第几个替换词；ANY_REP(-1) 表示默写“任意一个即可” */
  currentRepIdx: number
  /** 当前这道题用的提示方式（复习板块会轮换） */
  currentStyle: RoundPromptStyle
  /** 当前题是不是本板块内的重练（复习板块答错后会重练） */
  currentIsRetry: boolean
  phase: Phase
  emptyReason: string
  stageStartedAt: number
  startedAt: number
  finishedAt: number
  /** 当前板块：每道题（按题目 key）首次作答结果 */
  stageFirst: Record<string, boolean>
  /** 当前板块：每道题作答次数（含重练） */
  stageAttempts: Record<string, number>
  /** 当前板块：被跳过的题 */
  stageSkipped: Record<string, boolean>
  /** 当前板块：默写“任意一个”答对时，命中的是组里第几个替换词（右侧词表打勾用） */
  stageHitRep: Record<string, number>
  /** 复习板块：当前出到第几题（从 0 起，用来轮换提示方式） */
  reviewPos: number
  /** 复习板块：答错后重新排队的题，重练时沿用原来那题的提示方式 */
  retryStyles: Record<string, RoundPromptStyle>
  /** 复习板块：需要覆盖的题目数 */
  reviewTotal: number
  /** 已结算的板块 */
  stages: RoundStageStat[]
  /** 本轮在任意板块答错过的考点词（按首次出错顺序，去重），复习板块整组优先考 */
  wrongIds: string[]
  /** 本轮有题目被跳过的考点词 */
  skippedIds: string[]
  /** 四个板块是否全部自然走完 */
  completedAll: boolean
}

const s = reactive<RoundState>({
  roundId: '',
  plan: 'smart',
  chapterIndex: 0,
  chapterCount: 1,
  wordIds: [],
  reps: {},
  stageIndex: 0,
  reviewRounds: 1,
  reviewPass: 0,
  stageItems: [],
  stageQueue: [],
  currentKey: null,
  currentId: null,
  currentRepIdx: ANY_REP,
  currentStyle: 'follow',
  currentIsRetry: false,
  phase: 'loading',
  emptyReason: '',
  stageStartedAt: 0,
  startedAt: 0,
  finishedAt: 0,
  stageFirst: {},
  stageAttempts: {},
  stageSkipped: {},
  stageHitRep: {},
  reviewPos: 0,
  retryStyles: {},
  reviewTotal: 0,
  stages: [],
  wrongIds: [],
  skippedIds: [],
  completedAll: false,
})

// 单题交互状态
const input = ref('')
const hintLevel = ref(0)
const revealed = ref(false)
const fb = reactive({
  input: '',
  correct: false,
  matched: null as string | null,
  viaShowAnswer: false,
})
const qStartedAt = ref(0)
const nowTick = ref(Date.now())

const answerInput = ref<HTMLInputElement | null>(null)
const mainEl = ref<HTMLElement | null>(null)

let savedQuery: SavedQuery = { plan: 'smart', dict: '', category: '', freq: '', chapter: 0, review: null }
/** 完整走完后生成的报告（是否落盘取决于设置 / 手动保存） */
const completedReport = ref<StudyReport | null>(null)
let autoNextTimer: number | null = null
let focusTimer: number | null = null
let tickTimer: number | null = null
let draftTimer: number | null = null

const speechSupported = isSpeechSupported()

// ---------------------------------------------------------------------------
// 派生状态
// ---------------------------------------------------------------------------
const currentEntry = computed<WordEntry | null>(() => {
  if (!s.currentId) return null
  return wordMap.value.get(s.currentId) ?? null
})

const curProgress = computed(() => (s.currentId ? progressOf(s.currentId) : null))
const isFav = computed(() => !!curProgress.value?.favorite)
const isMastered = computed(() => !!curProgress.value?.mastered)
const isRetry = computed(() => s.currentIsRetry && !!s.currentId)

/** 本轮环节计划：跟写 → 默写 → 听写 → 整批复习第 1 遍 … 第 N 遍 */
const stagePlan = computed<StagePlanItem[]>(() => buildStagePlan(s.reviewRounds))
const stageCount = computed(() => stagePlan.value.length)
const stageKey = computed(() => stagePlan.value[s.stageIndex]?.stage ?? 'follow')
const stageMeta = computed(() => ROUND_STAGE_META[stageKey.value])
/** 当前环节展示名：复习 1 遍时叫「复习」，多遍时叫「复习第1遍」等 */
const currentStageLabel = computed(() => stagePlan.value[s.stageIndex]?.label ?? stageMeta.value.name)
/** 侧栏标题：跟写板块 / 复习板块（多遍复习时显示「复习第1遍」） */
const stageBoardTitle = computed(() =>
  stageKey.value === 'review' && s.reviewRounds > 1 ? currentStageLabel.value : `${stageMeta.value.name}板块`,
)
const nextPlanItem = computed<StagePlanItem | null>(() => stagePlan.value[s.stageIndex + 1] ?? null)
const nextStageKey = computed(() => nextPlanItem.value?.stage ?? null)
const nextStageLabel = computed(() => nextPlanItem.value?.label ?? '')
const nextStageMeta = computed(() => (nextStageKey.value ? ROUND_STAGE_META[nextStageKey.value] : null))
/** 结算页标题：「跟写板块完成」「复习板块完成」「复习第2遍完成」 */
function stageDoneTitle(label: string): string {
  return label.startsWith('复习第') ? `${label}完成` : `${label}板块完成`
}

/** 当前题的提示方式：跟写 / 默写 / 听写 */
const promptType = computed<RoundPromptStyle>(() => s.currentStyle)
const promptName = computed(() => ROUND_STAGE_META[promptType.value].name)
const promptLabel = computed(() =>
  stageKey.value === 'review' ? `${currentStageLabel.value} · ${promptName.value}` : `${promptName.value}板块`,
)
const promptTip = computed(() => {
  if (promptType.value === 'follow') return '照着写出上面这个替换词'
  if (promptType.value === 'dictation') return '听发音，写出这个替换词'
  return '凭记忆写出它的替换词'
})

/** 当前考点词的替换词组（本轮快照） */
const currentReps = computed<string[]>(() => {
  if (!s.currentId) return []
  return s.reps[s.currentId] ?? []
})

/** 当前题考的是第几个替换词（ANY_REP = 默写任意一个） */
const currentRepIdx = computed(() => s.currentRepIdx)

/** 本题的目标替换词（跟写、听写、默写“全部写出”时精确到这一个；默写“任意一个”时为空） */
const currentTarget = computed(() => (s.currentRepIdx >= 0 ? (currentReps.value[s.currentRepIdx] ?? '') : ''))

/** 默写“任意一个即可”（默认）：写任意被词库接受的替换词 */
const isAnyRecall = computed(() => promptType.value === 'recall' && !appState.settings.recallRequireAll)

/** 默写“必须写出全部替换词”：按顺序逐个替换词出题、精确判定 */
const recallAllNow = computed(() => promptType.value === 'recall' && appState.settings.recallRequireAll)

/** 按空格提交时用来判断「空格后是否还有单词要接着打」的候选词 */
const spaceCandidates = computed<string[]>(() =>
  isAnyRecall.value ? [...currentReps.value, ...(currentEntry.value?.accepted ?? [])] : currentTarget.value ? [currentTarget.value] : [],
)

/** 原地键入的显示方式 */
const typingMode = computed<TypingMode>(() => {
  if (promptType.value === 'follow') return 'ghost'
  if (promptType.value === 'dictation') return speechSupported ? 'blank' : 'ghost'
  return recallAllNow.value ? 'blank' : 'free'
})

/** 单词行上每一格显示什么、什么颜色（作答中即时上色；提交后把目标和你的输入叠在同一行） */
const typingCells = computed<TypingCell[]>(() => {
  if (s.phase === 'answer') return liveTypingCells(currentTarget.value, input.value, typingMode.value)
  return feedbackTypingCells(currentTarget.value, fb.input, typingMode.value, {
    revealed: promptType.value === 'follow' ? true : revealed.value,
    correct: fb.correct,
  })
})

/** 光标停在第几格之后（0 = 停在第一个字母前） */
const caretPos = computed(() => Math.min(Array.from(input.value).length, typingCells.value.length))

const planLabel = computed(() =>
  s.plan === 'smart' ? '智能模式' : `自由模式 · 第 ${s.chapterIndex + 1}/${s.chapterCount} 组`,
)

/** 本轮替换词总数（一组考点词展开后的题目量） */
const repTotal = computed(() => s.wordIds.reduce((a, id) => a + (s.reps[id]?.length ?? 0), 0))

/** 当前板块题目数 */
const stageTotal = computed(() => s.stageItems.length)

/** 当前板块已首次作答（或跳过）的题目数 */
const stageDoneCount = computed(
  () => s.stageItems.filter((it) => s.stageFirst[it.key] !== undefined || s.stageSkipped[it.key]).length,
)

const stagePct = computed(() => (stageTotal.value > 0 ? Math.min(100, Math.round((stageDoneCount.value / stageTotal.value) * 100)) : 0))

const elapsed = computed(() => {
  if (!s.startedAt) return 0
  const end = s.finishedAt || nowTick.value
  return Math.max(0, end - s.startedAt)
})

const lastStageStat = computed<RoundStageStat | null>(() => s.stages[s.stages.length - 1] ?? null)

const roundTotals = computed(() => summarizeRound(s.stages))

const roundWrongIds = computed(() => {
  const ok = new Set(s.wordIds)
  return s.wrongIds.filter((id) => ok.has(id))
})

function reportWordText(id: string): string {
  return completedReport.value?.words.find((w) => w.id === id)?.word || wordMap.value.get(id)?.word || id
}

function reportRepsText(id: string): string {
  return (
    completedReport.value?.words.find((w) => w.id === id)?.replacements.join(' / ') ||
    wordMap.value.get(id)?.replacements.join(' / ') ||
    ''
  )
}

const isCurrentReportSaved = computed(
  () => !!completedReport.value && appState.roundReports.some((r) => r.id === completedReport.value!.id),
)

const reportPageLink = computed(() => ({
  path: '/reports',
  query: completedReport.value ? { id: completedReport.value.id } : {},
}))

/** 提示用的目标词：听写 / 默写全部揭示目标词字母；默写任意一个取最短的替换词；跟写不需要提示 */
const hintTarget = computed(() => {
  if (promptType.value === 'dictation') return currentTarget.value
  if (promptType.value === 'recall') {
    if (recallAllNow.value) return currentTarget.value
    const reps = currentReps.value
    if (!reps.length) return ''
    return reps
      .slice()
      .sort((a, b) => a.replace(/[^a-zA-Z0-9]/g, '').length - b.replace(/[^a-zA-Z0-9]/g, '').length)[0]
  }
  return ''
})
const hintMax = computed(() => hintTarget.value.replace(/[^a-zA-Z0-9]/g, '').length)
const hintText = computed(() => (hintLevel.value > 0 ? buildHint(hintTarget.value, hintLevel.value) : ''))
const showHintButton = computed(() => promptType.value !== 'follow')

const canAddAccepted = computed(() => {
  if (s.phase !== 'feedback' || fb.correct || !fb.input.trim() || fb.viaShowAnswer) return false
  if (!isAnyRecall.value) return false
  const e = currentEntry.value
  if (!e) return false
  const norm = normalizeAnswer(fb.input)
  if (!norm) return false
  return !getAcceptedList(currentReps.value, e.accepted).some((a) => normalizeAnswer(a) === norm)
})

const nextLabel = computed(() => (s.stageQueue.length ? '下一题' : nextPlanItem.value ? '结束本板块' : '完成本轮'))

/** 右侧词表的考点词顺序：跟随本板块实际出题顺序（复习板块里出错考点词排最前，词表也跟着排最前） */
const sideWordIds = computed(() => {
  const seen = new Set<string>()
  const out: string[] = []
  for (const it of s.stageItems) {
    if (!seen.has(it.wordId)) {
      seen.add(it.wordId)
      out.push(it.wordId)
    }
  }
  for (const id of s.wordIds) {
    if (!seen.has(id)) out.push(id)
  }
  return out
})

/** 右侧词表：某个替换词这一格对应的题目 key（默写“任意一个”时整组共用一个 key） */
function repItemKeyAt(wordId: string, repIdx: number): string {
  if (stageKey.value === 'recall' && !appState.settings.recallRequireAll) return repItemKey(wordId, ANY_REP)
  return repItemKey(wordId, repIdx)
}

/** 右侧词表：单个替换词的状态 */
function repState(wordId: string, repIdx: number): 'ok' | 'bad' | 'skip' | 'current' | '' {
  const key = repItemKeyAt(wordId, repIdx)
  // 只有“还在作答”时才标成当前题；反馈阶段要露出这一题答对/答错/跳过的结果
  if (s.phase === 'answer' && s.currentKey === key) return 'current'
  if (key.endsWith(`#${ANY_REP}`)) {
    // 默写“任意一个”：答对后只给命中的那个替换词打勾，其余保持原样
    if (s.stageFirst[key] === true && s.stageHitRep[key] === repIdx) return 'ok'
    return ''
  }
  const v = s.stageFirst[key]
  if (v === true) return 'ok'
  if (v === false) return 'bad'
  if (s.stageSkipped[key]) return 'skip'
  return ''
}

/** 右侧词表：一个考点词这一组的状态（组头图标） */
function groupState(wordId: string): 'ok' | 'bad' | 'skip' | 'current' | '' {
  if (s.phase === 'answer' && s.currentId === wordId) return 'current'
  if (stageKey.value === 'recall' && !appState.settings.recallRequireAll) {
    const key = repItemKey(wordId, ANY_REP)
    if (s.stageFirst[key] === true) return 'ok'
    if (s.stageFirst[key] === false) return 'bad'
    if (s.stageSkipped[key]) return 'skip'
    return ''
  }
  const reps = s.reps[wordId] ?? []
  let ok = 0
  let bad = 0
  let skip = 0
  for (let j = 0; j < reps.length; j++) {
    const key = repItemKey(wordId, j)
    const v = s.stageFirst[key]
    if (v === true) ok += 1
    else if (v === false) bad += 1
    else if (s.stageSkipped[key]) skip += 1
  }
  if (bad > 0) return 'bad'
  if (reps.length > 0 && ok === reps.length) return 'ok'
  if (skip > 0 && ok + skip === reps.length) return 'skip'
  return ''
}

// ---------------------------------------------------------------------------
// 初始化与选词
// ---------------------------------------------------------------------------
function readQuery(): SavedQuery {
  const q = route.query
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  return {
    plan: q.plan === 'free' ? 'free' : 'smart',
    dict: str(q.dict),
    category: str(q.category),
    freq: str(q.freq),
    chapter: Math.max(0, Number(q.chapter) || 0),
    review:
      typeof q.review === 'string' && q.review.trim() !== '' && Number.isFinite(Number(q.review))
        ? normalizeReviewRounds(Number(q.review), 1)
        : null,
  }
}

function getCandidates(q: SavedQuery): WordEntry[] {
  return sortByLibraryOrder(
    appState.words.filter(
      (w) =>
        (!q.dict || w.dictId === q.dict) &&
        (!q.category || w.category === q.category) &&
        (!q.freq || w.frequency === q.freq) &&
        w.replacements.length > 0,
    ),
  )
}

function isMasteredWord(id: string): boolean {
  return !!appState.progress[id]?.mastered
}

/** 一轮学习每组考点词数 */
function roundGroupSize(): number {
  const n = Number(appState.settings.roundGroupSize)
  return Number.isFinite(n) && n >= 1 ? Math.round(n) : 5
}

function baseRouteQuery(): Record<string, string> {
  const q: Record<string, string> = { plan: s.plan || savedQuery.plan || 'smart', review: String(s.reviewRounds) }
  if (savedQuery.dict) q.dict = savedQuery.dict
  if (savedQuery.category) q.category = savedQuery.category
  if (savedQuery.freq) q.freq = savedQuery.freq
  if ((s.plan || savedQuery.plan) === 'free') q.chapter = String(s.chapterIndex)
  return q
}

/** 路由进入时的总入口：优先恢复未完成草稿；只有全新开始参数才另起一轮 */
function startFromRoute(): void {
  cancelSpeech()
  clearAutoNext()
  savedQuery = readQuery()
  const q = savedQuery

  const doneId = typeof route.query.done === 'string' ? route.query.done : ''
  if (doneId) {
    const found = appState.roundReports.find((r) => r.id === doneId)
    if (found) {
      restoreResultFromReport(found)
      return
    }
    s.completedAll = false
    s.emptyReason =
      '这份报告没有保存到本地（可能当时关闭了「自动保存学习报告」且刷新前没有手动保存，或报告已被删除）。已答过的词、错词本和每日统计仍然保留。'
    s.phase = 'empty'
    return
  }

  const draft = validateRoundDraft(appState.roundDraft)
  if (draft) {
    const wantResume =
      route.query.resume === '1' ||
      String(route.query.rid || '') === draft.roundId ||
      (!route.query.fresh && scopeMatchesDraft(q, draft))
    if (wantResume) {
      restoreFromDraft(draft)
      return
    }
  }

  startFreshFromQuery(q)
}

function startFreshFromQuery(q: SavedQuery): void {
  cancelSpeech()
  clearAutoNext()
  const candidates = getCandidates(q)
  const groupSize = roundGroupSize()

  if (!appState.words.length) {
    s.phase = 'empty'
    s.emptyReason = '词库还是空的。请先到“词库”导入词表，或者恢复演示词典。'
    return
  }
  if (!candidates.length) {
    s.phase = 'empty'
    s.emptyReason = '当前筛选条件下没有带替换词的考点词。可以返回首页换个词典 / 分类 / 频率再试。'
    return
  }

  if (q.plan === 'smart') {
    const picked = pickSmartQueue(candidates, appState.progress, groupSize, Date.now())
    if (!picked.length) {
      s.phase = 'empty'
      s.emptyReason = '当前范围内的词都已标记为“已掌握”，所以没有安排学习。可以到“错词本 → 已掌握”里取消部分标记，或导入更多词。'
      return
    }
    beginRound('smart', picked.map((w) => w.id), 0, 1)
    return
  }

  const active = candidates.filter((w) => !isMasteredWord(w.id))
  if (!active.length) {
    s.phase = 'empty'
    s.emptyReason = '当前范围内的词都已标记为“已掌握”。可以到“错词本 → 已掌握”里取消部分标记，或导入更多词。'
    return
  }
  const info = pickFreeChapter(active, q.chapter, groupSize)
  if (!info.items.length) {
    s.phase = 'empty'
    s.emptyReason = '这一组没有词条，请返回首页重新选择。'
    return
  }
  beginRound('free', info.items.map((w) => w.id), info.index, info.chapterCount)
}

function beginRound(plan: Plan, ids: string[], chapterIndex: number, chapterCount: number): void {
  cancelSpeech()
  clearAutoNext()
  const valid = Array.from(new Set(ids)).filter((id) => {
    const e = wordMap.value.get(id)
    return !!e && e.replacements.length > 0
  })
  if (!valid.length) {
    s.phase = 'empty'
    s.emptyReason = '选中的词条没有可练的替换词（可能已被删除），请返回首页重新选择。'
    return
  }
  s.roundId = uid('round')
  completedReport.value = null
  s.plan = plan
  s.chapterIndex = chapterIndex
  s.chapterCount = chapterCount
  s.wordIds = valid
  s.reps = {}
  for (const id of valid) {
    const e = wordMap.value.get(id)
    s.reps[id] = e ? e.replacements.slice() : []
  }
  s.reviewRounds = savedQuery.review ?? normalizeReviewRounds(appState.settings.roundReviewRounds, 1)
  s.wrongIds = []
  s.skippedIds = []
  s.stages = []
  s.reviewPos = 0
  s.reviewTotal = 0
  s.startedAt = Date.now()
  s.finishedAt = 0
  s.completedAll = false
  s.emptyReason = ''
  startStage(0)
  router.replace({ path: '/round', query: { ...baseRouteQuery(), rid: s.roundId } }).catch(() => {})
  void saveDraftNow()
}

/** 把内存中的实时进度组装成草稿（只用于未完成阶段） */
function buildDraftSnapshot(): RoundDraft | null {
  const phase = s.phase
  if (
    s.completedAll ||
    (phase !== 'answer' && phase !== 'feedback' && phase !== 'stage-done') ||
    !s.wordIds.length ||
    !s.roundId
  ) {
    return null
  }
  const now = Date.now()
  const reps: Record<string, string[]> = {}
  for (const id of s.wordIds) reps[id] = (s.reps[id] ?? []).slice()
  return {
    version: 1,
    roundId: s.roundId,
    plan: s.plan,
    dict: savedQuery.dict,
    category: savedQuery.category,
    freq: savedQuery.freq,
    chapterIndex: s.chapterIndex,
    chapterCount: s.chapterCount,
    reviewRounds: s.reviewRounds,
    wordIds: s.wordIds.slice(),
    reps,
    stageIndex: s.stageIndex,
    reviewPass: s.reviewPass,
    stageItems: s.stageItems.map((it) => ({ ...it })),
    stageQueue: s.stageQueue.map((it) => ({ ...it })),
    currentKey: s.currentKey,
    currentId: s.currentId,
    currentRepIdx: s.currentRepIdx,
    currentStyle: s.currentStyle,
    currentIsRetry: s.currentIsRetry,
    phase: phase as DraftPhase,
    elapsedMs: s.startedAt ? Math.max(0, now - s.startedAt) : 0,
    stageElapsedMs: s.stageStartedAt ? Math.max(0, now - s.stageStartedAt) : 0,
    stageFirst: { ...s.stageFirst },
    stageAttempts: { ...s.stageAttempts },
    stageSkipped: { ...s.stageSkipped },
    stageHitRep: { ...s.stageHitRep },
    reviewPos: s.reviewPos,
    retryStyles: { ...s.retryStyles },
    reviewTotal: s.reviewTotal,
    stages: s.stages.map((st) => ({ ...st })),
    wrongIds: s.wrongIds.slice(),
    skippedIds: s.skippedIds.slice(),
    input: input.value,
    revealed: revealed.value,
    fb: {
      input: fb.input,
      correct: fb.correct,
      matched: fb.matched,
      viaShowAnswer: fb.viaShowAnswer,
    },
    updatedAt: now,
  }
}

function saveDraftNow(): Promise<void> | null {
  const draft = buildDraftSnapshot()
  return draft ? saveRoundDraft(draft) : null
}

function restoreFromDraft(draft: RoundDraft): void {
  cancelSpeech()
  clearAutoNext()
  clearFocusTimer()
  s.roundId = draft.roundId
  completedReport.value = null
  s.plan = draft.plan
  s.chapterIndex = draft.chapterIndex
  s.chapterCount = draft.chapterCount
  s.wordIds = draft.wordIds.slice()
  s.reps = Object.fromEntries(Object.entries(draft.reps).map(([k, v]) => [k, v.slice()]))
  s.reviewRounds = draft.reviewRounds
  s.reviewPass = draft.reviewPass
  s.stageIndex = draft.stageIndex
  s.stageItems = draft.stageItems.map((it) => ({ ...it }))
  s.stageQueue = draft.stageQueue.map((it) => ({ ...it }))
  s.currentKey = draft.currentKey
  s.currentId = draft.currentId
  s.currentRepIdx = draft.currentRepIdx
  s.currentStyle = draft.currentStyle
  s.currentIsRetry = draft.currentIsRetry
  s.phase = draft.phase
  s.stageFirst = { ...draft.stageFirst }
  s.stageAttempts = { ...draft.stageAttempts }
  s.stageSkipped = { ...draft.stageSkipped }
  s.stageHitRep = { ...draft.stageHitRep }
  s.reviewPos = draft.reviewPos
  s.retryStyles = { ...draft.retryStyles }
  s.reviewTotal = draft.reviewTotal
  s.stages = draft.stages.map((st) => ({ ...st }))
  s.wrongIds = draft.wrongIds.slice()
  s.skippedIds = draft.skippedIds.slice()
  s.completedAll = false
  s.emptyReason = ''
  // 活跃计时接着累计，不把中途离开的时间算进学习用时
  const now = Date.now()
  s.startedAt = now - draft.elapsedMs
  s.stageStartedAt = now - draft.stageElapsedMs
  s.finishedAt = 0
  nowTick.value = now
  input.value = draft.input
  fb.input = draft.fb.input
  fb.correct = draft.fb.correct
  fb.matched = draft.fb.matched
  fb.viaShowAnswer = draft.fb.viaShowAnswer
  revealed.value = draft.revealed
  hintLevel.value = 0
  qStartedAt.value = now

  savedQuery = {
    plan: draft.plan,
    dict: draft.dict,
    category: draft.category,
    freq: draft.freq,
    chapter: draft.chapterIndex,
    review: draft.reviewRounds,
  }
  router.replace({ path: '/round', query: { ...baseRouteQuery(), rid: s.roundId } }).catch(() => {})
  nextTick(() => {
    if (mainEl.value) mainEl.value.scrollTop = 0
    if (s.phase === 'answer') answerInput.value?.focus()
  })
  pushToast(
    `已接着上次进度继续：第 ${s.stageIndex + 1}/${stageCount.value} 环节 · ${currentStageLabel.value}`,
    'info',
    2600,
  )
}

function restoreResultFromReport(report: StudyReport): void {
  cancelSpeech()
  clearAutoNext()
  clearFocusTimer()
  s.roundId = report.roundId
  s.plan = report.plan
  s.chapterIndex = report.chapterIndex
  s.chapterCount = report.chapterCount
  s.wordIds = report.wordIds.slice()
  s.reps = {}
  for (const w of report.words) s.reps[w.id] = w.replacements.slice()
  s.reviewRounds = report.reviewRounds
  s.stageIndex = Math.max(0, buildStagePlan(report.reviewRounds).length - 1)
  s.reviewPass = 0
  s.stageItems = []
  s.stageQueue = []
  s.currentKey = null
  s.currentId = null
  s.currentRepIdx = ANY_REP
  s.currentIsRetry = false
  s.stageFirst = {}
  s.stageAttempts = {}
  s.stageSkipped = {}
  s.stageHitRep = {}
  s.stages = report.stages.map((st) => ({ ...st }))
  s.wrongIds = report.wrongWordIds.slice()
  s.skippedIds = report.skippedWordIds.slice()
  s.completedAll = true
  s.phase = 'result'
  s.finishedAt = report.createdAt
  s.startedAt = report.createdAt - report.durationMs
  s.emptyReason = ''
  completedReport.value = report
  savedQuery = { plan: report.plan, dict: savedQuery.dict, category: '', freq: '', chapter: report.chapterIndex, review: report.reviewRounds }
}

// ---------------------------------------------------------------------------
// 板块与出题
// ---------------------------------------------------------------------------
function startStage(index: number): void {
  const planItem = stagePlan.value[index]
  if (!planItem) {
    s.completedAll = true
    finishRound()
    return
  }
  cancelSpeech()
  clearAutoNext()
  s.stageIndex = index
  s.stageFirst = {}
  s.stageAttempts = {}
  s.stageSkipped = {}
  s.stageHitRep = {}
  s.retryStyles = {}
  s.stageStartedAt = Date.now()
  const stage = planItem.stage
  s.reviewPass = stage === 'review' ? planItem.pass : 0
  const replacementsOf = (id: string) => s.reps[id] ?? []
  let items: RoundItem[]
  if (stage === 'review') {
    // 每一遍复习都覆盖整批词（学过的词整批多复习几遍）；之前错过/跳过的考点词排在前面
    const order = buildReviewQueue(s.wordIds, [...s.wrongIds, ...s.skippedIds])
    items = buildStageItems('review', { wordIds: s.wordIds, reviewWordIds: order, replacementsOf })
    // 第 1 遍从跟写开始，第 2 遍从默写开始，第 3 遍从听写开始，避免每遍的提示位置完全相同
    s.reviewPos = (planItem.pass - 1) % 3
  } else {
    items = buildStageItems(stage, {
      wordIds: s.wordIds,
      replacementsOf,
      recallAll: appState.settings.recallRequireAll,
      shuffle: appState.settings.shuffle,
    })
  }
  s.stageItems = items
  s.stageQueue = items.slice()
  s.reviewTotal = items.length
  loadNextQuestion()
  void saveDraftNow()
}

function loadNextQuestion(): void {
  cancelSpeech()
  clearAutoNext()
  fb.input = ''
  fb.correct = false
  fb.matched = null
  fb.viaShowAnswer = false
  revealed.value = false
  hintLevel.value = 0
  input.value = ''

  if (!s.stageQueue.length) {
    finishStage()
    return
  }
  const item = s.stageQueue.shift()!
  s.currentKey = item.key
  s.currentId = item.wordId
  s.currentRepIdx = item.repIdx
  if (stageKey.value === 'review') {
    // 复习板块的提示轮换：跟写 → 默写 → 听写，按出题位次循环；重练的题沿用原来那题的提示方式
    const keepStyle = s.retryStyles[item.key]
    if (keepStyle) {
      s.currentStyle = keepStyle
    } else {
      s.currentStyle = reviewStyleFor(s.reviewPos)
      s.reviewPos += 1
    }
  } else {
    s.currentStyle = stageKey.value as RoundPromptStyle
  }
  s.currentIsRetry = s.stageAttempts[item.key] !== undefined
  s.phase = 'answer'
  qStartedAt.value = Date.now()

  nextTick(() => {
    if (mainEl.value) mainEl.value.scrollTop = 0
    answerInput.value?.focus()
  })
  // 题目卡片带淡入淡出过渡，新卡片挂载好后再把焦点放回隐藏输入框（保证打字直接落在单词上）
  clearFocusTimer()
  focusTimer = window.setTimeout(() => {
    focusTimer = null
    if (s.phase === 'answer') answerInput.value?.focus()
  }, 200)
  autoSpeakIfNeeded()
  void saveDraftNow()
}

function clearFocusTimer(): void {
  if (focusTimer !== null) {
    window.clearTimeout(focusTimer)
    focusTimer = null
  }
}

/** 点击单词行时把焦点放回隐藏输入框，保证打字直接落在单词上 */
function focusAnswer(): void {
  if (s.phase === 'answer') answerInput.value?.focus()
}

function autoSpeakIfNeeded(): void {
  const e = currentEntry.value
  if (!e || !speechSupported) return
  const accent = appState.settings.speechAccent
  if (promptType.value === 'dictation') {
    if (currentTarget.value) speakText(currentTarget.value, accent, 0.85)
  } else if (appState.settings.autoSpeak) {
    speakText(e.word, accent, 0.9)
  }
}

function collectStageStat(): RoundStageStat {
  return summarizeStage({
    stage: stageKey.value,
    items: s.stageItems,
    first: s.stageFirst,
    skipped: s.stageSkipped,
    attempts: s.stageAttempts,
    durationMs: Math.max(0, Date.now() - s.stageStartedAt),
    label: currentStageLabel.value,
    pass: stageKey.value === 'review' ? s.reviewPass : 1,
  })
}

function finishStage(): void {
  s.stages.push(collectStageStat())
  s.currentId = null
  s.currentKey = null
  s.currentRepIdx = ANY_REP
  s.currentIsRetry = false
  s.stageQueue = []
  cancelSpeech()
  clearAutoNext()
  clearFocusTimer()
  nextTick(() => {
    if (mainEl.value) mainEl.value.scrollTop = 0
  })
  if (nextStageKey.value) {
    s.phase = 'stage-done'
    if (appState.settings.keyboardSound) playFinishSound()
    void saveDraftNow()
  } else {
    s.completedAll = true
    finishRound()
  }
}

function nextStage(): void {
  if (s.phase !== 'stage-done') return
  if (!nextPlanItem.value) return
  startStage(s.stageIndex + 1)
}

function buildScopeLabel(): string {
  const dictLabel = savedQuery.dict
    ? (appState.dicts.find((d) => d.id === savedQuery.dict)?.name ?? '指定词典')
    : '全部词典'
  const modeText = s.plan === 'smart' ? '智能模式' : `自由模式第 ${s.chapterIndex + 1}/${s.chapterCount} 组`
  const extra = [savedQuery.category, savedQuery.freq].filter(Boolean).join(' · ')
  return [dictLabel, modeText, extra].filter(Boolean).join(' · ')
}

function finishRound(): void {
  // 硬性底线：没完整走完所有环节（含全部复习遍数）绝不进入结果页、绝不生成报告
  if (
    !canGenerateStudyReport({
      completedAll: s.completedAll,
      phase: 'result',
      stagesCount: s.stages.length,
      reviewRounds: s.reviewRounds,
    }) || s.stages.length !== stageCount.value
  ) {
    return
  }
  s.phase = 'result'
  s.finishedAt = Date.now()
  s.currentId = null
  s.currentKey = null
  s.stageQueue = []
  cancelSpeech()
  clearAutoNext()
  clearFocusTimer()
  nextTick(() => {
    if (mainEl.value) mainEl.value.scrollTop = 0
    window.scrollTo({ top: 0 })
  })
  if (appState.settings.keyboardSound) playFinishSound()

  const report = buildStudyReport({
    id: uid('report'),
    roundId: s.roundId || uid('round'),
    plan: s.plan,
    scopeLabel: buildScopeLabel(),
    chapterIndex: s.chapterIndex,
    chapterCount: s.chapterCount,
    reviewRounds: s.reviewRounds,
    words: s.wordIds.map((id) => {
      const e = wordMap.value.get(id)
      return {
        id,
        word: e?.word ?? id,
        meaning: e?.meaning ?? '',
        replacements: (s.reps[id] ?? e?.replacements ?? []).slice(),
      }
    }),
    stages: s.stages.map((st) => ({ ...st })),
    wrongWordIds: roundWrongIds.value.slice(),
    skippedWordIds: s.skippedIds.slice(),
    createdAt: s.finishedAt,
  })
  completedReport.value = report
  void finalizeCompletedRound(report)
}

async function finalizeCompletedRound(report: StudyReport): Promise<void> {
  // 整轮完成：未完成的草稿使命结束，必须清掉；只有开了自动保存才写入报告列表
  await clearRoundDraft()
  if (appState.settings.autoSaveRoundReport) {
    await saveRoundReport(report)
  }
  await router.replace({ path: '/round', query: { ...baseRouteQuery(), done: report.id } }).catch(() => {})
}

async function saveReportManually(): Promise<void> {
  if (!completedReport.value) return
  const ok = await saveRoundReport(completedReport.value)
  if (ok) pushToast('这份完整学习报告已保存，之后可在「学习报告」页查看。', 'success', 2600)
}

function hasAnyProgress(): boolean {
  return s.stages.length > 0 || Object.keys(s.stageFirst).length > 0 || Object.keys(s.stageSkipped).length > 0
}

// ---------------------------------------------------------------------------
// 提交与判定
// ---------------------------------------------------------------------------
function submit(): void {
  const e = currentEntry.value
  if (s.phase !== 'answer' || !e || !s.currentId || !s.currentKey) return
  if (!input.value.trim()) return

  if (appState.settings.keyboardSound) playKeySound()

  // 默写“任意一个即可”：写任意被词库接受的替换词
  if (isAnyRecall.value) {
    const judged = judgeAnswer(input.value, currentReps.value, e.accepted)
    resolveAnswer(judged.correct, input.value, false, judged.matched)
    return
  }

  // 跟写、听写、默写“全部写出”：只认这一题的目标替换词
  const judged = judgeExact(input.value, currentTarget.value)
  resolveAnswer(judged.correct, input.value, false, judged.correct ? currentTarget.value : null)
}

function resolveAnswer(correct: boolean, userInput: string, viaShowAnswer: boolean, matched: string | null): void {
  const wordId = s.currentId
  const key = s.currentKey
  if (!wordId || !key) return
  const stage = stageKey.value
  const isFirstAttempt = s.stageAttempts[key] === undefined
  s.stageAttempts[key] = (s.stageAttempts[key] ?? 0) + 1
  if (isFirstAttempt) {
    s.stageFirst[key] = correct
    if (s.stageSkipped[key]) delete s.stageSkipped[key]
  }
  if (!correct && !s.wrongIds.includes(wordId)) s.wrongIds.push(wordId)
  if (isAnyRecall.value && correct) {
    // 记下命中的是组里第几个替换词，右侧词表只给这一个打勾
    const hit = currentReps.value.findIndex((r) => normalizeAnswer(r) === normalizeAnswer(matched ?? userInput))
    if (hit >= 0) s.stageHitRep[key] = hit
  }

  // 落盘：进度、错词本、每日统计
  const durationMs = Math.max(0, Date.now() - qStartedAt.value)
  recordAnswer(wordId, correct, durationMs)

  // 只有最后的「复习」板块会把答错的题当场重新排队，直到写对
  if (!correct && stage === 'review' && !s.stageQueue.some((it) => it.key === key)) {
    const item = s.stageItems.find((it) => it.key === key)
    if (item) {
      s.retryStyles[key] = s.currentStyle
      s.stageQueue = requeueItem(s.stageQueue, item)
    }
  }

  fb.input = userInput
  fb.correct = correct
  fb.matched = matched
  fb.viaShowAnswer = viaShowAnswer
  revealed.value = correct || viaShowAnswer ? true : appState.settings.showAnswerOnWrong
  s.phase = 'feedback'

  if (appState.settings.keyboardSound) {
    if (correct) playCorrectSound()
    else playWrongSound()
  }

  if (correct && appState.settings.autoNext) scheduleAutoNext()
  void saveDraftNow()
}

function scheduleAutoNext(): void {
  clearAutoNext()
  autoNextTimer = window.setTimeout(() => {
    autoNextTimer = null
    if (s.phase === 'feedback' && fb.correct && revealed.value) loadNextQuestion()
  }, 1400)
}

function clearAutoNext(): void {
  if (autoNextTimer !== null) {
    window.clearTimeout(autoNextTimer)
    autoNextTimer = null
  }
}

/** 反馈阶段按 Enter：没揭示答案先揭示，否则下一题 */
function advance(): void {
  if (s.phase !== 'feedback') return
  if (!revealed.value) {
    revealed.value = true
    return
  }
  loadNextQuestion()
}

/** 显示答案：作答阶段使用按“未命中”处理并记入错词本；反馈阶段只负责揭示 */
function showAnswer(): void {
  if (s.phase === 'answer' && s.currentId) {
    resolveAnswer(false, '', true, null)
    return
  }
  if (s.phase === 'feedback' && !revealed.value) {
    revealed.value = true
  }
}

/** 跳过：不记对错，这道题排到本板块队列末尾，之后还会再出现 */
function skipQuestion(): void {
  if (s.phase !== 'answer' || !s.currentKey) return
  const item = s.stageItems.find((it) => it.key === s.currentKey)
  if (!item) return
  s.stageSkipped[item.key] = true
  if (!s.skippedIds.includes(item.wordId)) s.skippedIds.push(item.wordId)
  if (!s.stageQueue.some((it) => it.key === item.key)) s.stageQueue.push(item)
  if (appState.settings.keyboardSound) playKeySound()
  loadNextQuestion()
}

function hint(): void {
  if (s.phase !== 'answer' || !hintTarget.value) return
  hintLevel.value = Math.min(hintMax.value, hintLevel.value + 1)
  if (appState.settings.keyboardSound) playKeySound()
}

function onTypingKey(e: KeyboardEvent): void {
  if (!appState.settings.keyboardSound) return
  if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) playKeySound()
}

// ---------------------------------------------------------------------------
// 词条操作
// ---------------------------------------------------------------------------
async function toggleFav(): Promise<void> {
  if (!s.currentId) return
  const now = await toggleFavorite(s.currentId)
  pushToast(now ? '已加入收藏' : '已取消收藏', 'info', 1400)
}

async function toggleMastered(): Promise<void> {
  if (!s.currentId) return
  const id = s.currentId
  const cur = !!appState.progress[id]?.mastered
  await setWordMastered(id, !cur)
  if (!cur) {
    pushToast('已标记为已掌握，这一组词从本轮移除', 'info', 1800)
    // 整组（这个考点词的全部替换词）都从本轮拿掉，后面的板块也不再出
    s.wordIds = s.wordIds.filter((x) => x !== id)
    s.stageItems = s.stageItems.filter((it) => it.wordId !== id)
    s.stageQueue = s.stageQueue.filter((it) => it.wordId !== id)
    if (s.phase === 'answer') loadNextQuestion()
    void saveDraftNow()
  } else {
    pushToast('已取消“已掌握”标记', 'info', 1600)
  }
}

async function acceptMyAnswer(): Promise<void> {
  const e = currentEntry.value
  if (!e || !fb.input.trim()) return
  const ok = await addAcceptedAnswer(e.id, fb.input)
  pushToast(ok ? '已把你的答案加入该词的可接受答案' : '这个答案已经在接受范围内了', ok ? 'success' : 'info', 2000)
}

function speakCurrent(): void {
  const e = currentEntry.value
  if (!e) return
  if (!speechSupported) {
    pushToast('当前浏览器不支持语音合成', 'info')
    return
  }
  if (isAnyRecall.value) {
    // 默写：只念考点词，不泄露替换词
    speakText(e.word, appState.settings.speechAccent, 0.92)
    return
  }
  const target = currentTarget.value || e.word
  speakText(target, appState.settings.speechAccent, promptType.value === 'dictation' ? 0.85 : 0.92)
}

function speakExample(): void {
  const e = currentEntry.value
  if (!e || !speechSupported) return
  const text = (e.example || e.exampleReplaced || '').trim()
  if (!text) return
  speakText(text, appState.settings.speechAccent, 0.92)
}

function isHitChip(r: string): boolean {
  if (s.phase !== 'feedback' || !fb.correct) return false
  if (isAnyRecall.value) return !!fb.matched && normalizeAnswer(fb.matched) === normalizeAnswer(r)
  // 跟写 / 听写 / 默写全部：命中的就是这一题的目标替换词
  return normalizeAnswer(currentTarget.value) === normalizeAnswer(r)
}

// ---------------------------------------------------------------------------
// 结束 / 结果页动作
// ---------------------------------------------------------------------------
/** 中途退出：只保存草稿、不结算当前环节、不生成报告；下次回来接着学 */
async function exitWithoutFinishing(): Promise<void> {
  if (s.phase === 'result' || s.phase === 'empty') {
    router.push('/')
    return
  }
  cancelSpeech()
  clearAutoNext()
  clearFocusTimer()
  const draft = buildDraftSnapshot()
  if (draft) {
    await saveRoundDraft(draft)
    pushToast('进度已保存，本轮还没算完成，下次回来可接着学。', 'success', 2600)
  }
  await router.push('/')
}

function endRound(): void {
  void exitWithoutFinishing()
}

function confirmExit(): void {
  if (s.phase === 'result' || s.phase === 'empty') {
    router.push('/')
    return
  }
  if (window.confirm('本轮还没学完，现在退出不会生成学习报告，也不会算完成一轮。进度会自动保存，下次可以从首页「接着上次继续学」。确定退出吗？')) {
    void exitWithoutFinishing()
  }
}

/** 结果页：本轮没写对过的词，单独再走一轮 */
function retryWrongRound(): void {
  const ids = roundWrongIds.value.slice()
  if (!ids.length) return
  beginRound(s.plan, ids, s.chapterIndex, s.chapterCount)
}

/** 结果页：同样的词重走四个板块 */
function repeatRound(): void {
  beginRound(s.plan, s.wordIds.slice(), s.chapterIndex, s.chapterCount)
}

/** 结果页：下一组（自由模式下一组；智能模式重新取一批） */
function nextChapter(): void {
  const q = savedQuery
  const candidates = getCandidates(q)
  const size = roundGroupSize()
  if (q.plan === 'free') {
    const active = candidates.filter((w) => !isMasteredWord(w.id))
    const chapterCount = Math.max(1, Math.ceil(active.length / size))
    const nextIndex = s.chapterIndex + 1
    if (nextIndex >= chapterCount) {
      pushToast('这已经是最后一组了。可以导入更多词，或取消部分“已掌握”标记。', 'info', 3000)
      return
    }
    const info = pickFreeChapter(active, nextIndex, size)
    if (!info.items.length) {
      pushToast('这一组没有词条了。', 'info', 2400)
      return
    }
    savedQuery = { ...savedQuery, chapter: info.index }
    beginRound('free', info.items.map((w) => w.id), info.index, info.chapterCount)
    return
  }

  const picked = pickSmartQueue(candidates, appState.progress, size, Date.now())
  if (!picked.length) {
    pushToast('没有更多可练的词了：可以导入新词库，或在“错词本 → 已掌握”里取消部分标记。', 'info', 3200)
    return
  }
  beginRound('smart', picked.map((w) => w.id), 0, 1)
}

// ---------------------------------------------------------------------------
// 键盘快捷键
// ---------------------------------------------------------------------------
interface ParsedCombo {
  key: string
  ctrl: boolean
  alt: boolean
  meta: boolean
  shift: boolean
}

function parseCombo(combo: string): ParsedCombo {
  const parts = String(combo || '')
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean)
  const mods = { ctrl: false, alt: false, meta: false, shift: false }
  let key = ''
  for (const p of parts) {
    const low = p.toLowerCase()
    if (low === 'ctrl' || low === 'control') mods.ctrl = true
    else if (low === 'alt' || low === 'option') mods.alt = true
    else if (low === 'meta' || low === 'cmd' || low === 'command') mods.meta = true
    else if (low === 'shift') mods.shift = true
    else key = p
  }
  return { key, ...mods }
}

function comboMatches(e: KeyboardEvent, combo: string): boolean {
  const c = parseCombo(combo)
  if (!c.key) return false
  const want = c.key.toLowerCase()
  const got = e.key.toLowerCase()
  if (want !== got) return false
  if (e.ctrlKey !== c.ctrl || e.altKey !== c.alt || e.metaKey !== c.meta) return false
  if (c.shift && !e.shiftKey) return false
  return true
}

function isEditableTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null
  if (!el || !el.tagName) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true
}

function onGlobalKeydown(e: KeyboardEvent): void {
  if (s.phase !== 'answer' && s.phase !== 'feedback') return
  const sc = appState.settings.shortcuts

  // Enter：提交 / 下一题（固定，不可改）
  if (e.key === 'Enter' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
    e.preventDefault()
    if (s.phase === 'answer') submit()
    else advance()
    return
  }

  // 空格：提交 / 下一题（跟 TypeWords 一样）；正在打短语中间（如 lead | to）时空格照常当空格用
  if (e.key === ' ' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
    if (e.isComposing || e.keyCode === 229) return
    if (s.phase === 'answer') {
      const editable = isEditableTarget(e.target)
      const inCapture = e.target instanceof HTMLInputElement && e.target === answerInput.value
      // 焦点在其他输入控件上时不抢空格
      if (editable && !inCapture) return
      if (shouldSubmitOnSpace(input.value, spaceCandidates.value)) {
        e.preventDefault()
        submit()
      } else if (!input.value.trim()) {
        // 输入为空：不把空格打进输入框、不触发当前聚焦按钮，只把焦点收回单词行
        e.preventDefault()
        answerInput.value?.focus()
      }
      // 其余情况（正在打短语中间）：不拦截，浏览器在光标所在位置正常插入空格
    } else {
      e.preventDefault()
      advance()
    }
    return
  }

  if (s.phase === 'answer') {
    if (comboMatches(e, sc.skip)) {
      e.preventDefault()
      skipQuestion()
      return
    }
    if (comboMatches(e, sc.showAnswer)) {
      e.preventDefault()
      showAnswer()
      return
    }
    if (comboMatches(e, sc.hint)) {
      e.preventDefault()
      hint()
      return
    }
    // 字母类快捷键：正在输入框打字时不拦截，避免“打 f 就收藏”
    const editable = isEditableTarget(e.target)
    const withMod = e.ctrlKey || e.altKey || e.metaKey
    if (!editable && !withMod && e.key.length === 1) {
      // 焦点不在输入框时，直接把焦点放回单词行上的隐藏输入框，让这一下按键落在单词上
      answerInput.value?.focus()
      return
    }
    if (!editable || withMod) {
      if (comboMatches(e, sc.favorite)) {
        e.preventDefault()
        void toggleFav()
        return
      }
      if (comboMatches(e, sc.mastered)) {
        e.preventDefault()
        void toggleMastered()
        return
      }
      if (comboMatches(e, sc.speak)) {
        e.preventDefault()
        speakCurrent()
        return
      }
    }
    return
  }

  // feedback 阶段
  if (!revealed.value && comboMatches(e, sc.showAnswer)) {
    e.preventDefault()
    revealed.value = true
    return
  }
  if (comboMatches(e, sc.favorite)) {
    e.preventDefault()
    void toggleFav()
    return
  }
  if (comboMatches(e, sc.mastered)) {
    e.preventDefault()
    void toggleMastered()
    return
  }
  if (comboMatches(e, sc.speak)) {
    e.preventDefault()
    speakCurrent()
  }
}

// ---------------------------------------------------------------------------
// 生命周期与路由
// ---------------------------------------------------------------------------
function onVisibilityChange(): void {
  if (document.hidden) void saveDraftNow()
}

function onPageHide(): void {
  void saveDraftNow()
}

onMounted(() => {
  window.addEventListener('keydown', onGlobalKeydown)
  window.addEventListener('pagehide', onPageHide)
  document.addEventListener('visibilitychange', onVisibilityChange)
  tickTimer = window.setInterval(() => {
    nowTick.value = Date.now()
  }, 500)
  // 定时兜底保存：即使直接关浏览器，最多也只丢最近 3 秒内的未提交输入
  draftTimer = window.setInterval(() => {
    void saveDraftNow()
  }, 3000)
  startFromRoute()
})

onBeforeUnmount(() => {
  void saveDraftNow()
  window.removeEventListener('keydown', onGlobalKeydown)
  window.removeEventListener('pagehide', onPageHide)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  if (tickTimer !== null) window.clearInterval(tickTimer)
  if (draftTimer !== null) window.clearInterval(draftTimer)
  clearAutoNext()
  clearFocusTimer()
  cancelSpeech()
})

watch(
  () => route.fullPath,
  () => {
    if (route.name !== 'round') return
    // beginRound / restoreFromDraft 内部补 rid，或 finishRound 补 done 时触发的路由变化：不重开
    if (!s.completedAll && s.phase !== 'empty' && s.phase !== 'loading' && String(route.query.rid || '') === s.roundId) {
      savedQuery = readQuery()
      return
    }
    if (s.completedAll && s.phase === 'result' && completedReport.value && String(route.query.done || '') === completedReport.value.id) {
      return
    }
    startFromRoute()
  },
)
</script>

<template>
  <div
    class="round-page"
    :class="{ 'is-fixed-page': s.phase === 'answer' || s.phase === 'feedback' || s.phase === 'stage-done' }"
  >
    <!-- 空状态 -->
    <div v-if="s.phase === 'empty'" class="card card-pad empty-card">
      <div class="empty">
        <div class="empty-icon"><AppIcon name="book" :size="36" /></div>
        <h3>没有可以学习的词</h3>
        <p>{{ s.emptyReason }}</p>
        <div class="row gap-10 wrap" style="justify-content: center; margin-top: 16px">
          <router-link to="/" class="btn btn-primary">返回首页选范围</router-link>
          <router-link to="/reports" class="btn btn-outline">学习报告</router-link>
          <router-link to="/words" class="btn btn-outline">词库管理</router-link>
          <router-link to="/words?import=1" class="btn btn-outline">导入词库</router-link>
        </div>
      </div>
    </div>

    <template v-else-if="s.phase !== 'loading'">
      <!-- 顶部：返回、标题、四板块导航 -->
      <header class="round-top">
        <button class="icon-btn" title="退出本轮学习（进度自动保存，下次接着学）" @click="confirmExit">
          <AppIcon name="arrow-left" :size="19" />
        </button>
        <div class="round-title">
          <b>一轮学习</b>
          <span class="faint small">{{ planLabel }} · 本轮 {{ s.wordIds.length }} 个考点词 · {{ repTotal }} 个替换词</span>
        </div>
        <ol class="stage-steps" aria-label="学习环节">
          <li
            v-for="(p, i) in stagePlan"
            :key="p.stage + '-' + p.pass"
            class="stage-step"
            :class="{
              active: s.phase !== 'result' && i === s.stageIndex,
              done: i < (s.phase === 'result' ? s.stages.length : s.stageIndex),
            }"
          >
            <span class="step-no">
              <AppIcon v-if="i < (s.phase === 'result' ? s.stages.length : s.stageIndex)" name="check" :size="12" />
              <template v-else>{{ i + 1 }}</template>
            </span>
            <span class="step-name">{{ p.label }}</span>
          </li>
        </ol>
        <button v-if="s.phase !== 'result'" class="btn btn-sm btn-outline exit-round-btn" title="保存当前进度并回首页，不算完成本轮" @click="endRound">保存并退出</button>
      </header>

      <div class="round-grid" :class="{ 'is-result': s.phase === 'result' }">
        <!-- 中央：题目 / 反馈 / 板块结算 / 本轮结果 -->
        <main ref="mainEl" class="round-main">
          <!-- 答题与反馈 -->
          <template v-if="(s.phase === 'answer' || s.phase === 'feedback') && currentEntry">
            <Transition name="q-fade" mode="out-in" @after-enter="focusAnswer">
              <section
                :key="`${s.currentKey}-${s.stageIndex}-${s.currentStyle}`"
                class="rq-card"
                :class="{
                  'is-correct': s.phase === 'feedback' && fb.correct,
                  'is-wrong': s.phase === 'feedback' && !fb.correct,
                  'is-feedback': s.phase === 'feedback',
                }"
              >
                <!-- 顶部标签与小工具 -->
                <div class="rq-tools">
                  <div class="rq-tags">
                    <span class="tag tag-primary">{{ promptLabel }}</span>
                    <span v-if="isRetry" class="tag tag-warn">重练</span>
                    <span v-if="isFav" class="tag tag-warn"><AppIcon name="star" :size="12" /> 已收藏</span>
                    <span v-if="isMastered" class="tag tag-success"><AppIcon name="cap" :size="12" /> 已掌握</span>
                  </div>
                  <div class="rq-iconbtns">
                    <button
                      class="icon-btn star"
                      :class="{ active: isFav }"
                      :title="`收藏（${appState.settings.shortcuts.favorite}）`"
                      @click="toggleFav"
                    >
                      <AppIcon name="star" :size="18" />
                    </button>
                    <button
                      class="icon-btn"
                      :class="{ active: isMastered }"
                      :title="`标记已掌握（${appState.settings.shortcuts.mastered}）`"
                      @click="toggleMastered"
                    >
                      <AppIcon name="cap" :size="18" />
                    </button>
                  </div>
                </div>

                <!-- 考点词上下文：跟写 / 听写时显示，并标出这是该考点词第几个替换词 -->
                <div v-if="promptType !== 'recall'" class="rq-context">
                  <span class="rq-context-label">考点词</span>
                  <b class="rq-context-word">{{ currentEntry.word }}</b>
                  <span class="rq-context-meaning">{{ currentEntry.meaning }}</span>
                  <span v-if="currentRepIdx >= 0 && currentReps.length" class="rq-group-pos">
                    第 {{ currentRepIdx + 1 }} / {{ currentReps.length }} 个替换词
                  </span>
                </div>

                <!-- 主视觉：直接在单词上写（TypeWords 式） -->
                <div class="rq-main">
                  <!-- 默写：只给考点词和释义（考点词大字），在它下面直接写 -->
                  <template v-if="promptType === 'recall'">
                    <h1 class="rq-word">{{ currentEntry.word }}</h1>
                    <p class="rq-meaning">{{ currentEntry.meaning }}</p>
                    <p v-if="recallAllNow" class="rq-recall-order">
                      <span class="tag tag-primary">第 {{ currentRepIdx + 1 }} / {{ currentReps.length }} 个替换词</span>
                      <span class="faint small">按词库顺序把 {{ currentReps.length }} 个替换词逐个写出来</span>
                    </p>
                  </template>

                  <!-- 听写：喇叭 + 提示 -->
                  <template v-else-if="promptType === 'dictation'">
                    <button class="rq-speak-btn" :class="{ active: s.phase === 'feedback' }" title="再听一遍" @click="speakCurrent">
                      <AppIcon name="speaker" :size="32" />
                    </button>
                    <p class="rq-dict-tip">听发音，直接写出你听到的替换词（点喇叭可重播）</p>
                  </template>

                  <!-- 单词行：就在这一行上打字，不再单独开拼写框 -->
                  <div
                    class="wt-line"
                    :class="[
                      `wt-mode-${typingMode}`,
                      {
                        'is-answer': s.phase === 'answer',
                        'is-correct': s.phase === 'feedback' && fb.correct,
                        'is-wrong': s.phase === 'feedback' && !fb.correct,
                      },
                    ]"
                    role="group"
                    aria-label="答案输入行，直接在这个词上打字"
                    @click="focusAnswer"
                  >
                    <span v-if="s.phase === 'answer' && caretPos === 0" class="wt-caret" aria-hidden="true"></span>
                    <template v-for="(c, i) in typingCells" :key="i">
                      <span class="wt-c" :class="['wt-' + c.state, { 'wt-gap': c.gap, 'wt-extra': c.extra }]">{{ c.gap ? ' ' : c.ch }}</span>
                      <span v-if="s.phase === 'answer' && caretPos === i + 1" class="wt-caret" aria-hidden="true"></span>
                    </template>
                    <input
                      ref="answerInput"
                      v-model="input"
                      class="wt-capture"
                      type="text"
                      autocomplete="off"
                      autocapitalize="off"
                      autocorrect="off"
                      spellcheck="false"
                      :disabled="s.phase !== 'answer'"
                      aria-label="直接在这个词上输入答案"
                      @keydown="onTypingKey"
                    />
                  </div>

                  <!-- 说明文字 -->
                  <p v-if="s.phase === 'answer'" class="rq-sub">
                    <button
                      v-if="promptType !== 'dictation'"
                      class="rq-inline-speak"
                      :title="`播放发音（${appState.settings.shortcuts.speak}）`"
                      @click="speakCurrent"
                    >
                      <AppIcon name="speaker" :size="16" /> {{ promptType === 'recall' ? '听考点词' : '听发音' }}
                    </button>
                    <span v-if="promptType === 'follow'">照着这个词，直接在字母上敲出来（打对的字母原地变绿）</span>
                    <span v-else-if="promptType === 'dictation'">在原位置写出听到的替换词</span>
                    <span v-else-if="recallAllNow">在下面直接写出这个替换词（共 {{ currentReps.length }} 个，按顺序）</span>
                    <span v-else>在下面直接写出任意一个被词库接受的替换词（全部替换词已隐藏）</span>
                  </p>
                  <p v-if="promptType === 'dictation' && !speechSupported" class="note-warn">
                    <AppIcon name="info" :size="14" />
                    当前浏览器不支持语音合成，听写已自动改为显示目标词文本。
                  </p>
                </div>

                <!-- 作答区：提示与操作按钮（打字位置就在上面的单词行，不再单独开拼写框） -->
                <div v-if="s.phase === 'answer'" class="rq-answer">
                  <div v-if="hintText" class="hint-line">
                    <AppIcon name="bulb" :size="15" />
                    <span>拼写提示（{{ hintLevel }}/{{ hintMax }}）：</span>
                    <code class="hint-code">{{ hintText }}</code>
                  </div>
                  <p class="zone-hint">
                    {{ promptTip }} · 直接在单词上打字，打完按 <kbd>空格</kbd> 提交
                  </p>
                  <div class="zone-actions">
                    <button v-if="showHintButton" class="btn btn-outline btn-sm" @click="hint">
                      <AppIcon name="bulb" :size="14" /> 拼写提示 <kbd>{{ appState.settings.shortcuts.hint }}</kbd>
                    </button>
                    <button class="btn btn-outline btn-sm" @click="showAnswer">
                      <AppIcon name="eye" :size="14" /> 显示答案 <kbd>{{ appState.settings.shortcuts.showAnswer }}</kbd>
                    </button>
                    <button class="btn btn-outline btn-sm" @click="skipQuestion">
                      <AppIcon name="skip" :size="14" /> 跳过 <kbd>{{ appState.settings.shortcuts.skip }}</kbd>
                    </button>
                  </div>
                </div>

                <!-- 反馈区 -->
                <div v-else class="rq-feedback" :class="fb.correct ? 'fb-correct' : 'fb-wrong'">
                  <div class="fb-head">
                    <span v-if="fb.correct" class="fb-badge ok">
                      <AppIcon name="check-circle" :size="21" /> 命中：{{ fb.matched }}
                    </span>
                    <span v-else class="fb-badge bad">
                      <AppIcon name="x-circle" :size="21" /> 未命中当前词库答案
                    </span>
                  </div>

                  <p v-if="promptType === 'follow' && !fb.correct" class="fb-note">
                    这是跟写题：要照着上面的词原样写出来才算命中，写别的近义词不算错，但本题不得分。
                  </p>
                  <p v-if="promptType === 'dictation' && !fb.correct" class="fb-note">
                    这是听写题：要把你听到的那个替换词原样写出来才算命中，写别的近义词不算错，但本题不得分。
                  </p>
                  <p v-if="promptType === 'recall' && !recallAllNow && !fb.correct" class="fb-note">
                    这不代表你的表达在英语中一定错误，只是不在当前词库的预设答案内；你可以把它手动加入该词的可接受答案。
                  </p>
                  <p v-if="promptType === 'recall' && recallAllNow && !fb.correct" class="fb-note">
                    默写“必须写出全部替换词”已开启：同一考点词的 {{ currentReps.length }} 个替换词按顺序逐个考，第
                    {{ currentRepIdx + 1 }} 个没写对，这一题按未命中处理并已记入错词本。
                  </p>
                  <p v-if="fb.viaShowAnswer" class="fb-note">已显示答案，本题按“未命中”处理并已加入错词本。</p>

                  <!-- 我的答案 -->
                  <div class="fb-row">
                    <span class="fb-label">我的答案</span>
                    <span class="fb-myanswer" :class="{ blank: !fb.input.trim(), ok: fb.correct, bad: !fb.correct && !!fb.input.trim() }">
                      {{ fb.input.trim() || '（未作答）' }}
                    </span>
                    <button v-if="canAddAccepted" class="btn btn-sm btn-outline" @click="acceptMyAnswer">
                      <AppIcon name="plus" :size="13" /> 把我的答案加入可接受答案
                    </button>
                  </div>

                  <!-- 答案与例句 -->
                  <template v-if="revealed">
                    <div class="fb-block">
                      <div class="fb-label">全部高频替换词（{{ currentReps.length }}）</div>
                      <div class="chips">
                        <span v-for="r in currentReps" :key="r" class="chip" :class="{ 'chip-hit': isHitChip(r) }">
                          {{ r }}
                        </span>
                      </div>
                      <p v-if="currentEntry.accepted.length" class="tiny faint" style="margin-top: 6px">
                        此前手动追加的可接受答案：{{ currentEntry.accepted.join(' / ') }}
                      </p>
                    </div>

                    <div v-if="currentEntry.example || currentEntry.exampleZh || currentEntry.exampleReplaced" class="fb-block example-block">
                      <div class="fb-label example-label">
                        <span>例句</span>
                        <button v-if="currentEntry.example || currentEntry.exampleReplaced" class="icon-btn" title="朗读例句" @click="speakExample">
                          <AppIcon name="speaker" :size="16" />
                        </button>
                      </div>
                      <p v-if="currentEntry.example" class="ex-en">{{ currentEntry.example }}</p>
                      <p v-if="currentEntry.exampleZh" class="ex-zh">{{ currentEntry.exampleZh }}</p>
                      <p v-if="currentEntry.exampleReplaced" class="ex-replaced">
                        <span class="tag tag-primary">替换后</span>
                        <span>{{ currentEntry.exampleReplaced }}</span>
                      </p>
                    </div>

                    <div v-if="currentEntry.source || currentEntry.note" class="fb-meta tiny faint">
                      <span v-if="currentEntry.source">来源：{{ currentEntry.source }}</span>
                      <span v-if="currentEntry.note">备注：{{ currentEntry.note }}</span>
                    </div>
                  </template>
                  <p v-else class="fb-reveal-hint">按 <kbd>空格</kbd> 查看答案与全部高频替换词</p>

                  <div class="fb-next">
                    <span class="fb-next-hint">
                      <template v-if="appState.settings.autoNext && fb.correct">答对了，马上进入下一题…</template>
                      <template v-else>按 <kbd>空格</kbd> {{ revealed ? nextLabel : '查看答案' }}</template>
                    </span>
                    <button class="btn btn-primary" @click="advance">
                      {{ revealed ? nextLabel : '查看答案' }}
                      <AppIcon name="arrow-right" :size="16" />
                    </button>
                  </div>
                </div>
              </section>
            </Transition>
          </template>

          <!-- 板块结算 -->
          <section v-else-if="s.phase === 'stage-done'" class="stage-done card card-pad">
            <div class="rr-head">
              <div class="rr-badge" :class="{ warn: !!lastStageStat && lastStageStat.firstWrong > 0 }">
                <AppIcon :name="lastStageStat && lastStageStat.firstWrong > 0 ? 'flag' : 'check-circle'" :size="28" />
              </div>
              <div>
                <h2>{{ stageDoneTitle(lastStageStat?.label || currentStageLabel) }}</h2>
                <p class="muted small">
                  {{ planLabel }} · 第 {{ s.stageIndex + 1 }}/{{ stageCount }} 环节 · 本环节 {{ lastStageStat?.total ?? 0 }} 题 · 用时
                  {{ formatDuration(lastStageStat?.durationMs ?? 0) }}
                </p>
              </div>
            </div>

            <div v-if="lastStageStat" class="rr-stats">
              <div class="rr-cell">
                <b class="ok">{{ lastStageStat.firstCorrect }}</b>
                <span>首次命中</span>
              </div>
              <div class="rr-cell">
                <b class="bad">{{ lastStageStat.firstWrong }}</b>
                <span>未命中</span>
              </div>
              <div class="rr-cell">
                <b>{{ lastStageStat.skipped }}</b>
                <span>跳过</span>
              </div>
              <div class="rr-cell">
                <b>{{ lastStageStat.attempts }}</b>
                <span>作答次数</span>
              </div>
            </div>

            <p v-if="lastStageStat && lastStageStat.firstWrong > 0" class="rr-note">
              <AppIcon name="flag" :size="15" />
              这个板块有 {{ lastStageStat.firstWrong }} 题没写对，对应的考点词已记入错词本，并会在最后的「复习」板块整组排在最前面重考。
            </p>
            <p v-else class="rr-note">
              <AppIcon name="check-circle" :size="15" />
              这个板块全部写对。接下来的板块会换一种提示方式再考一遍，帮你把短期记忆变成长期记忆。
            </p>

            <div v-if="nextStageMeta && nextStageKey" class="sd-next">
              <div class="sd-next-info">
                <div class="sd-next-title">
                  <span class="tag tag-primary">下一环节 · {{ s.stageIndex + 2 }}/{{ stageCount }}</span>
                  <b>{{ nextStageLabel }}</b>
                  <span class="faint small">{{ nextStageMeta.short }}</span>
                </div>
                <p>{{ nextStageMeta.desc }}</p>
                <p class="tiny faint">{{ nextStageMeta.tip }}</p>
              </div>
              <button class="btn btn-primary btn-lg" @click="nextStage">
                进入{{ nextStageLabel }}
                <AppIcon name="arrow-right" :size="18" />
              </button>
            </div>

            <div class="sd-foot">
              <button class="btn btn-ghost btn-sm" @click="endRound">保存并退出，下次接着学</button>
            </div>
          </section>

          <!-- 本轮结果 -->
          <section v-else-if="s.phase === 'result'" class="rr-card card card-pad">
            <div class="rr-head">
              <div class="rr-badge" :class="{ warn: !s.completedAll || roundTotals.skipped > 0 }">
                <AppIcon :name="s.completedAll ? 'check-circle' : 'flag'" :size="30" />
              </div>
              <div>
                <h2>本轮学习完成</h2>
                <p class="muted small">
                  完整学习报告 · {{ planLabel }} · {{ stagePlan.map((p) => p.label).join(' → ') }} · 本轮 {{ s.wordIds.length }} 个考点词（{{ repTotal }} 个替换词）· 用时
                  {{ formatDuration(roundTotals.durationMs) }}
                </p>
              </div>
            </div>

            <div class="report-save-bar" :class="{ saved: isCurrentReportSaved }">
              <template v-if="isCurrentReportSaved">
                <span><AppIcon name="check-circle" :size="16" /> 完整学习报告已保存到本机「学习报告」页</span>
                <router-link :to="reportPageLink" class="btn btn-sm btn-outline">查看学习报告</router-link>
              </template>
              <template v-else>
                <span><AppIcon name="info" :size="16" /> 已关闭自动保存：这份报告暂只在本页显示，刷新前可手动保存。</span>
                <button id="save-report-manual" class="btn btn-sm btn-primary" @click="saveReportManually">保存这份学习报告</button>
              </template>
            </div>

            <div class="rr-stats">
              <div class="rr-cell">
                <b class="ok">{{ roundTotals.firstCorrect }}</b>
                <span>首次命中</span>
              </div>
              <div class="rr-cell">
                <b class="bad">{{ roundTotals.firstWrong }}</b>
                <span>未命中</span>
              </div>
              <div class="rr-cell">
                <b>{{ roundTotals.firstCorrect + roundTotals.firstWrong > 0 ? Math.round(roundTotals.accuracy * 100) + '%' : '—' }}</b>
                <span>首次正确率</span>
              </div>
              <div class="rr-cell">
                <b>{{ roundTotals.attempts }}</b>
                <span>总作答次数</span>
              </div>
              <div class="rr-cell">
                <b>{{ formatDuration(roundTotals.durationMs) }}</b>
                <span>总用时</span>
              </div>
            </div>

            <div class="stage-table-wrap">
              <div class="fb-label">各板块 / 各遍复习分别怎么样（共 {{ s.stages.length }} 个已完成环节）</div>
              <table class="stage-table">
                <thead>
                  <tr>
                    <th>板块</th>
                    <th>题目数</th>
                    <th>首次命中</th>
                    <th>未命中</th>
                    <th>跳过</th>
                    <th>作答次数</th>
                    <th>用时</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(row, i) in s.stages" :key="(row.label ?? row.stage) + '-' + i">
                    <td><b class="st-name">{{ row.label || ROUND_STAGE_META[row.stage].name }}</b></td>
                    <td>{{ row.total }}</td>
                    <td class="ok">{{ row.firstCorrect }}</td>
                    <td class="bad">{{ row.firstWrong }}</td>
                    <td>{{ row.skipped }}</td>
                    <td>{{ row.attempts }}</td>
                    <td>{{ formatDuration(row.durationMs) }}</td>
                  </tr>
                  <tr v-if="!s.stages.length">
                    <td colspan="7" class="faint">本轮还没有完成任何板块。</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div v-if="roundWrongIds.length" class="rr-review">
              <div class="fb-label">本轮没写对过的词（{{ roundWrongIds.length }} 个）—— 已进入错词本</div>
              <div class="review-list">
                <div v-for="id in roundWrongIds" :key="id" class="review-item">
                  <span class="review-word">{{ reportWordText(id) }}</span>
                  <span class="review-arrow"><AppIcon name="swap" :size="14" /></span>
                  <span class="review-reps">{{ reportRepsText(id) }}</span>
                </div>
              </div>
            </div>
            <p v-else-if="s.stages.length" class="rr-note good">
              <AppIcon name="check-circle" :size="15" />
              本轮每一个替换词在每一个板块里都写对了，没有新增错词。
            </p>

            <div class="rr-actions">
              <button v-if="roundWrongIds.length" class="btn btn-primary btn-lg" @click="retryWrongRound">
                <AppIcon name="refresh" :size="17" /> 只练本轮错词（{{ roundWrongIds.length }} 个考点词，再来一轮）
              </button>
              <button class="btn btn-lg" :class="roundWrongIds.length ? 'btn-outline' : 'btn-primary'" @click="repeatRound">
                <AppIcon name="refresh" :size="17" /> 再来一轮（同样 {{ s.wordIds.length }} 个考点词）
              </button>
              <button class="btn btn-outline btn-lg" @click="nextChapter">
                下一组 <AppIcon name="arrow-right" :size="17" />
              </button>
              <router-link to="/reports" class="btn btn-ghost btn-lg">学习报告</router-link>
              <router-link to="/" class="btn btn-ghost btn-lg">返回首页</router-link>
            </div>
            <p class="tiny faint rr-foot">
              “只练本轮错词”= 只拿本轮没写对过的考点词，整组替换词重新走一遍 {{ stagePlan.map((p) => p.label).join(' → ') }}；“再来一轮”= 同样的考点词再来一遍，每组替换词都会全部重练；
              “下一组”= {{ s.plan === 'smart' ? '按智能模式再取一批考点词' : '自由模式进入下一组' }}。
            </p>
          </section>
        </main>

        <!-- 右侧：本轮词表（TypeWords 式，同一考点词的替换词成组列在一起） -->
        <aside v-if="s.phase !== 'result'" class="round-side card">
          <div class="side-head">
            <div>
              <b>{{ stageBoardTitle }}</b>
              <span class="faint small">第 {{ s.stageIndex + 1 }}/{{ stageCount }} 环节 · {{ s.wordIds.length }} 个考点词 · {{ stageTotal }} 题</span>
            </div>
            <span class="side-say" :title="`播放当前题发音（${appState.settings.shortcuts.speak}）`" @click="speakCurrent">
              <AppIcon name="speaker" :size="17" />
            </span>
          </div>
          <ol class="word-list">
            <li
              v-for="(id, idx) in sideWordIds"
              :key="id"
              class="wg"
              :class="'ws-' + (groupState(id) || 'todo')"
            >
              <div class="wg-head">
                <span class="wi-idx">{{ idx + 1 }}</span>
                <span class="wi-body">
                  <span class="wi-word">
                    {{ wordMap.get(id)?.word }}
                    <em v-if="appState.settings.showPhonetic && wordMap.get(id)?.phonetic" class="wi-ph">{{ wordMap.get(id)?.phonetic }}</em>
                  </span>
                  <span class="wi-meaning">{{ wordMap.get(id)?.meaning }}</span>
                </span>
                <span class="wi-state">
                  <AppIcon v-if="groupState(id) === 'ok'" name="check" :size="15" />
                  <AppIcon v-else-if="groupState(id) === 'bad'" name="x" :size="15" />
                  <AppIcon v-else-if="groupState(id) === 'skip'" name="skip" :size="14" />
                  <span v-else-if="groupState(id) === 'current'" class="wi-current-dot"></span>
                </span>
              </div>
              <ul class="wg-reps">
                <li
                  v-for="(rep, j) in s.reps[id] || []"
                  :key="j"
                  class="rep-item"
                  :class="'ws-' + (repState(id, j) || 'todo')"
                >
                  <span class="rep-mark" aria-hidden="true"></span>
                  <span class="rep-text">{{ rep }}</span>
                  <AppIcon v-if="repState(id, j) === 'ok'" name="check" :size="12" />
                  <AppIcon v-else-if="repState(id, j) === 'bad'" name="x" :size="12" />
                </li>
              </ul>
            </li>
          </ol>
          <p class="side-foot tiny faint">
            同一个考点词的替换词在这一组里连续练：跟写、听写逐个替换词出题；有替换词答错或跳过的考点词，会在「复习」板块整组排到最前面。
          </p>
        </aside>
      </div>

      <!-- 底部进度条（TypeWords 式） -->
      <div v-if="s.phase === 'answer' || s.phase === 'feedback'" class="round-bottom">
        <div class="rb-cell rb-count">
          <b>{{ stageDoneCount }}</b>
          <span>/ {{ stageTotal }} 题</span>
        </div>
        <span class="rb-sep"></span>
        <div class="rb-cell">
          <AppIcon name="clock" :size="15" />
          <span>{{ formatDuration(elapsed) }}</span>
        </div>
        <div class="rb-progress">
          <div class="rb-bar"><div class="rb-fill" :style="{ width: stagePct + '%' }"></div></div>
        </div>
        <div class="rb-cell rb-stage">
          <span class="rb-dot"></span>
          <span>第 {{ s.stageIndex + 1 }}/{{ stageCount }} 环节 · {{ currentStageLabel }}</span>
        </div>
        <div class="rb-keys">
          <span><kbd>空格</kbd> 提交</span><span><kbd>Enter</kbd> 也可</span>
          <span><kbd>{{ appState.settings.shortcuts.skip }}</kbd> 跳过</span>
          <span><kbd>{{ appState.settings.shortcuts.showAnswer }}</kbd> 答案</span>
          <span><kbd>{{ appState.settings.shortcuts.speak }}</kbd> 发音</span>
        </div>
      </div>
    </template>

    <!-- 加载占位 -->
    <div v-else class="card card-pad empty-card">
      <div class="empty"><p>正在准备本轮学习…</p></div>
    </div>
  </div>
</template>

<style scoped>
.report-save-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin: 16px 0 4px;
  padding: 11px 14px;
  border-radius: 12px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  font-size: 13px;
  color: var(--text-2);
}
.report-save-bar > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.report-save-bar.saved {
  background: var(--primary-soft);
  border-color: color-mix(in srgb, var(--primary) 30%, transparent);
  color: var(--text);
}

.round-page {
  width: 100%;
  max-width: 1080px;
  margin: 0 auto;
  padding: 18px 16px 36px;
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

/* ---------- 顶部条 ---------- */
.round-top {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}
.round-title {
  display: flex;
  flex-direction: column;
  line-height: 1.25;
  min-width: 0;
}
.round-title b {
  font-size: 16px;
}
.stage-steps {
  display: flex;
  align-items: center;
  gap: 4px;
  list-style: none;
  margin: 0 auto;
  padding: 4px;
  border-radius: 999px;
  background: var(--surface);
  border: 1px solid var(--border);
  flex-wrap: wrap;
}
.stage-step {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 11px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-3);
  white-space: nowrap;
}
.step-no {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 17px;
  height: 17px;
  border-radius: 50%;
  background: var(--surface-3);
  color: var(--text-2);
  font-size: 11px;
  font-weight: 700;
}
.stage-step.active {
  background: var(--primary-soft);
  color: var(--primary);
}
.stage-step.active .step-no {
  background: var(--primary);
  color: var(--on-primary);
}
.stage-step.done {
  color: var(--success);
}
.stage-step.done .step-no {
  background: var(--success-soft);
  color: var(--success);
}

/* ---------- 主体两栏 ---------- */
.round-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 290px;
  gap: 18px;
  align-items: start;
  flex: 1;
  min-width: 0;
}
.round-grid.is-result {
  grid-template-columns: minmax(0, 1fr);
  max-width: 880px;
  width: 100%;
  margin: 0 auto;
}
.round-main {
  min-width: 0;
}

/* ---------- 题目卡片 ---------- */
.rq-card {
  background: var(--surface);
  border: 1.5px solid var(--border);
  border-radius: 22px;
  box-shadow: var(--shadow-sm);
  padding: 18px 26px 24px;
  min-height: 430px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
  overflow: hidden;
}
.rq-card.is-correct {
  border-color: var(--success);
  box-shadow: 0 0 0 4px var(--success-soft), var(--shadow-md);
  animation: popCorrect 0.32s ease;
}
.rq-card.is-wrong {
  border-color: var(--danger);
  box-shadow: 0 0 0 4px var(--danger-soft), var(--shadow-md);
  animation: shake 0.36s ease;
}
@keyframes popCorrect {
  0% {
    transform: scale(1);
  }
  40% {
    transform: scale(1.012);
  }
  100% {
    transform: scale(1);
  }
}
@keyframes shake {
  0%,
  100% {
    transform: translateX(0);
  }
  20% {
    transform: translateX(-6px);
  }
  40% {
    transform: translateX(6px);
  }
  60% {
    transform: translateX(-4px);
  }
  80% {
    transform: translateX(4px);
  }
}
.rq-tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.rq-tags {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.rq-iconbtns {
  display: flex;
  align-items: center;
  gap: 4px;
}

/* 考点词上下文 */
.rq-context {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 14px;
  border-radius: 12px;
  background: var(--surface-2);
  text-align: center;
}
.rq-context-label {
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--text-3);
}
.rq-context-word {
  font-size: 17px;
  font-weight: 800;
  color: var(--text);
  overflow-wrap: anywhere;
}
.rq-context-meaning {
  font-size: 13.5px;
  color: var(--text-2);
}

/* 主视觉 */
.rq-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 12px;
  padding: 10px 0 4px;
  min-height: 150px;
}
.rq-big {
  font-size: clamp(34px, calc(var(--card-font-size) * 1.5), 68px);
  font-weight: 800;
  letter-spacing: -0.01em;
  line-height: 1.15;
  overflow-wrap: anywhere;
  max-width: 100%;
}
.rq-typed .tc {
  transition: color 0.08s ease;
}
.rq-typed .tc-pending {
  color: var(--text-3);
}
.rq-typed .tc-ok {
  color: var(--success);
}
.rq-typed .tc-bad {
  color: var(--danger);
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 6px;
}

/* 考点词分组标记：这是该考点词第几个替换词 */
.rq-group-pos {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--primary-soft);
  color: var(--primary);
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}
.rq-recall-order {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: center;
}

/* ---------- 原地键入（TypeWords 式）：直接在单词上写，不再单独开拼写框 ---------- */
.wt-line {
  position: relative;
  display: inline-flex;
  align-items: baseline;
  justify-content: center;
  flex-wrap: wrap;
  max-width: 100%;
  min-height: 1.3em;
  padding: 2px 14px 6px;
  border-radius: 12px;
  cursor: text;
  font-family: Georgia, 'Times New Roman', 'Songti SC', 'SimSun', serif;
  font-size: clamp(40px, calc(var(--card-font-size) * 1.72), 76px);
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: 0.04em;
  color: var(--text);
  transition: background-color 0.15s ease;
  user-select: none;
}
.wt-line:hover {
  background: color-mix(in srgb, var(--surface-3) 55%, transparent);
}
.wt-line:focus-within {
  background: color-mix(in srgb, var(--surface-3) 70%, transparent);
}
.wt-line.wt-mode-blank,
.wt-line.wt-mode-free {
  min-width: min(100%, 340px);
  padding-bottom: 10px;
}
.wt-c {
  display: inline-block;
  transition: color 0.08s ease;
}
.wt-pending {
  color: var(--text-3);
  font-weight: 500;
}
.wt-mode-ghost .wt-pending {
  color: color-mix(in srgb, var(--text) 46%, transparent);
}
.wt-mode-blank .wt-pending {
  letter-spacing: 0.02em;
}
.wt-mode-free .wt-pending {
  color: color-mix(in srgb, var(--text-3) 55%, transparent);
  font-weight: 400;
}
.wt-typed {
  color: var(--text);
}
.wt-ok {
  color: var(--success);
}
.wt-bad {
  color: var(--danger);
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 8px;
}
.wt-gap {
  min-width: 0.5em;
  height: 0.84em;
  margin: 0 0.06em;
  border-bottom: 3px solid var(--border-strong);
}
.wt-gap.wt-ok {
  border-bottom-color: var(--success);
}
.wt-gap.wt-bad {
  border-bottom-color: var(--danger);
  text-decoration: none;
}
.wt-mode-ghost .wt-gap.wt-pending {
  border-bottom-color: transparent;
}
.wt-extra {
  opacity: 0.9;
}
.wt-caret {
  display: inline-block;
  align-self: center;
  width: 3px;
  height: 0.9em;
  margin: 0 1px;
  border-radius: 2px;
  background: var(--primary);
  transform: translateY(0.04em);
  animation: wtBlink 1s steps(2, start) infinite;
}
@keyframes wtBlink {
  0%,
  49% {
    opacity: 1;
  }
  50%,
  100% {
    opacity: 0;
  }
}
.wt-capture {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  opacity: 0;
  background: transparent;
  font-size: 16px; /* 不小于 16px，手机聚焦输入时不会自动放大页面 */
  cursor: text;
  caret-color: transparent;
}

/* 提交后：单词行收小一点，给下面的反馈区腾地方，尽量一屏看完 */
.rq-card.is-feedback .rq-main {
  flex: none;
  min-height: 0;
  padding: 0;
  gap: 6px;
}
.rq-card.is-feedback .wt-line {
  font-size: clamp(30px, calc(var(--card-font-size) * 1.15), 50px);
  padding-bottom: 4px;
}
.rq-card.is-feedback .rq-word {
  font-size: clamp(28px, calc(var(--card-font-size) * 1.1), 46px);
}
.rq-card.is-feedback .rq-meaning {
  font-size: 15px;
}
.rq-card.is-feedback .rq-recall-order {
  display: none;
}
.rq-card.is-feedback .rq-speak-btn {
  width: 56px;
  height: 56px;
}
.rq-card.is-feedback .rq-dict-tip {
  display: none;
}
.rq-word {
  font-size: clamp(34px, calc(var(--card-font-size) * 1.5), 64px);
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1.15;
  overflow-wrap: anywhere;
  max-width: 100%;
}
.rf-follow-done {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 0 2px;
}
.rq-meaning {
  font-size: 18px;
  color: var(--text-2);
  max-width: 560px;
  overflow-wrap: anywhere;
}
.rq-sub {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 13px;
  color: var(--text-2);
  margin: 0;
}
.rq-inline-speak {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text-2);
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 12.5px;
  font-weight: 600;
}
.rq-inline-speak:hover {
  color: var(--primary);
  border-color: var(--primary);
}
.rq-speak-btn {
  width: 88px;
  height: 88px;
  border-radius: 50%;
  border: 2px solid var(--primary);
  background: var(--primary-soft);
  color: var(--primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
}
.rq-speak-btn:hover {
  transform: scale(1.04);
  box-shadow: 0 0 0 6px var(--primary-soft);
}
.rq-speak-btn:active {
  transform: scale(0.97);
}
.rq-speak-btn.active {
  background: var(--primary);
  color: var(--on-primary);
}
.rq-dict-tip {
  font-size: 13.5px;
  color: var(--text-2);
}
.note-warn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--warn);
  background: var(--warn-soft);
  padding: 5px 11px;
  border-radius: 999px;
}

/* 作答区 */
.rq-answer {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.rq-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
  border: 1.5px solid var(--border-strong);
  border-radius: 16px;
  background: var(--surface-2);
  padding: 0 14px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
}
.rq-input-wrap:focus-within {
  border-color: var(--primary);
  background: var(--surface);
  box-shadow: 0 0 0 4px var(--primary-soft);
}
.rq-input-wrap.is-match {
  border-color: var(--success);
  background: var(--success-soft);
}
.rq-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  outline: none;
  padding: 16px 8px 16px 0;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: 0.01em;
  text-align: center;
}
.rq-input::placeholder {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-3);
  letter-spacing: 0;
}
.rq-input-wrap.is-match .rq-input {
  color: var(--success);
}
.rq-enter-hint {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--text-3);
  white-space: nowrap;
}
.zone-hint {
  text-align: center;
  font-size: 12.5px;
  color: var(--text-3);
}
.zone-actions {
  display: flex;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
}
.hint-line {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 13px;
  color: var(--text-2);
  flex-wrap: wrap;
}
.hint-code {
  font-family: var(--mono);
  font-size: 14px;
  letter-spacing: 0.14em;
  padding: 2px 10px;
  border-radius: 8px;
  background: var(--surface-3);
  color: var(--text);
  overflow-wrap: anywhere;
}

/* 默写“全部写出”的填空 */
.slots {
  display: grid;
  grid-template-columns: repeat(var(--cols, 1), minmax(0, 1fr));
  gap: 8px;
}
.slot-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.slot-no {
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--surface-3);
  color: var(--text-2);
  font-size: 12px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.slot-input {
  flex: 1;
  min-width: 0;
  width: 100%;
  border: 1.5px solid var(--border-strong);
  border-radius: 12px;
  background: var(--surface-2);
  padding: 11px 12px;
  font-size: 17px;
  font-weight: 600;
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.slot-input:focus {
  border-color: var(--primary);
  background: var(--surface);
  box-shadow: 0 0 0 3px var(--primary-soft);
}

/* ---------- 反馈区 ---------- */
.rq-feedback {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px 16px;
  border-radius: 16px;
  animation: fbIn 0.22s ease;
}
.rq-feedback.fb-correct {
  background: var(--success-soft);
  border: 1px solid color-mix(in srgb, var(--success) 28%, transparent);
}
.rq-feedback.fb-wrong {
  background: var(--danger-soft);
  border: 1px solid color-mix(in srgb, var(--danger) 26%, transparent);
}
@keyframes fbIn {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
.fb-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.fb-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 800;
  font-size: 16px;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.fb-badge.ok {
  color: var(--success);
}
.fb-badge.bad {
  color: var(--danger);
}
.fb-note {
  font-size: 12.5px;
  color: var(--text-2);
  line-height: 1.65;
}
.fb-exact-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}
.fb-exact-word {
  font-size: 26px;
  font-weight: 800;
  letter-spacing: -0.01em;
  overflow-wrap: anywhere;
}
.fb-exact-diff {
  font-size: 12.5px;
  color: var(--text-2);
  overflow-wrap: anywhere;
}
.fb-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.fb-label {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-3);
  letter-spacing: 0.04em;
}
.fb-myanswer {
  font-size: 17px;
  font-weight: 700;
  padding: 3px 12px;
  border-radius: 10px;
  background: var(--surface);
  overflow-wrap: anywhere;
  max-width: 100%;
}
.fb-myanswer.ok {
  color: var(--success);
}
.fb-myanswer.bad {
  color: var(--danger);
  text-decoration: line-through;
  text-decoration-thickness: 2px;
}
.fb-myanswer.blank {
  color: var(--text-3);
  font-weight: 500;
  text-decoration: none;
}
.fb-slots {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.fb-slot-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 14px;
}
.fb-slot-input {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-weight: 700;
  padding: 2px 10px;
  border-radius: 8px;
  background: var(--surface);
  overflow-wrap: anywhere;
}
.fb-slot-input.ok {
  color: var(--success);
}
.fb-slot-input.bad {
  color: var(--danger);
}
.fb-slot-expected {
  color: var(--text);
}
.fb-block {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 10px 12px;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.chip {
  display: inline-flex;
  align-items: center;
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--surface-3);
  border: 1px solid var(--border);
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
  overflow-wrap: anywhere;
}
.chip-hit {
  background: var(--success-soft);
  border-color: var(--success);
  color: var(--success);
}
.example-label {
  display: flex;
  align-items: center;
  gap: 4px;
}
.ex-en {
  font-size: 15px;
  color: var(--text);
  margin-top: 4px;
  overflow-wrap: anywhere;
}
.ex-zh {
  font-size: 13.5px;
  color: var(--text-2);
  margin-top: 2px;
}
.ex-replaced {
  display: flex;
  align-items: baseline;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 13.5px;
  color: var(--text-2);
  margin-top: 6px;
  overflow-wrap: anywhere;
}
.fb-meta {
  display: flex;
  gap: 14px;
  flex-wrap: wrap;
}
.fb-reveal-hint {
  text-align: center;
  font-size: 13px;
  color: var(--text-2);
  padding: 4px 0;
}
.fb-next {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: 2px;
}
.fb-next-hint {
  font-size: 12.5px;
  color: var(--text-2);
}

/* ---------- 板块结算 & 本轮结果 ---------- */
.stage-done,
.rr-card {
  border-radius: 22px;
  box-shadow: var(--shadow-sm);
}
.rr-head {
  display: flex;
  align-items: center;
  gap: 14px;
}
.rr-head h2 {
  font-size: 22px;
  font-weight: 800;
}
.rr-badge {
  flex: none;
  width: 56px;
  height: 56px;
  border-radius: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--success-soft);
  color: var(--success);
}
.rr-badge.warn {
  background: var(--warn-soft);
  color: var(--warn);
}
.rr-stats {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
  margin-top: 18px;
}
.stage-done .rr-stats {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.rr-cell {
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 12px 8px;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.rr-cell b {
  font-size: 22px;
  font-weight: 800;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.rr-cell b.ok {
  color: var(--success);
}
.rr-cell b.bad {
  color: var(--danger);
}
.rr-cell span {
  font-size: 12px;
  color: var(--text-2);
}
.rr-note {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin-top: 14px;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--surface-2);
  font-size: 13px;
  color: var(--text-2);
  line-height: 1.6;
}
.rr-note :deep(svg) {
  flex: none;
  margin-top: 2px;
}
.rr-note.good {
  background: var(--success-soft);
  color: var(--success);
}
.sd-next {
  margin-top: 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 14px 16px;
  border-radius: 16px;
  background: var(--primary-soft);
  border: 1px solid color-mix(in srgb, var(--primary) 24%, transparent);
}
.sd-next-info {
  flex: 1;
  min-width: 220px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13.5px;
  color: var(--text-2);
}
.sd-next-title {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.sd-next-title b {
  font-size: 17px;
  color: var(--text);
}
.sd-foot {
  margin-top: 12px;
  display: flex;
  justify-content: center;
}
.stage-table-wrap {
  margin-top: 18px;
  overflow-x: auto;
}
.stage-table {
  width: 100%;
  border-collapse: collapse;
  margin-top: 8px;
  font-size: 13.5px;
  min-width: 520px;
}
.stage-table th,
.stage-table td {
  padding: 8px 10px;
  text-align: center;
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}
.stage-table th {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-3);
  background: var(--surface-2);
}
.stage-table td {
  font-variant-numeric: tabular-nums;
}
.stage-table td.ok {
  color: var(--success);
  font-weight: 700;
}
.stage-table td.bad {
  color: var(--danger);
  font-weight: 700;
}
.st-name {
  color: var(--text);
}
.rr-review {
  margin-top: 16px;
}
.review-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
}
.review-item {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--surface-2);
  font-size: 14px;
}
.review-word {
  font-weight: 800;
  color: var(--text);
}
.review-arrow {
  color: var(--text-3);
  display: inline-flex;
}
.review-reps {
  color: var(--text-2);
  overflow-wrap: anywhere;
}
.rr-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 18px;
}
.rr-foot {
  margin-top: 10px;
  line-height: 1.65;
}

/* ---------- 右侧词表 ---------- */
.round-side {
  border-radius: 18px;
  padding: 14px 12px 12px;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 4px 10px;
  border-bottom: 1px solid var(--border);
}
.side-head > div {
  display: flex;
  flex-direction: column;
  line-height: 1.3;
  min-width: 0;
}
.side-head b {
  font-size: 14px;
}
.side-say {
  flex: none;
  width: 30px;
  height: 30px;
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-2);
  cursor: pointer;
}
.side-say:hover {
  background: var(--surface-3);
  color: var(--primary);
}
.word-list {
  list-style: none;
  margin: 0;
  padding: 8px 2px 4px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
  flex: 1;
  min-height: 0;
}
.word-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 11px;
  border: 1px solid transparent;
  background: var(--surface-2);
  min-width: 0;
}
.wi-idx {
  flex: none;
  width: 20px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--text-3);
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.wi-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  line-height: 1.35;
}
.wi-word {
  font-size: 14px;
  font-weight: 700;
  color: var(--text);
  overflow-wrap: anywhere;
}
.wi-ph {
  font-style: normal;
  font-weight: 500;
  font-size: 11.5px;
  color: var(--text-3);
  margin-left: 5px;
}
.wi-meaning {
  font-size: 12px;
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wi-state {
  flex: none;
  width: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-3);
}
.ws-current {
  background: var(--warn-soft);
  border-color: color-mix(in srgb, var(--warn) 45%, transparent);
}
.ws-current .wi-word {
  color: var(--warn);
}
.wi-current-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--warn);
  animation: dotPulse 1.2s ease-in-out infinite;
}
@keyframes dotPulse {
  0%,
  100% {
    opacity: 0.35;
    transform: scale(0.8);
  }
  50% {
    opacity: 1;
    transform: scale(1);
  }
}
.ws-ok .wi-state {
  color: var(--success);
}
.ws-bad .wi-state {
  color: var(--danger);
}
.ws-bad {
  background: var(--danger-soft);
}
.ws-skip .wi-state {
  color: var(--warn);
}
/* 分组词表：一个考点词一组，组内列出它的全部替换词 */
.wg {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
  padding: 7px 9px 8px;
  border-radius: 12px;
  border: 1px solid transparent;
  background: var(--surface-2);
}
.wg-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.wg-reps {
  list-style: none;
  margin: 0;
  padding: 0 0 0 28px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.rep-item {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 2px 6px 2px 4px;
  border-radius: 7px;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--text-2);
}
.rep-mark {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--border-strong);
}
.rep-text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.rep-item.ws-current {
  background: var(--warn-soft);
  color: var(--warn);
  font-weight: 700;
}
.rep-item.ws-current .rep-mark {
  background: var(--warn);
  animation: dotPulse 1.2s ease-in-out infinite;
}
.rep-item.ws-ok {
  color: var(--success);
  font-weight: 600;
}
.rep-item.ws-ok .rep-mark {
  background: var(--success);
}
.rep-item.ws-bad {
  background: transparent;
  color: var(--danger);
  font-weight: 600;
}
.rep-item.ws-bad .rep-mark {
  background: var(--danger);
}
.rep-item.ws-skip {
  color: var(--warn);
}
.rep-item.ws-skip .rep-mark {
  background: var(--warn);
}
.wg.ws-current {
  background: var(--warn-soft);
  border-color: color-mix(in srgb, var(--warn) 45%, transparent);
}
.wg.ws-current .wi-word {
  color: var(--warn);
}
.wg.ws-ok {
  background: color-mix(in srgb, var(--success-soft) 70%, var(--surface-2));
}
.wg.ws-bad {
  background: var(--danger-soft);
  border-color: color-mix(in srgb, var(--danger) 22%, transparent);
}
.wg.ws-ok .wi-state {
  color: var(--success);
}
.wg.ws-bad .wi-state {
  color: var(--danger);
}
.wg.ws-skip .wi-state {
  color: var(--warn);
}
.side-foot {
  padding: 8px 4px 2px;
  border-top: 1px solid var(--border);
  line-height: 1.6;
}

/* ---------- 底部进度条 ---------- */
.round-bottom {
  position: sticky;
  bottom: 12px;
  z-index: 20;
  margin-top: 16px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  border-radius: 16px;
  background: color-mix(in srgb, var(--surface) 94%, transparent);
  backdrop-filter: blur(12px);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-md);
  flex-wrap: wrap;
}
.rb-cell {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  color: var(--text-2);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.rb-count b {
  font-size: 17px;
  color: var(--text);
}
.rb-sep {
  width: 1px;
  height: 18px;
  background: var(--border);
  flex: none;
}
.rb-progress {
  flex: 1;
  min-width: 90px;
}
.rb-bar {
  height: 6px;
  border-radius: 999px;
  background: var(--surface-3);
  overflow: hidden;
}
.rb-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--primary);
  transition: width 0.3s ease;
}
.rb-stage {
  font-weight: 700;
  color: var(--text);
}
.rb-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--primary);
}
.rb-keys {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--text-3);
  flex-wrap: wrap;
}

/* ---------- 空 / 加载 ---------- */
.empty-card {
  margin-top: 10px;
}

.q-fade-leave-active {
  transition: opacity 0.12s ease;
}
.q-fade-enter-from,
.q-fade-leave-to {
  opacity: 0;
}

/* ---------- 桌面端：整页不滚动，中间题目区自己滚，底部进度条固定在最下方（TypeWords 式） ---------- */
@media (min-width: 961px) {
  .round-page.is-fixed-page {
    flex: none;
    height: calc(100vh - 60px);
    padding-bottom: 20px;
    overflow: hidden;
  }
  .round-grid {
    flex: 1;
    min-height: 0;
    grid-template-rows: minmax(0, 1fr);
    align-items: stretch;
    overflow: hidden;
  }
  .round-grid.is-result {
    flex: none;
    grid-template-rows: auto;
    overflow: visible;
  }
  .round-main {
    height: 100%;
    overflow-y: auto;
    overflow-x: hidden;
    padding-right: 2px;
  }
  .round-grid.is-result .round-main {
    height: auto;
    overflow: visible;
  }
  .round-main > .rq-card {
    min-height: 100%;
  }
  .round-side {
    height: 100%;
    max-height: 100%;
  }
  .round-bottom {
    position: static;
    margin-top: 14px;
  }
}

/* ---------- 响应式 ---------- */
@media (max-width: 960px) {
  .round-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .round-side {
    order: 2;
  }
  .word-list {
    flex-direction: row;
    overflow-x: auto;
    overflow-y: hidden;
    padding-bottom: 6px;
  }
  .word-item,
  .wg {
    flex: none;
    width: 200px;
  }
  .rr-stats {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .stage-done .rr-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 640px) {
  .round-page {
    padding: 12px 10px 24px;
  }
  .round-top {
    gap: 8px;
  }
  .stage-steps {
    order: 3;
    width: 100%;
    margin: 0;
    justify-content: space-between;
  }
  .stage-step {
    padding: 4px 8px;
    font-size: 12.5px;
  }
  .rq-card {
    padding: 14px 14px 18px;
    min-height: 0;
    border-radius: 18px;
  }
  .rq-input {
    font-size: 20px;
  }
  .rq-big,
  .rq-word {
    font-size: 32px;
  }
  .wt-line {
    padding: 2px 6px 6px;
    font-size: clamp(32px, 10.5vw, 46px);
    letter-spacing: 0.02em;
  }
  .rq-enter-hint {
    display: none;
  }
  .rq-feedback {
    padding: 12px 12px 14px;
  }
  .fb-next {
    justify-content: stretch;
  }
  .fb-next .btn {
    flex: 1;
  }
  .slots {
    grid-template-columns: minmax(0, 1fr);
  }
  .rr-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .rb-keys {
    display: none;
  }
  .round-bottom {
    gap: 8px;
    padding: 9px 12px;
  }
  .fb-exact-word {
    font-size: 22px;
  }
}
</style>
