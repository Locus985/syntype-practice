/**
 * 全局状态：词条、词典、学习进度、设置、统计。
 * 全部数据读写在 IndexedDB，内存里维护一份响应式副本供界面使用。
 */
import { computed, reactive } from 'vue'
import { db } from '@/db/database'
import { DEMO_DICT_ID, demoDict, demoWords } from '@/data/demoWords'
import { SYNONYM_DICT_ID, synonymDict, synonymWords } from '@/data/synonymWords'
import {
  DEFAULT_SETTINGS,
  type DailyStat,
  type DictMeta,
  type Settings,
  type ShortcutMap,
  type WordEntry,
  type WordProgress,
} from '@/types'
import {
  applyAnswerToProgress,
  dateKey,
  getProgress,
  setMastered,
  sortByLibraryOrder,
  updateDailyStat,
  type ProgressMap,
} from '@/utils/study'
import { uid } from '@/utils/id'
import { buildBackupPayload, backupToText, parseBackupText } from '@/utils/backup'
import {
  MAX_SAVED_REPORTS,
  validateRoundDraft,
  validateStudyReport,
  type RoundDraft,
  type StudyReport,
} from '@/utils/roundReport'

export interface ToastItem {
  id: number
  text: string
  kind: 'info' | 'success' | 'error'
}

interface AppState {
  ready: boolean
  initError: string
  words: WordEntry[]
  dicts: DictMeta[]
  progress: ProgressMap
  settings: Settings
  dailyStats: Record<string, DailyStat>
  /** 未学完的一轮草稿（中途退出不生成报告，下次可接着学） */
  roundDraft: RoundDraft | null
  /** 已保存的完整学习报告（新的在前） */
  roundReports: StudyReport[]
  toasts: ToastItem[]
}

export const appState = reactive<AppState>({
  ready: false,
  initError: '',
  words: [],
  dicts: [],
  progress: {},
  settings: { ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SETTINGS.shortcuts } },
  dailyStats: {},
  roundDraft: null,
  roundReports: [],
  toasts: [],
})

function plain<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

// ---------------------------------------------------------------------------
// 提示条
// ---------------------------------------------------------------------------
let toastSeq = 0
export function pushToast(text: string, kind: ToastItem['kind'] = 'info', ms = 2800): void {
  const id = ++toastSeq
  appState.toasts.push({ id, text, kind })
  if (typeof window !== 'undefined') {
    window.setTimeout(() => {
      const i = appState.toasts.findIndex((t) => t.id === id)
      if (i >= 0) appState.toasts.splice(i, 1)
    }, ms)
  }
}

// ---------------------------------------------------------------------------
// 设置与主题
// ---------------------------------------------------------------------------
function normalizeSettings(raw: any): Settings {
  const s = raw && typeof raw === 'object' ? raw : {}
  const merged: Settings = {
    ...DEFAULT_SETTINGS,
    ...s,
    shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...(s.shortcuts ?? {}) },
  }
  // 数值兜底
  if (typeof merged.fontSize !== 'number' || merged.fontSize < 18 || merged.fontSize > 72) merged.fontSize = DEFAULT_SETTINGS.fontSize
  if (![5, 10, 20, 30, 50, 100].includes(merged.chapterSize)) {
    const n = Number(merged.chapterSize)
    merged.chapterSize = Number.isFinite(n) && n >= 1 ? Math.min(200, Math.round(n)) : DEFAULT_SETTINGS.chapterSize
  }
  const g = Number(merged.roundGroupSize)
  merged.roundGroupSize = Number.isFinite(g) && g >= 1 ? Math.min(100, Math.round(g)) : DEFAULT_SETTINGS.roundGroupSize
  const rr = Number(merged.roundReviewRounds)
  merged.roundReviewRounds = Number.isFinite(rr) && rr >= 0 ? Math.min(10, Math.round(rr)) : DEFAULT_SETTINGS.roundReviewRounds
  merged.autoSaveRoundReport =
    typeof merged.autoSaveRoundReport === 'boolean'
      ? merged.autoSaveRoundReport
      : DEFAULT_SETTINGS.autoSaveRoundReport
  if (!['light', 'dark', 'system'].includes(merged.theme)) merged.theme = 'light'
  if (!['en-US', 'en-GB'].includes(merged.speechAccent)) merged.speechAccent = 'en-US'
  return merged
}

