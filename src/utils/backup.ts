/** 学习数据完整备份 / 恢复的序列化与校验 */
import type { DailyStat, DictMeta, Settings, WordEntry, WordProgress } from '@/types'
import { DEFAULT_SETTINGS } from '@/types'
import type { BackupPayload } from '@/db/database'
import { validateStudyReport, type StudyReport } from '@/utils/roundReport'

export function buildBackupPayload(data: {
  words: WordEntry[]
  dicts: DictMeta[]
  progress: Record<string, WordProgress>
  settings: Settings
  dailyStats: Record<string, DailyStat>
  roundReports?: StudyReport[]
}): BackupPayload {
  return {
    app: 'SynType',
    version: 1,
    exportedAt: new Date().toISOString(),
    words: data.words,
    dicts: data.dicts,
    progress: Object.values(data.progress),
    settings: data.settings,
    dailyStats: data.dailyStats,
    roundReports: data.roundReports ?? [],
  }
}

export function backupToText(payload: BackupPayload): string {
  return JSON.stringify(payload, null, 2)
}

function sanitizeWord(raw: any): WordEntry | null {
  if (!raw || typeof raw !== 'object') return null
  if (typeof raw.id !== 'string' || typeof raw.word !== 'string' || typeof raw.meaning !== 'string') return null
  if (!Array.isArray(raw.replacements)) return null
  const replacements = raw.replacements.map((x: unknown) => String(x ?? '').trim()).filter(Boolean)
  if (!replacements.length) return null
  const now = Date.now()
  return {
    id: raw.id,
    dictId: typeof raw.dictId === 'string' && raw.dictId ? raw.dictId : 'dict-imported',
    word: raw.word.trim(),
    meaning: raw.meaning.trim(),
    replacements,
    accepted: Array.isArray(raw.accepted) ? raw.accepted.map((x: unknown) => String(x ?? '').trim()).filter(Boolean) : [],
    category: raw.category === '阅读' || raw.category === '听力' || raw.category === '阅读与听力' ? raw.category : '阅读与听力',
    frequency: raw.frequency === '高频' || raw.frequency === '中频' || raw.frequency === '低频' ? raw.frequency : '',
    example: typeof raw.example === 'string' ? raw.example : '',
    exampleZh: typeof raw.exampleZh === 'string' ? raw.exampleZh : '',
    exampleReplaced: typeof raw.exampleReplaced === 'string' ? raw.exampleReplaced : '',
    source: typeof raw.source === 'string' ? raw.source : '',
    note: typeof raw.note === 'string' ? raw.note : '',
    phonetic: typeof raw.phonetic === 'string' && raw.phonetic ? raw.phonetic : undefined,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
  }
}

function sanitizeProgress(raw: any): WordProgress | null {
  if (!raw || typeof raw !== 'object' || typeof raw.wordId !== 'string') return null
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  return {
    wordId: raw.wordId,
    seen: num(raw.seen),
    correct: num(raw.correct),
    wrong: num(raw.wrong),
    streak: num(raw.streak),
    level: num(raw.level),
    wrongBook: !!raw.wrongBook,
    favorite: !!raw.favorite,
    mastered: !!raw.mastered,
    lastResult: raw.lastResult === 'correct' || raw.lastResult === 'wrong' ? raw.lastResult : '',
    lastReviewedAt: num(raw.lastReviewedAt),
    nextReviewAt: num(raw.nextReviewAt),
  }
}

function sanitizeDict(raw: any, now: number): DictMeta | null {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null
  return {
    id: raw.id,
    name: raw.name.trim() || '未命名词典',
    description: typeof raw.description === 'string' ? raw.description : '',
    builtin: !!raw.builtin,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
  }
}

function mergeSettings(raw: any): Settings {
  const s = raw && typeof raw === 'object' ? raw : {}
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    autoSaveRoundReport:
      typeof s.autoSaveRoundReport === 'boolean' ? s.autoSaveRoundReport : DEFAULT_SETTINGS.autoSaveRoundReport,
    shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...(s.shortcuts ?? {}) },
  }
}

/** 解析备份文本并做宽松校验；格式不对时抛出中文错误 */
export function parseBackupText(text: string): BackupPayload & { progressList: WordProgress[] } {
  let parsed: any
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('备份文件不是有效的 JSON，无法读取。')
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('备份文件内容格式不正确。')
  if (parsed.app !== 'SynType') {
    throw new Error('这不是 SynType 的备份文件（缺少 app: "SynType" 标识）。')
  }
  if (!Array.isArray(parsed.words) || !Array.isArray(parsed.dicts)) {
    throw new Error('备份文件缺少 words 或 dicts 字段，无法恢复。')
  }
  const now = Date.now()
  const words = parsed.words.map(sanitizeWord).filter(Boolean) as WordEntry[]
  const dicts = parsed.dicts.map((d: any) => sanitizeDict(d, now)).filter(Boolean) as DictMeta[]
  if (!words.length) throw new Error('备份文件中没有可恢复的词条。')
  const progressList = (Array.isArray(parsed.progress) ? parsed.progress : [])
    .map(sanitizeProgress)
    .filter(Boolean) as WordProgress[]

  // 确保每个词条都有对应词典
  const dictIds = new Set(dicts.map((d) => d.id))
  for (const w of words) {
    if (!dictIds.has(w.dictId)) {
      dicts.push({
        id: w.dictId,
        name: '导入的词典',
        description: '恢复备份时自动创建',
        builtin: false,
        createdAt: now,
      })
      dictIds.add(w.dictId)
    }
  }

  const dailyStats: Record<string, DailyStat> = {}
  if (parsed.dailyStats && typeof parsed.dailyStats === 'object') {
    for (const [k, v] of Object.entries(parsed.dailyStats)) {
      const d = v as any
      if (!d || typeof d !== 'object') continue
      dailyStats[k] = {
        date: k,
        answered: Number(d.answered) || 0,
        correct: Number(d.correct) || 0,
        wrong: Number(d.wrong) || 0,
        newWords: Number(d.newWords) || 0,
        durationMs: Number(d.durationMs) || 0,
      }
    }
  }

  return {
    app: 'SynType',
    version: 1,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    words,
    dicts,
    progress: progressList,
    progressList,
    settings: mergeSettings(parsed.settings),
    dailyStats,
    roundReports: (Array.isArray(parsed.roundReports) ? (parsed.roundReports as unknown[]) : [])
      .map((x: unknown) => validateStudyReport(x))
      .filter((r): r is StudyReport => r !== null),
  }
}
