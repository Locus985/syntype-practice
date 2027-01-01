import { describe, expect, it } from 'vitest'
import type { WordEntry } from '@/types'
import {
  applyAnswerToProgress,
  dateKey,
  defaultProgress,
  formatDuration,
  pickFreeChapter,
  pickSmartQueue,
  requeueWord,
  setMastered,
  shuffleArray,
  sortByLibraryOrder,
  updateDailyStat,
  type ProgressMap,
} from '@/utils/study'

function makeWord(id: string, order: number): WordEntry {
  return {
    id,
    dictId: 'd1',
    word: `w-${id}`,
    meaning: '释义',
    replacements: ['r1', 'r2'],
    accepted: [],
    category: '阅读',
    frequency: '高频',
    example: '',
    exampleZh: '',
    exampleReplaced: '',
    source: '',
    note: '',
    createdAt: order,
    updatedAt: order,
  }
}

describe('错词本与复习节奏', () => {
  const NOW = 1_700_000_000_000

  it('答错：进入错词本，连续答对清零，10 分钟后可复习', () => {
    const p = applyAnswerToProgress(undefined, 'w1', false, NOW)
    expect(p.wrong).toBe(1)
    expect(p.streak).toBe(0)
    expect(p.level).toBe(0)
    expect(p.wrongBook).toBe(true)
    expect(p.lastResult).toBe('wrong')
    expect(p.nextReviewAt).toBe(NOW + 10 * 60 * 1000)
  })

  it('答错后答对 1 次：仍在错词本；连续答对 2 次才移出', () => {
    let p = applyAnswerToProgress(undefined, 'w1', false, NOW)
    p = applyAnswerToProgress(p, 'w1', true, NOW + 1000)
    expect(p.wrongBook).toBe(true)
    expect(p.streak).toBe(1)
    expect(p.level).toBe(1)
    expect(p.nextReviewAt).toBe(NOW + 1000 + 24 * 60 * 60 * 1000)
    p = applyAnswerToProgress(p, 'w1', true, NOW + 2000)
    expect(p.wrongBook).toBe(false)
    expect(p.streak).toBe(2)
    expect(p.level).toBe(2)
  })

  it('答对后再答错：等级回退，重新进入错词本', () => {
    let p = applyAnswerToProgress(undefined, 'w1', true, NOW) // level 1
    p = applyAnswerToProgress(p, 'w1', true, NOW) // level 2
    expect(p.level).toBe(2)
    expect(p.wrongBook).toBe(false)
    p = applyAnswerToProgress(p, 'w1', false, NOW)
    expect(p.level).toBe(0)
    expect(p.wrongBook).toBe(true)
    expect(p.streak).toBe(0)
  })

  it('等级有上限，不会越界', () => {
    let p = defaultProgress('w1')
    for (let i = 0; i < 30; i++) p = applyAnswerToProgress(p, 'w1', true, NOW)
    expect(p.level).toBeLessThanOrEqual(6)
    expect(Number.isFinite(p.nextReviewAt)).toBe(true)
  })

  it('标记已掌握时同时移出错词本', () => {
    const p = applyAnswerToProgress(undefined, 'w1', false, NOW)
    expect(p.wrongBook).toBe(true)
    const m = setMastered(p, true)
    expect(m.mastered).toBe(true)
    expect(m.wrongBook).toBe(false)
    expect(setMastered(m, false).mastered).toBe(false)
  })

  it('不修改传入的旧进度对象（纯函数）', () => {
    const old = defaultProgress('w1')
    const snapshot = JSON.stringify(old)
    applyAnswerToProgress(old, 'w1', false, NOW)
    expect(JSON.stringify(old)).toBe(snapshot)
  })
})

describe('答题记录模拟：错词重复练习流程', () => {
  const NOW = 1_700_000_000_000

  it('答错后重新排队 → 至少隔一题再出现 → 最终答对', () => {
    // 本章队列（出队后剩余 ['w2','w3']）
    let queue = ['w2', 'w3']
    // w1 答错，重新插入队列（rng 固定 0 → 插到第 1 个之后，即紧跟 w2）
    queue = requeueWord(queue, 'w1', () => 0)
    expect(queue).toEqual(['w2', 'w1', 'w3'])
    // 下一次出现不是紧接着的下一题
    expect(queue[0]).toBe('w2')

    // 再次答对后不再入队
    queue = queue.filter((x) => x !== 'w1')
    expect(queue).not.toContain('w1')

    // 进度：先错后对，错词本仍保留到连续答对 2 次
    let p = applyAnswerToProgress(undefined, 'w1', false, NOW)
    p = applyAnswerToProgress(p, 'w1', true, NOW + 5000)
    expect(p.wrongBook).toBe(true)
    p = applyAnswerToProgress(p, 'w1', true, NOW + 9000)
    expect(p.wrongBook).toBe(false)
  })

  it('队列空时答错的词成为下一题（不会丢词），且不会紧挨着下一题出现', () => {
    expect(requeueWord([], 'w1')).toEqual(['w1'])
    const q = requeueWord(['w1', 'w2'], 'w1')
    expect(q).toEqual(['w2', 'w1']) // 排到剩余队列末尾，至少间隔 1 题
  })

  it('重新排队不会重复插入同一个词', () => {
    const q = requeueWord(['w2', 'w1', 'w3'], 'w1', () => 0)
    expect(q.filter((x) => x === 'w1')).toHaveLength(1)
    expect(q).toEqual(['w2', 'w1', 'w3'])
  })
})

