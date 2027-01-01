<script setup lang="ts">
/**
 * 练习页：SynType 的核心。
 * 流程：显示考点词 + 中文释义 → 隐藏全部替换词 → 输入 → Enter 提交 → 按词库答案判定
 * → 反馈（全部替换词、正确答案、我的答案、例句）→ Enter 下一题。
 * 本章答错的词会重新排队，直到答对或用户主动结束。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import {
  addAcceptedAnswer,
  appState,
  progressOf,
  pushToast,
  recordAnswer,
  setWordMastered,
  toggleFavorite,
  wordMap,
} from '@/stores/app'
import { MODE_META, type PracticeMode, type RecallSlotResult, type WordEntry } from '@/types'
import { buildHint, getAcceptedList, judgeAnswer, judgeRecallAll, normalizeAnswer } from '@/utils/text'
import {
  formatDuration,
  pickFreeChapter,
  pickSmartQueue,
  requeueWord,
  shuffleArray,
  sortByLibraryOrder,
} from '@/utils/study'
import { playCorrectSound, playFinishSound, playKeySound, playWrongSound } from '@/utils/sound'
import { cancelSpeech, isSpeechSupported, speakText } from '@/utils/speech'

const route = useRoute()
const router = useRouter()

type Phase = 'loading' | 'empty' | 'answer' | 'feedback' | 'result'
type Plan = 'smart' | 'free'

interface SavedQuery {
  mode: PracticeMode
  plan: Plan
  dict: string
  category: string
  freq: string
  chapter: number
  /** 逗号分隔的词条 id（错词本 / 收藏 / 已掌握 页传入） */
  ids: string
}

interface SessionState {
  mode: PracticeMode
  plan: Plan
  /** 本章全部词条 id（去重集合，固定不变） */
  allWordIds: string[]
  /** 待作答队列（当前题不在其中） */
  queue: string[]
  currentId: string | null
  /** 当前这道题是不是“重练”（该词本章已经作答过至少一次） */
  currentRetry: boolean
  phase: Phase
  emptyReason: string
  chapterIndex: number
  chapterCount: number
  startedAt: number
  finishedAt: number
  /** 首次作答结果：true 首次答对 / false 首次答错 */
  firstTry: Record<string, boolean>
  /** 每个词累计作答次数 */
  attempts: Record<string, number>
  /** 本章首次答错的词（按首次出错顺序） */
  wrongOnce: string[]
  /** 已经完成首次作答的词（按完成顺序） */
  doneIds: string[]
}

const s = reactive<SessionState>({
  mode: 'selftest',
  plan: 'smart',
  allWordIds: [],
  queue: [],
  currentId: null,
  currentRetry: false,
  phase: 'loading',
  emptyReason: '',
  chapterIndex: 0,
  chapterCount: 1,
  startedAt: 0,
  finishedAt: 0,
  firstTry: {},
  attempts: {},
  wrongOnce: [],
  doneIds: [],
})

// 单题交互状态
const input = ref('')
const slotsInput = ref<string[]>([])
const hintLevel = ref(0)
const revealed = ref(false)
const fb = reactive({
  input: '',
  correct: false,
  matched: null as string | null,
  slots: [] as RecallSlotResult[],
  viaShowAnswer: false,
})
const qStartedAt = ref(0)
const nowTick = ref(Date.now())

const answerInput = ref<HTMLInputElement | null>(null)
const slotEls: Array<HTMLInputElement | null> = []
function setSlotEl(i: number, el: unknown) {
  slotEls[i] = (el as HTMLInputElement | null) ?? null
}

let savedQuery: SavedQuery = { mode: 'selftest', plan: 'smart', dict: '', category: '', freq: '', chapter: 0, ids: '' }
let autoNextTimer: number | null = null
let tickTimer: number | null = null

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
const isRetry = computed(() => s.currentRetry && !!s.currentId)
const recallAll = computed(() => s.mode === 'recall' && appState.settings.recallRequireAll)

const modeName = computed(() => MODE_META[s.mode].name)
const planLabel = computed(() =>
  s.plan === 'smart' ? '智能模式' : `自由模式 · 第 ${s.chapterIndex + 1}/${s.chapterCount} 章`,
)

const progressPct = computed(() => {
  if (!s.allWordIds.length) return 0
  return Math.min(100, Math.round((s.doneIds.length / s.allWordIds.length) * 100))
})

const liveCorrect = computed(() => s.allWordIds.filter((id) => s.firstTry[id] === true).length)
const liveWrong = computed(() => s.allWordIds.filter((id) => s.firstTry[id] === false).length)

const elapsed = computed(() => {
  if (!s.startedAt) return 0
  const end = s.finishedAt || nowTick.value
  return Math.max(0, end - s.startedAt)
})

const hintTarget = computed(() => {
  const e = currentEntry.value
  if (!e || !e.replacements.length) return ''
  // 提示最短的那个替换词（平手取靠前的）
  return e.replacements
    .slice()
    .sort((a, b) => a.replace(/[^a-zA-Z0-9]/g, '').length - b.replace(/[^a-zA-Z0-9]/g, '').length)[0]
})
const hintMax = computed(() => hintTarget.value.replace(/[^a-zA-Z0-9]/g, '').length)
const hintText = computed(() => (hintLevel.value > 0 ? buildHint(hintTarget.value, hintLevel.value) : ''))

const inputPlaceholder = computed(() => {
  switch (s.mode) {
    case 'follow':
      return '输入上方任意一个替换词'
    case 'dictation':
      return '写出听到的考点词的替换词'
    case 'recall':
      return '按顺序写出替换词'
    default:
      return '写出它的高频替换词或短语'
  }
})