export function applyTheme(): void {
  if (typeof document === 'undefined') return
  const mode = appState.settings.theme
  let dark = mode === 'dark'
  if (mode === 'system' && typeof window !== 'undefined' && window.matchMedia) {
    dark = window.matchMedia('(prefers-color-scheme: dark)').matches
  }
  const root = document.documentElement
  root.setAttribute('data-theme', dark ? 'dark' : 'light')
  root.style.colorScheme = dark ? 'dark' : 'light'
  root.style.setProperty('--card-font-size', `${appState.settings.fontSize}px`)
}

export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  Object.assign(appState.settings, patch)
  applyTheme()
  try {
    await db.setKV('settings', plain(appState.settings))
  } catch (e) {
    pushToast('设置保存失败：' + errMsg(e), 'error')
  }
}

export async function updateShortcuts(patch: Partial<ShortcutMap>): Promise<void> {
  await updateSettings({ shortcuts: { ...appState.settings.shortcuts, ...patch } })
}

// ---------------------------------------------------------------------------
// 初始化
// ---------------------------------------------------------------------------
function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

let initialized = false

export async function initApp(): Promise<void> {
  if (initialized) return
  initialized = true
  try {
    const [words, dicts, progressList, settingsRaw, statsRaw, seeded, draftRaw, reportsRaw] = await Promise.all([
      db.getAllWords(),
      db.getAllDicts(),
      db.getAllProgress(),
      db.getKV<Settings>('settings'),
      db.getKV<Record<string, DailyStat>>('dailyStats'),
      db.getKV<boolean>('seeded'),
      db.getKV<RoundDraft>('roundDraft'),
      db.getKV<StudyReport[]>('roundReports'),
    ])

    let finalWords = words
    let finalDicts = dicts
    if (!seeded && words.length === 0 && dicts.length === 0) {
      // 首次使用：写入两个内置词库
      // 1) 同义替换高频词库（默认练这个） 2) 演示词典（示例数据）
      const seedDicts = [synonymDict, demoDict]
      const seedWords = [...synonymWords, ...demoWords].map((w) => plain(w))
      for (const d of seedDicts) await db.putDict(plain(d))
      await db.putWords(seedWords)
      await db.setKV('seeded', true)
      finalWords = seedWords.map((w) => ({ ...w }))
      finalDicts = seedDicts.map((d) => ({ ...d }))
    } else {
      // 老版本升级：词典里没有同义替换词库时补写一份，已有词条与进度一个都不动
      if (!dicts.length && words.length) {
        // 有词条却没有词典元信息（异常情况）：按 dictId 补建
        const ids = Array.from(new Set(words.map((w) => w.dictId)))
        finalDicts = [...dicts]
        for (const id of ids) {
          const meta: DictMeta = {
            id,
            name: id === DEMO_DICT_ID ? '演示词典（示例数据）' : '默认词典',
            description: '',
            builtin: id === DEMO_DICT_ID,
            createdAt: Date.now(),
          }
          await db.putDict(meta)
          finalDicts.push(meta)
        }
      }
      const hasSynonym = finalDicts.some((d) => d.id === SYNONYM_DICT_ID) || finalWords.some((w) => w.dictId === SYNONYM_DICT_ID)
      if (!hasSynonym) {
        const extra = synonymWords.map((w) => plain(w))
        await db.putDict(plain(synonymDict))
        await db.putWords(extra)
        await db.setKV('seeded', true)
        finalWords = [...finalWords, ...extra]
        finalDicts = [...finalDicts, { ...synonymDict }]
      }
    }

    appState.words = sortByLibraryOrder(finalWords)
    appState.dicts = finalDicts
    const map: ProgressMap = {}
    for (const p of progressList) map[p.wordId] = p
    appState.progress = map
    appState.settings = normalizeSettings(settingsRaw)
    appState.dailyStats = statsRaw && typeof statsRaw === 'object' ? statsRaw : {}
    appState.roundDraft = validateRoundDraft(draftRaw)
    appState.roundReports = Array.isArray(reportsRaw)
      ? reportsRaw.map(validateStudyReport).filter((r): r is StudyReport => r !== null).slice(0, MAX_SAVED_REPORTS)
      : []
    applyTheme()

    if (typeof window !== 'undefined' && window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
        if (appState.settings.theme === 'system') applyTheme()
      })
    }
  } catch (e) {
    appState.initError = '本地数据库初始化失败：' + errMsg(e)
  } finally {
    appState.ready = true
  }
}

