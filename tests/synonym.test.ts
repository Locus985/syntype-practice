/**
 * 内置「同义替换高频词库」的数据质量检查：
 * 条数、唯一性、替换词可判分命中、字段齐全、不编造音标与真题出处。
 */
import { describe, expect, it } from 'vitest'
import { SYNONYM_DICT_ID, SYNONYM_SOURCE, synonymDict, synonymWords } from '@/data/synonymWords'
import { demoWords } from '@/data/demoWords'
import { judgeAnswer, normalizeAnswer } from '@/utils/text'

describe('内置同义替换词库（数据质量）', () => {
  it('共 86 条，id 与考点词都不重复，且与演示词典不重复', () => {
    expect(synonymWords).toHaveLength(86)
    expect(synonymDict.id).toBe(SYNONYM_DICT_ID)
    expect(new Set(synonymWords.map((w) => w.id)).size).toBe(86)

    const words = synonymWords.map((w) => normalizeAnswer(w.word))
    expect(new Set(words).size).toBe(86)

    const demo = new Set(demoWords.map((w) => normalizeAnswer(w.word)))
    expect(words.filter((w) => demo.has(w))).toEqual([])
  })

  it('每条至少有 2 个替换词，彼此不重复，写任意一个都能判对', () => {
    for (const w of synonymWords) {
      expect(w.dictId).toBe(SYNONYM_DICT_ID)
      expect(w.word.trim()).not.toBe('')
      expect(w.meaning.trim()).not.toBe('')
      expect(w.replacements.length).toBeGreaterThanOrEqual(2)

      const norm = w.replacements.map((r) => normalizeAnswer(r))
      expect(norm.every((r) => r.length > 0)).toBe(true)
      expect(new Set(norm).size).toBe(norm.length)
      // 替换词不能就是考点词自己，否则这题白给
      expect(norm).not.toContain(normalizeAnswer(w.word))

      for (const r of w.replacements) {
        // 全大写输入也应命中（验证归一化对大小写不敏感）
        expect(judgeAnswer(r.toUpperCase(), w.replacements, []).correct).toBe(true)
      }
    }
  })

  it('分类、频率、例句、来源齐全；音标留空、不出现真题命中类字样', () => {
    for (const w of synonymWords) {
      expect(['阅读', '听力', '阅读与听力']).toContain(w.category)
      expect(['高频', '中频', '低频']).toContain(w.frequency)
      expect(w.example.length).toBeGreaterThan(8)
      expect(w.exampleZh.length).toBeGreaterThan(4)
      expect(w.exampleReplaced.length).toBeGreaterThan(8)
      expect(w.exampleReplaced).not.toBe(w.example)
      expect(w.source).toBe(SYNONYM_SOURCE)
      expect(w.phonetic).toBe('')
      expect(w.source).not.toMatch(/真题命中|官方词库|命中率/)
    }
  })

  it('内置词典总计 102 条（同义库 86 + 演示词典 16）', () => {
    expect(new Set([...synonymWords, ...demoWords].map((w) => w.id)).size).toBe(102)
    expect(new Set([...synonymWords, ...demoWords].map((w) => normalizeAnswer(w.word))).size).toBe(102)
  })
})