const canAddAccepted = computed(() => {
  if (s.phase !== 'feedback' || fb.correct || !fb.input.trim() || fb.viaShowAnswer) return false
  if (recallAll.value) return false
  const e = currentEntry.value
  if (!e) return false
  const norm = normalizeAnswer(fb.input)
  if (!norm) return false
  return !getAcceptedList(e.replacements, e.accepted).some((a) => normalizeAnswer(a) === norm)
})

const nextLabel = computed(() => (s.queue.length ? '下一题' : '查看结果'))

const result = computed(() => {
  const total = s.allWordIds.length
  const done = s.doneIds.length
  const firstCorrect = s.allWordIds.filter((id) => s.firstTry[id] === true).length
  const firstWrong = s.allWordIds.filter((id) => s.firstTry[id] === false).length
  const unfinishedIds = s.allWordIds.filter((id) => s.firstTry[id] === undefined)
  const wrongIds = s.allWordIds.filter((id) => s.firstTry[id] === false)
  const attemptsTotal = Object.values(s.attempts).reduce((a, b) => a + b, 0)
  const accuracy = done > 0 ? firstCorrect / done : 0
  const duration = Math.max(0, (s.finishedAt || Date.now()) - s.startedAt)
  return { total, done, firstCorrect, firstWrong, unfinished: unfinishedIds.length, unfinishedIds, wrongIds, attemptsTotal, accuracy, duration }
})

/** “默写本章”要默写的词：本章出错或未完成的词；全对则默写全章 */
const reciteWordIds = computed(() => {
  const ids = s.allWordIds.filter((id) => s.firstTry[id] === false || s.firstTry[id] === undefined)
  return ids.length ? ids : s.allWordIds.slice()
})

// ---------------------------------------------------------------------------
// 初始化与选词
// ---------------------------------------------------------------------------
function parseMode(raw: unknown): PracticeMode {
  const m = String(raw ?? 'selftest')
  return (['follow', 'dictation', 'selftest', 'recall'] as PracticeMode[]).includes(m as PracticeMode)
    ? (m as PracticeMode)
    : 'selftest'
}

function readQuery(): SavedQuery {
  const q = route.query
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  return {
    mode: parseMode(q.mode),
    plan: q.plan === 'free' ? 'free' : 'smart',
    dict: str(q.dict),
    category: str(q.category),
    freq: str(q.freq),
    chapter: Math.max(0, Number(q.chapter) || 0),
    ids: str(q.ids),
  }
}

function getCandidates(q: SavedQuery): WordEntry[] {
  const idSet = q.ids ? new Set(q.ids.split(',').filter(Boolean)) : null
  return sortByLibraryOrder(
    appState.words.filter(
      (w) =>
        (!idSet || idSet.has(w.id)) &&
        (!q.dict || w.dictId === q.dict) &&
        (!q.category || w.category === q.category) &&
        (!q.freq || w.frequency === q.freq),
    ),
  )
}

function isMasteredWord(id: string): boolean {
  return !!appState.progress[id]?.mastered
}

function startFromQuery(): void {
  cancelSpeech()
  clearAutoNext()
  savedQuery = readQuery()
  const q = savedQuery
  const candidates = getCandidates(q)

  if (!appState.words.length) {
    s.phase = 'empty'
    s.emptyReason = '词库还是空的。请先到“词库”导入词表，或者恢复演示词典。'
    return
  }
  if (!candidates.length) {
    s.phase = 'empty'
    s.emptyReason = q.ids
      ? '选中的单词列表是空的，或已经被全部标记为“已掌握”。'
      : '当前筛选条件下没有词条。可以换个词典 / 分类 / 频率再试。'
    return
  }

  if (q.plan === 'smart') {
    const picked = pickSmartQueue(candidates, appState.progress, appState.settings.chapterSize, Date.now())
    if (!picked.length) {
      s.phase = 'empty'
      s.emptyReason = '当前范围内的词都已标记为“已掌握”，所以没有安排练习。可以到“错词本 → 已掌握”里取消部分标记，或导入更多词。'
      return
    }
    beginSession(q.mode, 'smart', picked.map((w) => w.id), 0, 1)
    return
  }

  // 自由模式
  const active = candidates.filter((w) => !isMasteredWord(w.id))
  if (!active.length) {
    s.phase = 'empty'
    s.emptyReason = '当前范围内的词都已标记为“已掌握”。可以到“错词本 → 已掌握”里取消部分标记，或导入更多词。'
    return
  }
  const info = pickFreeChapter(active, q.chapter, appState.settings.chapterSize)
  if (!info.items.length) {
    s.phase = 'empty'
    s.emptyReason = '这一章没有词条，请返回首页重新选择章节。'
    return
  }
  beginSession(q.mode, 'free', info.items.map((w) => w.id), info.index, info.chapterCount)
}

function beginSession(mode: PracticeMode, plan: Plan, wordIds: string[], chapterIndex: number, chapterCount: number) {
  cancelSpeech()
  clearAutoNext()
  s.mode = mode
  s.plan = plan
  s.allWordIds = Array.from(new Set(wordIds))
  s.chapterIndex = chapterIndex
  s.chapterCount = chapterCount
  s.firstTry = {}
  s.attempts = {}
  s.wrongOnce = []
  s.doneIds = []
  s.currentId = null
  s.startedAt = Date.now()
  s.finishedAt = 0
  s.emptyReason = ''
  const base = Array.from(new Set(wordIds))
  s.queue = appState.settings.shuffle ? shuffleArray(base) : base
  s.phase = 'answer'
  loadNextQuestion()
}

function loadNextQuestion(): void {
  cancelSpeech()
  clearAutoNext()
  fb.input = ''
  fb.correct = false
  fb.matched = null
  fb.slots = []
  fb.viaShowAnswer = false
  revealed.value = false
  hintLevel.value = 0
  input.value = ''
  slotsInput.value = []
  slotEls.length = 0

  if (!s.queue.length) {
    finishSession()
    return
  }
  const id = s.queue.shift()!
  s.currentRetry = s.attempts[id] !== undefined
  s.currentId = id
  s.phase = 'answer'
  qStartedAt.value = Date.now()

  if (recallAll.value && currentEntry.value) {
    slotsInput.value = new Array(currentEntry.value.replacements.length).fill('')
  }
  nextTick(() => {
    if (recallAll.value) slotEls[0]?.focus()
    else answerInput.value?.focus()
  })
  autoSpeakIfNeeded()
}