// ---------------------------------------------------------------------------
// 只读计算
// ---------------------------------------------------------------------------
export const wordMap = computed(() => {
  const m = new Map<string, WordEntry>()
  for (const w of appState.words) m.set(w.id, w)
  return m
})

export const dictMap = computed(() => {
  const m = new Map<string, DictMeta>()
  for (const d of appState.dicts) m.set(d.id, d)
  return m
})

export const todayStat = computed<DailyStat>(() => {
  const key = dateKey()
  return appState.dailyStats[key] ?? { date: key, answered: 0, correct: 0, wrong: 0, newWords: 0, durationMs: 0 }
})

export const summary = computed(() => {
  let wrongBook = 0
  let favorite = 0
  let mastered = 0
  let learned = 0
  let totalCorrect = 0
  let totalSeen = 0
  for (const w of appState.words) {
    const p = appState.progress[w.id]
    if (!p) continue
    if (p.wrongBook) wrongBook++
    if (p.favorite) favorite++
    if (p.mastered) mastered++
    if (p.seen > 0) {
      learned++
      totalCorrect += p.correct
      totalSeen += p.seen
    }
  }
  return {
    totalWords: appState.words.length,
    dictCount: appState.dicts.length,
    wrongBook,
    favorite,
    mastered,
    learned,
    totalCorrect,
    totalSeen,
    accuracy: totalSeen > 0 ? totalCorrect / totalSeen : 0,
  }
})

export function progressOf(wordId: string): WordProgress {
  return getProgress(appState.progress, wordId)
}

export function dictNameOf(id: string): string {
  return dictMap.value.get(id)?.name ?? '未知词典'
}

// ---------------------------------------------------------------------------
// 词条增删改
// ---------------------------------------------------------------------------
export async function saveWordEntry(entry: WordEntry, persist = true): Promise<void> {
  const idx = appState.words.findIndex((w) => w.id === entry.id)
  if (idx >= 0) appState.words.splice(idx, 1, entry)
  else appState.words.push(entry)
  if (persist) {
    try {
      await db.putWord(plain(entry))
    } catch (e) {
      pushToast('词条保存失败：' + errMsg(e), 'error')
    }
  }
}

export async function createWord(fields: Omit<WordEntry, 'id' | 'accepted' | 'createdAt' | 'updatedAt'>): Promise<WordEntry> {
  const now = Date.now()
  const entry: WordEntry = { ...fields, id: uid('w'), accepted: [], createdAt: now, updatedAt: now }
  await saveWordEntry(entry)
  return entry
}

export async function updateWordFields(id: string, patch: Partial<WordEntry>): Promise<void> {
  const prev = wordMap.value.get(id)
  if (!prev) return
  const next: WordEntry = { ...prev, ...patch, id, updatedAt: Date.now() }
  await saveWordEntry(next)
}

