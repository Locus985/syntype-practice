/**
 * 本地保存与完整学习流程的集成测试：使用 fake-indexeddb 模拟浏览器 IndexedDB。
 */
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { SynTypeDB } from '@/db/database'
import {
  addAcceptedAnswer,
  appState,
  createBackupText,
  deleteWordById,
  initApp,
  progressOf,
  recordAnswer,
  resetAllData,
  restoreFromBackup,
  saveWordEntry,
  setWordMastered,
  toggleFavorite,
} from '@/stores/app'
import { pickSmartQueue, dateKey } from '@/utils/study'
import { judgeAnswer } from '@/utils/text'
import { SYNONYM_DICT_ID } from '@/data/synonymWords'
import type { WordEntry } from '@/types'

describe('IndexedDB 本地保存', () => {
  it('初始化会写入内置的同义替换词库与演示词典，数据真实落盘，可被新连接读到（模拟刷新 / 重开浏览器）', async () => {
    await initApp()
    expect(appState.ready).toBe(true)
    expect(appState.initError).toBe('')
    expect(appState.dicts.length).toBeGreaterThanOrEqual(2)
    expect(appState.words.length).toBe(16 + 86)
    expect(appState.words.filter((w) => w.dictId === 'dict-demo')).toHaveLength(16)
    expect(appState.words.filter((w) => w.dictId === SYNONYM_DICT_ID)).toHaveLength(86)

    // 新建一个指向同名数据库的连接，模拟“刷新页面后重新打开”
    const db2 = new SynTypeDB('syntype-db')
    const words = await db2.getAllWords()
    const dicts = await db2.getAllDicts()
    expect(words).toHaveLength(16 + 86)
    expect(dicts.some((d) => d.id === 'dict-demo' && d.builtin)).toBe(true)
    expect(dicts.some((d) => d.id === SYNONYM_DICT_ID && d.builtin)).toBe(true)
    // 演示词条明确标注来源为演示数据
    expect(words.filter((w) => w.dictId === 'dict-demo').every((w) => w.source.includes('演示数据'))).toBe(true)
    // 同义词库词条不标“演示数据”，但标明了来源是人工整理
    expect(words.filter((w) => w.dictId === SYNONYM_DICT_ID).every((w) => w.source.includes('人工编写'))).toBe(true)
    await db2.close()
  })

  it('词典、词条、进度的增删改查都会写入 IndexedDB', async () => {
    const dbx = new SynTypeDB('syntype-db')
    const now = Date.now()
    const entry: WordEntry = {
      id: 'w-test-1',
      dictId: 'dict-test',
      word: 'testword',
      meaning: 'n. 测试词',
      replacements: ['sample', 'trial'],
      accepted: [],
      category: '阅读',
      frequency: '低频',
      example: '',
      exampleZh: '',
      exampleReplaced: '',
      source: '',
      note: '',
      createdAt: now,
      updatedAt: now,
    }
    await saveWordEntry(entry) // 写入内存状态与 IndexedDB
    expect((await dbx.getAllWords()).some((w) => w.id === 'w-test-1')).toBe(true)

    // 进度落盘：先答错 → 错词本
    const p = recordAnswer('w-test-1', false, 3000)
    expect(p.wrongBook).toBe(true)
    // recordAnswer 内部异步落盘，等一小会儿再读库
    await new Promise((r) => setTimeout(r, 40))
    const stored = (await dbx.getAllProgress()).find((x) => x.wordId === 'w-test-1')
    expect(stored).toBeTruthy()
    expect(stored!.wrongBook).toBe(true)
    expect(stored!.wrong).toBe(1)

    // 再答对两次 → 连续答对 2 次移出错词本；记录仍然保留
    recordAnswer('w-test-1', true, 1000)
    const p3 = recordAnswer('w-test-1', true, 1000)
    expect(p3.wrongBook).toBe(false)
    expect(p3.streak).toBe(2)
    expect(p3.correct).toBe(2)

    // 每日统计已写入并考虑了“新词”
    const today = dateKey()
    expect(appState.dailyStats[today].answered).toBeGreaterThanOrEqual(3)
    await new Promise((r) => setTimeout(r, 40))
    const statsStored = await dbx.getKV<Record<string, any>>('dailyStats')
    expect(statsStored?.[today]?.answered).toBeGreaterThanOrEqual(3)

    // 收藏 / 已掌握 / 追加接受答案
    await toggleFavorite('w-test-1')
    await addAcceptedAnswer('w-test-1', 'trial run')
    expect(appState.words.find((w) => w.id === 'w-test-1')!.accepted).toEqual(['trial run'])
    expect(judgeAnswer('trial run', entry.replacements, ['trial run']).correct).toBe(true)
    await setWordMastered('w-test-1', true)
    expect(appState.progress['w-test-1'].mastered).toBe(true)
    const wordsFromDb = await dbx.getAllWords()
    const savedWord = wordsFromDb.find((w) => w.id === 'w-test-1')!
    expect(savedWord.accepted).toEqual(['trial run'])
    await dbx.close()
  })

  it('备份 → 清空 → 恢复：词库、错词本、收藏、设置与统计完整还原', async () => {
    // 给 relieve 制造一条错词记录
    const relieve = appState.words.find((w) => w.word === 'relieve')!
    recordAnswer(relieve.id, false, 2000)
    expect(progressOf(relieve.id).wrongBook).toBe(true)

    const backup = createBackupText()
    const before = {
      words: appState.words.length,
      wrong: Object.values(appState.progress).filter((p) => p.wrongBook).length,
      favorites: Object.values(appState.progress).filter((p) => p.favorite).length,
    }
    expect(before.wrong).toBeGreaterThanOrEqual(1)

    // 清空所有数据 → 回到初始状态（内置同义词库 86 + 演示词典 16）
    await resetAllData()
    expect(appState.words).toHaveLength(16 + 86)
    expect(Object.keys(appState.progress)).toHaveLength(0)

    // 从备份恢复
    const res = await restoreFromBackup(backup)
    expect(res.words).toBe(before.words)
    expect(Object.values(appState.progress).filter((p) => p.wrongBook).length).toBe(before.wrong)
    expect(Object.values(appState.progress).filter((p) => p.favorite).length).toBe(before.favorites)
    expect(progressOf(relieve.id).wrongBook).toBe(true)

    // 恢复后的数据也落盘了
    const dbx = new SynTypeDB('syntype-db')
    expect((await dbx.getAllWords()).length).toBe(before.words)
    expect((await dbx.getAllProgress()).some((p) => p.wordId === relieve.id && p.wrongBook)).toBe(true)
    await dbx.close()
  })

  it('删除词条同时删除其学习记录', async () => {
    const target = appState.words.find((w) => w.word === 'rare')
    expect(target).toBeTruthy()
    const targetId = target!.id
    recordAnswer(targetId, false, 500)
    expect(appState.progress[targetId]).toBeTruthy()
    await deleteWordById(targetId)
    expect(appState.words.some((w) => w.id === targetId)).toBe(false)
    expect(appState.progress[targetId]).toBeUndefined()
    const dbx = new SynTypeDB('syntype-db')
    expect((await dbx.getAllWords()).some((w) => w.id === targetId)).toBe(false)
    expect((await dbx.getAllProgress()).some((p) => p.wordId === targetId)).toBe(false)
    await dbx.close()
  })

  it('错词会在智能模式选词中被优先安排（错词复习流程）', async () => {
    // 清空进度后手动制造：第 1 个词答错，其余未学
    await resetAllData()
    const first = appState.words[0]
    recordAnswer(first.id, false, 1000)
    const picked = pickSmartQueue(appState.words, appState.progress, 5, Date.now())
    expect(picked[0].id).toBe(first.id)
    expect(picked).toHaveLength(5)

    // 连续答对 2 次后移出错词本，不再是“错词优先”
    recordAnswer(first.id, true, 1000)
    recordAnswer(first.id, true, 1000)
    expect(progressOf(first.id).wrongBook).toBe(false)
    const picked2 = pickSmartQueue(appState.words, appState.progress, 5, Date.now() + 1)
    // 该词已学且未到复习时间，排在新词之后
    expect(picked2[0].id).not.toBe(first.id)
    // 该词已学且未到期，在新词足够时不会出现在这一批里
    expect(picked2.some((w) => w.id === first.id)).toBe(false)
  })
})