function autoSpeakIfNeeded(): void {
  const e = currentEntry.value
  if (!e || !speechSupported) return
  const accent = appState.settings.speechAccent
  if (s.mode === 'dictation') {
    // 听写模式：进入题目即朗读考点词（否则无法作答）
    speakText(e.word, accent, 0.85)
  } else if (appState.settings.autoSpeak) {
    speakText(e.word, accent, 0.9)
  }
}

function finishSession(): void {
  s.phase = 'result'
  s.finishedAt = Date.now()
  s.currentId = null
  s.currentRetry = false
  cancelSpeech()
  clearAutoNext()
  if (appState.settings.keyboardSound) playFinishSound()
}

// ---------------------------------------------------------------------------
// 提交与判定
// ---------------------------------------------------------------------------
function submit(): void {
  const e = currentEntry.value
  if (s.phase !== 'answer' || !e || !s.currentId) return

  if (appState.settings.keyboardSound) playKeySound()

  if (recallAll.value) {
    const judged = judgeRecallAll(slotsInput.value, e.replacements)
    const slots: RecallSlotResult[] = judged.slots.map((x) => ({ input: x.input, correct: x.correct }))
    const userText = slots.map((x) => x.input.trim()).join(' | ')
    resolveAnswer(judged.correct, userText, slots, false, null)
    return
  }

  const judged = judgeAnswer(input.value, e.replacements, e.accepted)
  resolveAnswer(judged.correct, input.value, [], false, judged.matched)
}

function resolveAnswer(
  correct: boolean,
  userInput: string,
  slots: RecallSlotResult[],
  viaShowAnswer: boolean,
  matched: string | null,
): void {
  const wordId = s.currentId
  if (!wordId) return
  const isFirstAttempt = s.attempts[wordId] === undefined
  s.attempts[wordId] = (s.attempts[wordId] ?? 0) + 1
  if (isFirstAttempt) {
    s.firstTry[wordId] = correct
    s.doneIds.push(wordId)
    if (!correct) s.wrongOnce.push(wordId)
  }

  // 落盘：进度、错词本、每日统计
  const durationMs = Math.max(0, Date.now() - qStartedAt.value)
  recordAnswer(wordId, correct, durationMs)

  // 答错的词重新排进队列，稍后再练；直到答对才不再入队
  if (!correct && !s.queue.includes(wordId)) {
    s.queue = requeueWord(s.queue, wordId)
  }

  fb.input = userInput
  fb.correct = correct
  fb.matched = matched
  fb.slots = slots
  fb.viaShowAnswer = viaShowAnswer
  revealed.value = correct || viaShowAnswer ? true : appState.settings.showAnswerOnWrong
  s.phase = 'feedback'

  if (appState.settings.keyboardSound) {
    if (correct) playCorrectSound()
    else playWrongSound()
  }

  if (correct && appState.settings.autoNext) scheduleAutoNext()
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

/** 反馈阶段按 Enter：未揭示答案则先揭示，否则进入下一题 */
function advance(): void {
  if (s.phase !== 'feedback') return
  if (!revealed.value) {
    revealed.value = true
    return
  }
  loadNextQuestion()
}

/** 显示答案：在作答阶段使用视为未命中（计入错词本）；反馈阶段只是揭示 */
function showAnswer(): void {
  if (s.phase === 'answer' && s.currentId) {
    resolveAnswer(false, '', [], true, null)
    return
  }
  if (s.phase === 'feedback' && !revealed.value) {
    revealed.value = true
  }
}

/** 跳过：不记对错、不进错词本，词条放到本章队列末尾 */
function skipQuestion(): void {
  if (s.phase !== 'answer' || !s.currentId) return
  const id = s.currentId
  if (!s.queue.includes(id)) s.queue.push(id)
  if (appState.settings.keyboardSound) playKeySound()
  loadNextQuestion()
}

function hint(): void {
  if (s.phase !== 'answer' || !currentEntry.value) return
  hintLevel.value = Math.min(hintMax.value, hintLevel.value + 1)
  if (appState.settings.keyboardSound) playKeySound()
}

function onTypingKey(e: KeyboardEvent): void {
  if (!appState.settings.keyboardSound) return
  if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) playKeySound()
}

function onSlotEnter(i: number, e: KeyboardEvent): void {
  e.preventDefault()
  if (s.phase !== 'answer') return
  if (i < slotsInput.value.length - 1) {
    const next = slotEls[i + 1]
    next?.focus()
    next?.select()
  } else {
    submit()
  }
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
    pushToast('已标记为已掌握，之后的练习会跳过它', 'info', 1800)
    // 从本章队列中移除，避免再次出现
    s.queue = s.queue.filter((x) => x !== id)
    if (s.phase === 'answer') {
      loadNextQuestion()
    }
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
  speakText(e.word, appState.settings.speechAccent, s.mode === 'dictation' ? 0.85 : 0.92)
}

function speakExample(): void {
  const e = currentEntry.value
  if (!e || !speechSupported) return
  const text = (e.example || e.exampleReplaced || '').trim()
  if (!text) return
  speakText(text, appState.settings.speechAccent, 0.92)
}

function isHitChip(r: string): boolean {
  if (s.phase !== 'feedback') return false
  if (recallAll.value) {
    // 默写全部模式下，被某个空写对的词算命中
    return fb.slots.some((slot, idx) => {
      const expected = currentEntry.value?.replacements[idx]
      return slot.correct && expected && normalizeAnswer(expected) === normalizeAnswer(r)
    })
  }
  return !!fb.matched && normalizeAnswer(fb.matched) === normalizeAnswer(r)
}