export async function deleteWordById(id: string): Promise<void> {
  appState.words = appState.words.filter((w) => w.id !== id)
  if (appState.progress[id]) {
    delete appState.progress[id]
    await db.deleteProgress([id]).catch(() => {})
  }
  await db.deleteWord(id).catch((e) => pushToast('删除失败：' + errMsg(e), 'error'))
}

export async function deleteWordsByIds(ids: string[]): Promise<void> {
  if (!ids.length) return
  const set = new Set(ids)
  appState.words = appState.words.filter((w) => !set.has(w.id))
  for (const id of ids) delete appState.progress[id]
  try {
    await db.deleteWords(ids)
    await db.deleteProgress(ids)
  } catch (e) {
    pushToast('批量删除失败：' + errMsg(e), 'error')
  }
}

/** 把用户的答案手动加入该词条的“可接受答案” */
export async function addAcceptedAnswer(wordId: string, answer: string): Promise<boolean> {
  const w = wordMap.value.get(wordId)
  if (!w) return false
  const text = answer.trim().replace(/\s+/g, ' ')
  if (!text) return false
  const exists = [...w.replacements, ...w.accepted].some(
    (a) => a.toLowerCase().replace(/\s+/g, ' ') === text.toLowerCase().replace(/\s+/g, ' '),
  )
  if (exists) return false
  await saveWordEntry({ ...w, accepted: [...w.accepted, text], updatedAt: Date.now() })
  return true
}

// ---------------------------------------------------------------------------
// 词典
// ---------------------------------------------------------------------------
export async function createDict(name: string, description = ''): Promise<DictMeta> {
  const dict: DictMeta = {
    id: uid('dict'),
    name: name.trim() || '未命名词典',
    description,
    builtin: false,
    createdAt: Date.now(),
  }
  appState.dicts.push(dict)
  await db.putDict(plain(dict)).catch((e) => pushToast('词典创建失败：' + errMsg(e), 'error'))
  return dict
}

export async function renameDict(id: string, name: string): Promise<void> {
  const d = dictMap.value.get(id)
  if (!d) return
  const next = { ...d, name: name.trim() || d.name }
  const i = appState.dicts.findIndex((x) => x.id === id)
  if (i >= 0) appState.dicts.splice(i, 1, next)
  await db.putDict(plain(next)).catch(() => {})
}

export async function deleteDictAndWords(id: string): Promise<boolean> {
  const d = dictMap.value.get(id)
  if (!d) return false
  if (d.builtin) {
    pushToast('演示词典不能删除，可以在设置中重置它。', 'info')
    return false
  }
  const ids = appState.words.filter((w) => w.dictId === id).map((w) => w.id)
  await deleteWordsByIds(ids)
  appState.dicts = appState.dicts.filter((x) => x.id !== id)
  await db.deleteDict(id).catch(() => {})
  return true
}

/** 重置演示词典到初始示例数据（不影响其它词典与学习进度） */
export async function resetDemoDict(): Promise<void> {
  try {
    await db.deleteWordsByDict(DEMO_DICT_ID)
    await db.putDict(plain(demoDict))
    await db.putWords(demoWords.map((w) => plain(w)))
    appState.words = [...appState.words.filter((w) => w.dictId !== DEMO_DICT_ID), ...demoWords.map((w) => ({ ...w }))]
    if (!dictMap.value.has(DEMO_DICT_ID)) appState.dicts.push(demoDict)
    pushToast('演示词典已重置为初始示例数据。', 'success')
  } catch (e) {
    pushToast('重置演示词典失败：' + errMsg(e), 'error')
  }
}

/** 导入提交：把 applyImportPreview 生成的词条写入本地 */
export async function commitImportedWords(entries: WordEntry[]): Promise<void> {
  if (!entries.length) return
  try {
    await db.putWords(entries.map((e) => plain(e)))
  } catch (e) {
    pushToast('导入写入失败：' + errMsg(e), 'error')
    throw e
  }
  for (const e of entries) {
    const idx = appState.words.findIndex((w) => w.id === e.id)
    if (idx >= 0) appState.words.splice(idx, 1, e)
    else appState.words.push(e)
  }
}