describe('智能模式选词 pickSmartQueue', () => {
  const NOW = 1_700_000_000_000
  const words = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => makeWord(id, i))

  function progressWith(overrides: Partial<Record<string, Partial<ReturnType<typeof defaultProgress>>>>): ProgressMap {
    const map: ProgressMap = {}
    for (const [id, patch] of Object.entries(overrides)) {
      map[id] = { ...defaultProgress(id), ...patch } as ReturnType<typeof defaultProgress>
    }
    return map
  }

  it('优先级：错词本 → 到期复习 → 新词 → 未到期已学词；已掌握跳过', () => {
    const map = progressWith({
      a: { seen: 3, wrongBook: true, nextReviewAt: NOW + 5000, lastReviewedAt: NOW - 100 }, // 错词（未到期但错词优先）
      b: { seen: 2, wrongBook: false, nextReviewAt: NOW - 1000 }, // 到期复习
      c: { seen: 1, wrongBook: false, nextReviewAt: NOW + 999999 }, // 已学未到期
      f: { seen: 2, mastered: true }, // 已掌握
    })
    // d、e 是新词（无进度）
    const picked = pickSmartQueue(words, map, 10, NOW).map((w) => w.id)
    expect(picked).toEqual(['a', 'b', 'd', 'e', 'c'])
    expect(picked).not.toContain('f')
  })

  it('按每章数量截断', () => {
    const picked = pickSmartQueue(words, {}, 2, NOW).map((w) => w.id)
    expect(picked).toEqual(['a', 'b'])
    expect(pickSmartQueue(words, {}, 0, NOW)).toEqual([])
  })

  it('错词之间按到期时间排序（最久该复习的在前）', () => {
    const map = progressWith({
      b: { seen: 1, wrongBook: true, nextReviewAt: NOW - 500 },
      a: { seen: 1, wrongBook: true, nextReviewAt: NOW - 1000 },
    })
    const picked = pickSmartQueue(words, map, 1, NOW).map((w) => w.id)
    expect(picked).toEqual(['a'])
  })

  it('全部已掌握时返回空（不硬塞已掌握的词）', () => {
    const map: ProgressMap = {}
    for (const w of words) map[w.id] = { ...defaultProgress(w.id), seen: 1, mastered: true }
    expect(pickSmartQueue(words, map, 5, NOW)).toEqual([])
  })
})

describe('自由模式分章 pickFreeChapter', () => {
  const words = Array.from({ length: 45 }, (_, i) => makeWord(`w${i + 1}`, i))

  it('按每章数量切分，越界章节收敛到最后一章', () => {
    const c2 = pickFreeChapter(words, 2, 20)
    expect(c2.chapterCount).toBe(3)
    expect(c2.items.map((w) => w.id)).toEqual(['w41', 'w42', 'w43', 'w44', 'w45'])

    const over = pickFreeChapter(words, 99, 20)
    expect(over.index).toBe(2)
    expect(over.items).toHaveLength(5)

    const neg = pickFreeChapter(words, -3, 20)
    expect(neg.index).toBe(0)
    expect(neg.items).toHaveLength(20)
  })

  it('空列表时返回空章节而不是报错', () => {
    const info = pickFreeChapter([], 0, 20)
    expect(info.chapterCount).toBe(1)
    expect(info.items).toEqual([])
    expect(info.total).toBe(0)
  })
})

describe('词库顺序、随机与每日统计', () => {
  it('sortByLibraryOrder 以 createdAt 升序，再按 id', () => {
    const a = makeWord('b', 2)
    const b = makeWord('a', 1)
    const c = makeWord('c', 1)
    expect(sortByLibraryOrder([a, b, c]).map((w) => w.id)).toEqual(['a', 'c', 'b'])
  })

  it('shuffleArray 不改变原数组且结果等长', () => {
    const src = [1, 2, 3, 4, 5]
    const out = shuffleArray(src, () => 0)
    expect(out).toHaveLength(5)
    expect(src).toEqual([1, 2, 3, 4, 5])
    expect(out.slice().sort()).toEqual([1, 2, 3, 4, 5])
  })

  it('updateDailyStat 累加作答、正确、错误、新词与用时', () => {
    let s = updateDailyStat(undefined, '2026-12-29', { correct: true, isNewWord: true }, 5000)
    s = updateDailyStat(s, '2026-12-29', { correct: false, isNewWord: false }, 3000)
    s = updateDailyStat(s, '2026-12-29', { correct: true, isNewWord: true }, 2000)
    expect(s).toMatchObject({ date: '2026-12-29', answered: 3, correct: 2, wrong: 1, newWords: 2, durationMs: 10000 })
  })

  it('dateKey / formatDuration 格式正确', () => {
    expect(dateKey(new Date(2026, 11, 29))).toBe('2026-12-29')
    expect(dateKey(new Date(2026, 0, 5))).toBe('2026-01-05')
    expect(formatDuration(0)).toBe('0:00')
    expect(formatDuration(65_000)).toBe('1:05')
    expect(formatDuration(3_665_000)).toBe('1:01:05')
  })
})