function slotResultFor(index: number): RecallSlotResult | null {
  return fb.slots[index] ?? null
}

// ---------------------------------------------------------------------------
// 结束 / 结果页动作
// ---------------------------------------------------------------------------
function endSession(): void {
  if (s.phase === 'result' || s.phase === 'empty') return
  const anyDone = s.doneIds.length > 0
  if (!anyDone) {
    // 一个词都没作答：直接回首页，不产生结果
    cancelSpeech()
    clearAutoNext()
    router.push('/')
    return
  }
  s.queue = []
  finishSession()
}

function confirmExit(): void {
  if (s.phase === 'result' || s.phase === 'empty') {
    router.push('/')
    return
  }
  if (s.doneIds.length === 0) {
    router.push('/')
    return
  }
  if (window.confirm('退出本次练习并查看本章结果？')) {
    s.queue = []
    finishSession()
  }
}

/** 结果页：默写本章（错词优先，全对则默写全章） */
function reciteChapter(): void {
  beginSession('recall', s.plan, reciteWordIds.value, s.chapterIndex, s.chapterCount)
}

/** 结果页：重复本章（相同词集、相同模式重来） */
function repeatChapter(): void {
  beginSession(s.mode, s.plan, s.allWordIds, s.chapterIndex, s.chapterCount)
}

/** 结果页：下一章 */
function nextChapter(): void {
  const q = savedQuery
  const candidates = getCandidates(q)

  if (q.plan === 'free') {
    const active = candidates.filter((w) => !isMasteredWord(w.id))
    const size = appState.settings.chapterSize
    const chapterCount = Math.max(1, Math.ceil(active.length / size))
    const nextIndex = s.chapterIndex + 1
    if (nextIndex >= chapterCount) {
      pushToast('这已经是最后一章了。可以导入更多词，或取消部分“已掌握”标记。', 'info', 3000)
      return
    }
    const info = pickFreeChapter(active, nextIndex, size)
    if (!info.items.length) {
      pushToast('这一章没有词条了。', 'info', 2400)
      return
    }
    beginSession(s.mode, 'free', info.items.map((w) => w.id), info.index, info.chapterCount)
    return
  }

  const picked = pickSmartQueue(candidates, appState.progress, appState.settings.chapterSize, Date.now())
  if (!picked.length) {
    pushToast('没有更多可练的词了：可以导入新词库，或在“错词本 → 已掌握”里取消部分标记。', 'info', 3200)
    return
  }
  beginSession(s.mode, 'smart', picked.map((w) => w.id), 0, 1)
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
onMounted(() => {
  window.addEventListener('keydown', onGlobalKeydown)
  tickTimer = window.setInterval(() => {
    nowTick.value = Date.now()
  }, 500)
  startFromQuery()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown)
  if (tickTimer !== null) window.clearInterval(tickTimer)
  clearAutoNext()
  cancelSpeech()
})

// 在练习页内直接改地址栏参数时刷新会话
watch(
  () => route.fullPath,
  () => {
    if (route.name === 'practice') startFromQuery()
  },
)
</script>