// ---------------------------------------------------------------------------
// 学习记录
// ---------------------------------------------------------------------------
function persistStats(): void {
  db.setKV('dailyStats', plain(appState.dailyStats)).catch(() => {})
}

/** 记录一次作答：更新进度、错词本、每日统计（并落盘） */
export function recordAnswer(wordId: string, correct: boolean, durationMs = 0): WordProgress {
  const now = Date.now()
  const prev = appState.progress[wordId]
  const isNew = !prev || prev.seen === 0
  const next = applyAnswerToProgress(prev, wordId, correct, now)
  appState.progress[wordId] = next
  db.putProgress(plain(next)).catch((e) => pushToast('学习记录保存失败：' + errMsg(e), 'error'))

  const key = dateKey(new Date(now))
  appState.dailyStats[key] = updateDailyStat(
    appState.dailyStats[key],
    key,
    { correct, isNewWord: isNew },
    durationMs,
  )
  persistStats()
  return next
}

/** 只累加练习用时（如中途退出时补记） */
export function addPracticeTime(durationMs: number): void {
  if (durationMs <= 0) return
  const key = dateKey()
  const cur = appState.dailyStats[key]
  const base: DailyStat = cur
    ? { ...cur }
    : { date: key, answered: 0, correct: 0, wrong: 0, newWords: 0, durationMs: 0 }
  base.durationMs += durationMs
  appState.dailyStats[key] = base
  persistStats()
}

export async function toggleFavorite(wordId: string): Promise<boolean> {
  const prev = getProgress(appState.progress, wordId)
  const next: WordProgress = { ...prev, favorite: !prev.favorite }
  appState.progress[wordId] = next
  await db.putProgress(plain(next)).catch((e) => pushToast('保存失败：' + errMsg(e), 'error'))
  return next.favorite
}

export async function setWordMastered(wordId: string, mastered: boolean): Promise<void> {
  const prev = getProgress(appState.progress, wordId)
  const next = setMastered(prev, mastered)
  appState.progress[wordId] = next
  await db.putProgress(plain(next)).catch((e) => pushToast('保存失败：' + errMsg(e), 'error'))
}

export async function removeFromWrongBook(wordId: string): Promise<void> {
  const prev = appState.progress[wordId]
  if (!prev) return
  const next: WordProgress = { ...prev, wrongBook: false }
  appState.progress[wordId] = next
  await db.putProgress(plain(next)).catch(() => {})
}

/** 清除某个词的练习记录（回到“未学”状态，保留收藏？一并清除） */
export async function clearWordRecord(wordId: string): Promise<void> {
  delete appState.progress[wordId]
  await db.deleteProgress([wordId]).catch(() => {})
}

export async function clearAllRecords(): Promise<void> {
  const ids = Object.keys(appState.progress)
  appState.progress = {}
  await db.deleteProgress(ids).catch(() => {})
  appState.dailyStats = {}
  await db.setKV('dailyStats', {}).catch(() => {})
  appState.roundDraft = null
  appState.roundReports = []
  await db.deleteKV('roundDraft').catch(() => {})
  await db.deleteKV('roundReports').catch(() => {})
}

// ---------------------------------------------------------------------------
// 一轮学习：未完成草稿与完整报告
// ---------------------------------------------------------------------------
/** 保存未完成草稿（只存草稿，不生成任何报告） */
export async function saveRoundDraft(draft: RoundDraft): Promise<void> {
  const clean = validateRoundDraft(plain(draft))
  if (!clean) return
  appState.roundDraft = clean
  try {
    await db.setKV('roundDraft', plain(clean))
  } catch (e) {
    pushToast('学习进度自动保存失败：' + errMsg(e), 'error', 3200)
  }
}

/** 清除未完成草稿（主动放弃或整轮完整完成时调用） */
export async function clearRoundDraft(): Promise<void> {
  appState.roundDraft = null
  try {
    await db.deleteKV('roundDraft')
  } catch (e) {
    pushToast('清除未完成进度失败：' + errMsg(e), 'error')
  }
}