<template>
  <div class="practice-page">
    <!-- 空状态 -->
    <div v-if="s.phase === 'empty'" class="card card-pad empty-card">
      <div class="empty">
        <div class="empty-icon"><AppIcon name="book" :size="36" /></div>
        <h3>没有可以练习的词</h3>
        <p>{{ s.emptyReason }}</p>
        <div class="row gap-10 wrap" style="justify-content: center; margin-top: 16px">
          <router-link to="/" class="btn btn-primary">返回首页选范围</router-link>
          <router-link to="/words" class="btn btn-outline">词库管理</router-link>
          <router-link to="/words?import=1" class="btn btn-outline">导入词库</router-link>
        </div>
      </div>
    </div>

    <!-- 练习进行中 -->
    <template v-else-if="s.phase === 'answer' || s.phase === 'feedback'">
      <div class="p-top">
        <button class="icon-btn" title="退出练习" @click="confirmExit">
          <AppIcon name="arrow-left" :size="19" />
        </button>
        <div class="p-meta">
          <span class="tag tag-primary">{{ modeName }}</span>
          <span class="tag">{{ planLabel }}</span>
        </div>
        <div class="p-progress" :title="`已处理 ${s.doneIds.length} / ${s.allWordIds.length} 个词`">
          <div class="p-bar">
            <div class="p-fill" :style="{ width: progressPct + '%' }"></div>
          </div>
          <span class="p-count">{{ s.doneIds.length }} / {{ s.allWordIds.length }}</span>
        </div>
        <div class="p-live">
          <span class="live ok"><AppIcon name="check" :size="15" />{{ liveCorrect }}</span>
          <span class="live bad"><AppIcon name="x" :size="15" />{{ liveWrong }}</span>
          <span class="live"><AppIcon name="clock" :size="15" />{{ formatDuration(elapsed) }}</span>
        </div>
        <button class="btn btn-sm btn-outline" @click="endSession">结束本章</button>
      </div>

      <Transition name="q-fade" mode="out-in">
        <main
          v-if="currentEntry"
          :key="s.currentId || 'q'"
          class="q-card card"
          :class="{
            'is-correct': s.phase === 'feedback' && fb.correct,
            'is-wrong': s.phase === 'feedback' && !fb.correct,
            'is-feedback': s.phase === 'feedback',
          }"
        >
          <!-- 卡片顶部 -->
          <div class="q-head">
            <div class="q-tags">
              <span v-if="isRetry" class="tag tag-warn">重练</span>
              <span v-if="isFav" class="tag tag-warn"><AppIcon name="star" :size="12" /> 已收藏</span>
              <span v-if="isMastered" class="tag tag-success"><AppIcon name="cap" :size="12" /> 已掌握</span>
              <span v-if="appState.settings.showPhonetic && currentEntry.phonetic && s.mode !== 'dictation'" class="tag">{{ currentEntry.phonetic }}</span>
            </div>
            <div class="q-tools">
              <button class="icon-btn" :title="`播放发音（${appState.settings.shortcuts.speak}）`" @click="speakCurrent">
                <AppIcon name="speaker" :size="18" />
              </button>
              <button class="icon-btn star" :class="{ active: isFav }" :title="`收藏（${appState.settings.shortcuts.favorite}）`" @click="toggleFav">
                <AppIcon name="star" :size="18" />
              </button>
              <button class="icon-btn" :class="{ active: isMastered }" :title="`标记已掌握（${appState.settings.shortcuts.mastered}）`" @click="toggleMastered">
                <AppIcon name="cap" :size="18" />
              </button>
            </div>
          </div>

          <!-- 题目内容 -->
          <div class="q-main">
            <!-- 听写模式 -->
            <template v-if="s.mode === 'dictation'">
              <div class="dictation-wrap">
                <button class="speak-big" :class="{ active: s.phase === 'feedback' }" title="再听一遍" @click="speakCurrent">
                  <AppIcon name="speaker" :size="32" />
                </button>
                <p class="dictation-tip">
                  <template v-if="s.phase === 'answer'">听发音，写出它的高频替换词</template>
                  <template v-else>听写题已揭晓</template>
                </p>
                <p class="q-meaning">{{ currentEntry.meaning }}</p>
                <p v-if="s.phase === 'feedback' || !speechSupported" class="q-word q-word-dictation">{{ currentEntry.word }}</p>
                <p v-if="!speechSupported" class="note-warn">
                  <AppIcon name="info" :size="14" />
                  当前浏览器不支持语音合成，听写已自动改为显示考点词文本。
                </p>
              </div>
            </template>

            <!-- 其它模式 -->
            <template v-else>
              <h1 class="q-word">{{ currentEntry.word }}</h1>
              <p class="q-meaning">{{ currentEntry.meaning }}</p>
              <div v-if="s.mode === 'follow'" class="follow-area">
                <span class="follow-label">照着写出任意一个替换词：</span>
                <div class="chips center">
                  <span v-for="r in currentEntry.replacements" :key="r" class="chip chip-primary">{{ r }}</span>
                </div>
              </div>
            </template>
          </div>

          <!-- 作答区 -->
          <div v-if="s.phase === 'answer'" class="answer-zone">
            <template v-if="recallAll">
              <div class="slots" :style="{ '--cols': Math.min(currentEntry.replacements.length, 2) }">
                <div v-for="(_, i) in slotsInput" :key="i" class="slot-row">
                  <span class="slot-no">{{ i + 1 }}</span>
                  <input
                    :ref="(el) => setSlotEl(i, el)"
                    v-model="slotsInput[i]"
                    class="slot-input"
                    type="text"
                    autocomplete="off"
                    autocapitalize="off"
                    autocorrect="off"
                    spellcheck="false"
                    :placeholder="`第 ${i + 1} 个替换词`"
                    @keydown="onTypingKey"
                    @keydown.enter.stop="onSlotEnter(i, $event)"
                  />
                </div>
              </div>
              <p class="zone-hint">
                按顺序写出全部 {{ currentEntry.replacements.length }} 个替换词 · 按 Enter 跳到下一个空，最后一个空按 Enter 提交
              </p>
            </template>
            <template v-else>
              <input
                ref="answerInput"
                v-model="input"
                class="answer-input"
                type="text"
                autocomplete="off"
                autocapitalize="off"
                autocorrect="off"
                spellcheck="false"
                :placeholder="inputPlaceholder"
                @keydown="onTypingKey"
              />
              <p class="zone-hint">写任意一个被词库接受的替换词或短语即可 · 按 Enter 提交</p>
            </template>

            <div v-if="hintText" class="hint-line">
              <AppIcon name="bulb" :size="15" />
              <span>拼写提示（{{ hintLevel }}/{{ hintMax }}）：</span>
              <code class="hint-code">{{ hintText }}</code>
            </div>

            <div class="zone-actions">
              <button class="btn btn-outline btn-sm" @click="hint">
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
          <div v-else class="feedback-zone" :class="fb.correct ? 'fb-correct' : 'fb-wrong'">
            <div class="fb-head">
              <span v-if="fb.correct" class="fb-badge ok">
                <AppIcon name="check-circle" :size="21" />
                <template v-if="recallAll">全部默写正确</template>
                <template v-else>命中：{{ fb.matched }}</template>
              </span>
              <span v-else class="fb-badge bad">
                <AppIcon name="x-circle" :size="21" /> 未命中当前词库答案
              </span>
            </div>

            <p v-if="!fb.correct" class="fb-note">
              这不代表你的表达在英语中一定错误，只是不在当前词库的预设答案内；你可以把它手动加入该词的可接受答案。
            </p>
            <p v-if="fb.viaShowAnswer" class="fb-note">已显示答案，本题按“未命中”处理并已加入错词本。</p>

            <!-- 我的答案 -->
            <div v-if="!recallAll" class="fb-row">
              <span class="fb-label">我的答案</span>
              <span class="fb-myanswer" :class="{ blank: !fb.input.trim(), ok: fb.correct, bad: !fb.correct && !!fb.input.trim() }">
                {{ fb.input.trim() || '（未作答）' }}
              </span>
              <button v-if="canAddAccepted" class="btn btn-sm btn-outline" @click="acceptMyAnswer">
                <AppIcon name="plus" :size="13" /> 把我的答案加入可接受答案
              </button>
            </div>
            <div v-else class="fb-slots">
              <div v-for="(slot, i) in fb.slots" :key="i" class="fb-slot-row">
                <span class="slot-no">{{ i + 1 }}</span>
                <span class="fb-slot-input" :class="slot.correct ? 'ok' : 'bad'">
                  <AppIcon :name="slot.correct ? 'check' : 'x'" :size="14" />
                  {{ slot.input.trim() || '（空）' }}
                </span>
                <template v-if="revealed">
                  <span class="faint">→ 应为</span>
                  <b class="fb-slot-expected">{{ currentEntry.replacements[i] }}</b>
                </template>
              </div>
            </div>

            <!-- 答案与例句 -->
            <template v-if="revealed">
              <div class="fb-block">
                <div class="fb-label">全部高频替换词（{{ currentEntry.replacements.length }}）</div>
                <div class="chips">
                  <span v-for="r in currentEntry.replacements" :key="r" class="chip" :class="{ 'chip-hit': isHitChip(r) }">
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
            <p v-else class="fb-reveal-hint">
              按 <kbd>Enter</kbd> 查看答案与全部高频替换词
            </p>

            <div class="fb-next">
              <span class="fb-next-hint">
                <template v-if="appState.settings.autoNext && fb.correct">答对了，马上进入下一题…</template>
                <template v-else>按 <kbd>Enter</kbd> {{ revealed ? nextLabel : '查看答案' }}</template>
              </span>
              <button class="btn btn-primary" @click="advance">
                {{ revealed ? nextLabel : '查看答案' }}
                <AppIcon name="arrow-right" :size="16" />
              </button>
            </div>
          </div>
        </main>
      </Transition>

      <div class="shortcut-bar">
        <span><kbd>Enter</kbd> 提交 / 下一题</span>
        <span><kbd>{{ appState.settings.shortcuts.skip }}</kbd> 跳过</span>
        <span><kbd>{{ appState.settings.shortcuts.showAnswer }}</kbd> 显示答案</span>
        <span><kbd>{{ appState.settings.shortcuts.hint }}</kbd> 拼写提示</span>
        <span><kbd>{{ appState.settings.shortcuts.favorite }}</kbd> 收藏</span>
        <span><kbd>{{ appState.settings.shortcuts.mastered }}</kbd> 已掌握</span>
        <span><kbd>{{ appState.settings.shortcuts.speak }}</kbd> 发音</span>
        <router-link to="/settings" class="faint">可在设置中修改</router-link>
      </div>
    </template>

    <!-- 结果页 -->
    <template v-else-if="s.phase === 'result'">
      <section class="result-card card card-pad">
        <div class="result-head">
          <div class="result-badge" :class="{ partial: result.unfinished > 0 }">
            <AppIcon :name="result.unfinished > 0 ? 'flag' : 'check-circle'" :size="30" />
          </div>
          <div>
            <h2>{{ result.unfinished > 0 ? '已结束本章' : '本章完成' }}</h2>
            <p class="muted small">
              {{ modeName }} · {{ planLabel }} · 共 {{ result.total }} 个词
              <template v-if="result.unfinished > 0"> · 还有 {{ result.unfinished }} 个词未作答</template>
            </p>
          </div>
        </div>

        <div class="result-stats">
          <div class="rs-cell">
            <b class="ok">{{ result.firstCorrect }}</b>
            <span>首次答对</span>
          </div>
          <div class="rs-cell">
            <b class="bad">{{ result.firstWrong }}</b>
            <span>首次答错</span>
          </div>
          <div class="rs-cell">
            <b>{{ result.done ? Math.round(result.accuracy * 100) + '%' : '—' }}</b>
            <span>首次正确率</span>
          </div>
          <div class="rs-cell">
            <b>{{ formatDuration(result.duration) }}</b>
            <span>用时</span>
          </div>
          <div class="rs-cell">
            <b>{{ result.attemptsTotal }}</b>
            <span>总作答次数</span>
          </div>
        </div>

        <p v-if="result.firstWrong > 0" class="result-note">
          <AppIcon name="flag" :size="15" />
          本章有 {{ result.firstWrong }} 个词首次作答未命中，已进入错词本；下面的“默写本章”会优先默写这些词。
        </p>
        <p v-else-if="result.unfinished > 0" class="result-note">
          <AppIcon name="info" :size="15" />
          未作答的词不会记入对错，也不会进入错词本；“默写本章”会包含这些词。
        </p>

        <div v-if="result.wrongIds.length || result.unfinishedIds.length" class="result-review">
          <div class="fb-label">需要再看一眼的词</div>
          <div class="review-list">
            <div v-for="id in [...result.wrongIds, ...result.unfinishedIds]" :key="id" class="review-item">
              <span class="review-word">{{ wordMap.get(id)?.word }}</span>
              <span class="review-arrow"><AppIcon name="swap" :size="14" /></span>
              <span class="review-reps">{{ wordMap.get(id)?.replacements.join(' / ') }}</span>
              <span v-if="s.firstTry[id] === undefined" class="tag">未完成</span>
            </div>
          </div>
        </div>

        <div class="result-actions">
          <button class="btn btn-primary btn-lg" @click="reciteChapter">
            <AppIcon name="edit" :size="17" /> 默写本章（{{ reciteWordIds.length }} 词）
          </button>
          <button class="btn btn-outline btn-lg" @click="repeatChapter">
            <AppIcon name="refresh" :size="17" /> 重复本章
          </button>
          <button class="btn btn-outline btn-lg" @click="nextChapter">
            下一章 <AppIcon name="arrow-right" :size="17" />
          </button>
          <router-link to="/words" class="btn btn-ghost btn-lg">返回词库</router-link>
        </div>
        <p class="tiny faint result-foot">
          “默写本章”= 用默写模式重默<template v-if="result.firstWrong || result.unfinished">本章出错或未完成的词</template><template v-else>本章全部词</template>；
          “重复本章”= 同样的词、同样的模式再来一遍；“下一章”= {{ s.plan === 'smart' ? '按智能模式再取一批' : '进入下一章' }}。
        </p>
      </section>
    </template>

    <!-- 加载占位 -->
    <div v-else class="card card-pad empty-card">
      <div class="empty"><p>正在准备练习…</p></div>
    </div>
  </div>
</template>

<style scoped>
.practice-page {
  max-width: 880px;
  margin: 0 auto;
  padding: 18px 16px 36px;
  flex: 1;
  width: 100%;
  min-width: 0;
}

/* 顶部信息条 */
.p-top {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}
.p-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.p-progress {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 140px;
}
.p-bar {
  flex: 1;
  height: 7px;
  background: var(--surface-3);
  border-radius: 999px;
  overflow: hidden;
  min-width: 60px;
}
.p-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--primary);
  transition: width 0.3s ease;
}
.p-count {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.p-live {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.live {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--text-2);
}
.live.ok {
  color: var(--success);
}
.live.bad {
  color: var(--danger);
}

/* 题目卡片 */
.q-card {
  padding: 20px 26px 24px;
  border-radius: 22px;
  border: 1.5px solid var(--border);
  box-shadow: var(--shadow-md);
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
  overflow: hidden;
}
.q-card.is-correct {
  border-color: var(--success);
  box-shadow: 0 0 0 4px var(--success-soft), var(--shadow-md);
  animation: popCorrect 0.32s ease;
}
.q-card.is-wrong {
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
    transform: translateX(-7px);
  }
  40% {
    transform: translateX(6px);
  }
  60% {
    transform: translateX(-4px);
  }
  80% {
    transform: translateX(3px);
  }
}
.q-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 36px;
  margin-bottom: 8px;
}
.q-tags {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.q-tools {
  display: flex;
  align-items: center;
  gap: 2px;
}
.q-main {
  text-align: center;
  padding: 6px 0 4px;
}
.q-word {
  font-size: var(--card-font-size);
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1.15;
  word-break: break-word;
  margin: 6px 0 8px;
}
.q-word-dictation {
  font-size: calc(var(--card-font-size) * 0.72);
  margin-top: 12px;
}
.q-meaning {
  font-size: 16px;
  color: var(--text-2);
  line-height: 1.6;
  margin: 0 auto;
  max-width: 560px;
}
.follow-area {
  margin-top: 18px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}
.follow-label {
  font-size: 13px;
  color: var(--text-3);
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.chips.center {
  justify-content: center;
}
.chip {
  display: inline-flex;
  align-items: center;
  padding: 5px 13px;
  border-radius: 999px;
  background: var(--surface-3);
  color: var(--text);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
  transition: background 0.15s ease, color 0.15s ease;
}
.chip-primary {
  background: var(--primary-soft);
  color: var(--primary);
}
.chip-hit {
  background: var(--success-soft);
  color: var(--success);
  box-shadow: inset 0 0 0 1.5px var(--success);
}

/* 听写 */
.dictation-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 4px 0 2px;
}
.speak-big {
  width: 82px;
  height: 82px;
  border-radius: 50%;
  border: none;
  background: var(--primary-soft);
  color: var(--primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 6px;
  transition: transform 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
  box-shadow: 0 0 0 0 var(--primary-soft);
}
.speak-big:hover {
  transform: scale(1.05);
  background: var(--primary);
  color: var(--on-primary);
}
.speak-big:active {
  transform: scale(0.96);
}
.speak-big.active {
  background: var(--primary);
  color: var(--on-primary);
}
.dictation-tip {
  font-size: 13.5px;
  color: var(--text-3);
  margin-bottom: 4px;
}
.note-warn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12.5px;
  color: var(--warn);
  background: var(--warn-soft);
  padding: 4px 10px;
  border-radius: 8px;
  margin-top: 8px;
}

/* 作答区 */
.answer-zone {
  margin-top: 22px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.answer-input {
  width: 100%;
  padding: 14px 18px;
  border-radius: 14px;
  border: 2px solid var(--border);
  background: var(--surface-2);
  font-size: 22px;
  font-weight: 600;
  text-align: center;
  outline: none;
  letter-spacing: 0.01em;
  transition: border-color 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
}
.answer-input::placeholder {
  color: var(--text-3);
  font-weight: 500;
  font-size: 16px;
  letter-spacing: 0;
}
.answer-input:focus {
  border-color: var(--primary);
  background: var(--surface);
  box-shadow: 0 0 0 4px var(--primary-soft);
}
.zone-hint {
  text-align: center;
  font-size: 12.5px;
  color: var(--text-3);
  margin: 0;
}
.hint-line {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 13.5px;
  color: var(--text-2);
  flex-wrap: wrap;
}
.hint-line :deep(.app-icon) {
  color: var(--warn);
}
.hint-code {
  font-family: var(--mono);
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.12em;
  background: var(--warn-soft);
  color: var(--warn);
  padding: 3px 10px;
  border-radius: 8px;
}
.zone-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 4px;
}
.zone-actions kbd {
  margin-left: 2px;
  font-size: 11px;
  padding: 0 5px;
}

/* 默写多空 */
.slots {
  display: grid;
  grid-template-columns: repeat(var(--cols, 1), minmax(0, 1fr));
  gap: 10px;
}
.slot-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.slot-no {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--surface-3);
  color: var(--text-2);
  font-size: 12.5px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.slot-input {
  flex: 1;
  min-width: 0;
  padding: 11px 14px;
  border-radius: 12px;
  border: 2px solid var(--border);
  background: var(--surface-2);
  font-size: 17px;
  font-weight: 600;
  outline: none;
  transition: border-color 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
}
.slot-input:focus {
  border-color: var(--primary);
  background: var(--surface);
  box-shadow: 0 0 0 3px var(--primary-soft);
}

/* 反馈区 */
.feedback-zone {
  margin-top: 20px;
  border-radius: 16px;
  padding: 16px 18px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  animation: fbIn 0.22s ease;
}
.feedback-zone.fb-correct {
  background: color-mix(in srgb, var(--success-soft) 55%, var(--surface));
  border-color: color-mix(in srgb, var(--success) 35%, var(--border));
}
.feedback-zone.fb-wrong {
  background: color-mix(in srgb, var(--danger-soft) 50%, var(--surface));
  border-color: color-mix(in srgb, var(--danger) 30%, var(--border));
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
  margin-bottom: 6px;
}
.fb-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 700;
  font-size: 16px;
}
.fb-badge.ok {
  color: var(--success);
}
.fb-badge.bad {
  color: var(--danger);
}
.fb-note {
  font-size: 13px;
  color: var(--text-2);
  line-height: 1.65;
  margin: 4px 0 10px;
}
.fb-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 8px;
}
.fb-label {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--text-3);
  letter-spacing: 0.02em;
}
.fb-myanswer {
  font-size: 17px;
  font-weight: 700;
  padding: 3px 12px;
  border-radius: 8px;
  background: var(--surface);
  border: 1px solid var(--border);
  word-break: break-word;
}
.fb-myanswer.ok {
  color: var(--success);
  border-color: color-mix(in srgb, var(--success) 40%, var(--border));
}
.fb-myanswer.bad {
  color: var(--danger);
  border-color: color-mix(in srgb, var(--danger) 40%, var(--border));
  text-decoration: line-through;
  text-decoration-thickness: 1.5px;
}
.fb-myanswer.blank {
  color: var(--text-3);
  font-weight: 500;
  font-size: 14px;
  text-decoration: none;
}
.fb-block {
  margin-top: 14px;
}
.fb-block .fb-label {
  margin-bottom: 6px;
}
.fb-slots {
  margin-top: 8px;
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
  gap: 5px;
  font-weight: 700;
  padding: 2px 10px;
  border-radius: 8px;
  background: var(--surface);
  border: 1px solid var(--border);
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
.example-block {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 12px 14px;
}
.example-label {
  display: flex;
  align-items: center;
  gap: 2px;
}
.ex-en {
  font-size: 15px;
  line-height: 1.6;
  margin: 2px 0;
  word-break: break-word;
}
.ex-zh {
  font-size: 13.5px;
  color: var(--text-2);
  line-height: 1.6;
  margin: 2px 0;
}
.ex-replaced {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 14px;
  color: var(--text);
  line-height: 1.6;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--border);
  word-break: break-word;
}
.ex-replaced .tag {
  flex: none;
  margin-top: 1px;
}
.fb-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  margin-top: 12px;
}
.fb-reveal-hint {
  text-align: center;
  font-size: 13.5px;
  color: var(--text-2);
  padding: 16px 0 4px;
}
.fb-next {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--border);
  flex-wrap: wrap;
}
.fb-next-hint {
  font-size: 12.5px;
  color: var(--text-3);
}