/** 保存一份完整报告（同一轮去重，最多保留 MAX_SAVED_REPORTS 份） */
export async function saveRoundReport(report: StudyReport): Promise<boolean> {
  const clean = validateStudyReport(plain(report))
  if (!clean) {
    pushToast('这份报告不是完整一轮的报告，未保存。', 'info')
    return false
  }
  const next = [clean, ...appState.roundReports.filter((r) => r.id !== clean.id && r.roundId !== clean.roundId)].slice(
    0,
    MAX_SAVED_REPORTS,
  )
  try {
    await db.setKV('roundReports', plain(next))
    appState.roundReports = next
    return true
  } catch (e) {
    pushToast('学习报告保存失败：' + errMsg(e), 'error')
    return false
  }
}

export async function deleteRoundReport(id: string): Promise<void> {
  const next = appState.roundReports.filter((r) => r.id !== id)
  try {
    await db.setKV('roundReports', plain(next))
    appState.roundReports = next
  } catch (e) {
    pushToast('删除报告失败：' + errMsg(e), 'error')
  }
}

// ---------------------------------------------------------------------------
// 备份 / 恢复 / 重置
// ---------------------------------------------------------------------------
export function createBackupText(): string {
  const payload = buildBackupPayload({
    words: appState.words,
    dicts: appState.dicts,
    progress: appState.progress,
    settings: appState.settings,
    dailyStats: appState.dailyStats,
    roundReports: appState.roundReports,
  })
  return backupToText(payload)
}

export async function restoreFromBackup(text: string): Promise<{ words: number; dicts: number }> {
  const parsed = parseBackupText(text)
  await db.clearAll()
  for (const d of parsed.dicts) await db.putDict(plain(d))
  await db.putWords(parsed.words.map((w) => plain(w)))
  await db.putProgressBatch(parsed.progressList.map((p) => plain(p)))
  await db.setKV('settings', plain(parsed.settings))
  await db.setKV('dailyStats', plain(parsed.dailyStats))
  await db.setKV('roundReports', plain(parsed.roundReports ?? []))
  await db.setKV('seeded', true)

  appState.words = parsed.words.map((w) => ({ ...w }))
  appState.dicts = parsed.dicts.map((d) => ({ ...d }))
  const map: ProgressMap = {}
  for (const p of parsed.progressList) map[p.wordId] = p
  appState.progress = map
  appState.settings = { ...parsed.settings, shortcuts: { ...parsed.settings.shortcuts } }
  appState.dailyStats = parsed.dailyStats
  appState.roundReports = (parsed.roundReports ?? []).map((r) => ({ ...r }))
  appState.roundDraft = null
  applyTheme()
  return { words: appState.words.length, dicts: appState.dicts.length }
}

/** 恢复默认设置（不动词库与进度） */
export async function resetSettings(): Promise<void> {
  appState.settings = { ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SETTINGS.shortcuts } }
  applyTheme()
  await db.setKV('settings', plain(appState.settings)).catch(() => {})
}

/** 清除全部数据并回到初始演示状态 */
export async function resetAllData(): Promise<void> {
  await db.clearAll()
  const seedDicts = [synonymDict, demoDict].map((d) => plain(d))
  const seedWords = [...synonymWords, ...demoWords].map((w) => plain(w))
  appState.words = seedWords.map((w) => ({ ...w }))
  appState.dicts = seedDicts.map((d) => ({ ...d }))
  appState.progress = {}
  appState.dailyStats = {}
  appState.roundDraft = null
  appState.roundReports = []
  appState.settings = { ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SETTINGS.shortcuts } }
  for (const d of seedDicts) await db.putDict(d)
  await db.putWords(seedWords)
  await db.setKV('seeded', true)
  await db.setKV('settings', plain(appState.settings))
  await db.setKV('dailyStats', {})
  applyTheme()
}