/* 快捷键提示条 */
.shortcut-bar {
  margin-top: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 6px 16px;
  font-size: 12px;
  color: var(--text-3);
}
.shortcut-bar span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

/* 结果页 */
.result-card {
  padding: 26px 28px;
}
.result-head {
  display: flex;
  align-items: center;
  gap: 14px;
}
.result-badge {
  width: 56px;
  height: 56px;
  border-radius: 16px;
  background: var(--success-soft);
  color: var(--success);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.result-badge.partial {
  background: var(--warn-soft);
  color: var(--warn);
}
.result-head h2 {
  font-size: 22px;
  font-weight: 800;
  letter-spacing: -0.01em;
}
.result-stats {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 10px;
  margin-top: 20px;
}
.rs-cell {
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 14px 8px;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.rs-cell b {
  font-size: 24px;
  font-weight: 800;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
}
.rs-cell b.ok {
  color: var(--success);
}
.rs-cell b.bad {
  color: var(--danger);
}
.rs-cell span {
  font-size: 12px;
  color: var(--text-3);
}
.result-note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 14px;
  font-size: 13.5px;
  color: var(--text-2);
  line-height: 1.6;
}
.result-note :deep(.app-icon) {
  margin-top: 3px;
  color: var(--warn);
  flex: none;
}
.result-review {
  margin-top: 18px;
}
.result-review .fb-label {
  margin-bottom: 8px;
}
.review-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 240px;
  overflow-y: auto;
}
.review-item {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  background: var(--surface-2);
  border-radius: 10px;
  padding: 8px 12px;
  font-size: 13.5px;
}
.review-word {
  font-weight: 800;
  font-size: 14.5px;
}
.review-arrow {
  color: var(--text-3);
  display: inline-flex;
}
.review-reps {
  color: var(--text-2);
  flex: 1;
  min-width: 120px;
}
.result-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 22px;
}
.result-foot {
  margin-top: 14px;
  line-height: 1.6;
}
.empty-card {
  margin-top: 30px;
}

/* 题目切换过渡 */
.q-fade-enter-active,
.q-fade-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}
.q-fade-enter-from {
  opacity: 0;
  transform: translateY(8px);
}
.q-fade-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

@media (max-width: 720px) {
  .practice-page {
    padding: 12px 12px 30px;
  }
  .q-card {
    padding: 16px 16px 20px;
    border-radius: 18px;
  }
  .p-top {
    gap: 8px;
  }
  .p-live {
    order: 5;
  }
  .q-word {
    font-size: calc(var(--card-font-size) * 0.86);
  }
  .answer-input {
    font-size: 19px;
  }
  .slots {
    grid-template-columns: 1fr;
  }
  .result-stats {
    grid-template-columns: repeat(2, 1fr);
  }
  .result-card {
    padding: 18px 16px;
  }
  .fb-next {
    flex-direction: column;
    align-items: stretch;
  }
  .fb-next .btn {
    width: 100%;
  }
  .shortcut-bar {
    display: none;
  }
}
</style>
