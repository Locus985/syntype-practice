import { describe, expect, it } from 'vitest'
import {
  buildFirstLetterHint,
  buildHint,
  getAcceptedList,
  judgeAnswer,
  judgeRecallAll,
  normalizeAnswer,
  splitReplacements,
} from '@/utils/text'

describe('normalizeAnswer 书写归一', () => {
  it('忽略大小写、首尾空格和多余空格', () => {
    expect(normalizeAnswer('  Give   UP!! ')).toBe('give up')
    expect(normalizeAnswer('BE RESPONSIBLE FOR')).toBe('be responsible for')
  })

  it('统一弯引号与撇号：don’t / don\'t / dont 等价', () => {
    expect(normalizeAnswer('don’t')).toBe('dont')
    expect(normalizeAnswer("don't")).toBe('dont')
    expect(normalizeAnswer('DONT')).toBe('dont')
  })

  it('连字符与破折号当空格：well-known = well known', () => {
    expect(normalizeAnswer('well-known')).toBe('well known')
    expect(normalizeAnswer('well–known')).toBe('well known')
    expect(normalizeAnswer('well known')).toBe('well known')
  })

  it('常见英文标点被忽略', () => {
    expect(normalizeAnswer('Due to, the storm.')).toBe('due to the storm')
    expect(normalizeAnswer('"result in"')).toBe('result in')
    expect(normalizeAnswer('(on account of)')).toBe('on account of')
    expect(normalizeAnswer('give up?')).toBe('give up')
  })

  it('空输入与只有标点的输入归一为空', () => {
    expect(normalizeAnswer('   ')).toBe('')
    expect(normalizeAnswer('...!?')).toBe('')
    expect(normalizeAnswer('')).toBe('')
  })
})

describe('splitReplacements 拆分替换词', () => {
  it('支持英文竖线、全角竖线，清理空格并去重', () => {
    expect(splitReplacements('ease | alleviate｜ reduce')).toEqual(['ease', 'alleviate', 'reduce'])
    expect(splitReplacements('  give   up | give up | GIVE UP ')).toEqual(['give up'])
    expect(splitReplacements('ease |  | ease')).toEqual(['ease'])
    expect(splitReplacements('')).toEqual([])
    expect(splitReplacements(undefined as unknown as string)).toEqual([])
  })

  it('支持数组输入（JSON 里替换词是数组时）', () => {
    expect(splitReplacements(['ease', 'alleviate', 'ease'])).toEqual(['ease', 'alleviate'])
  })
})

describe('judgeAnswer 判分', () => {
  const reps = ['ease', 'alleviate', 'reduce', 'lessen']

  it('命中任意一个替换词即答对，并返回命中的原始形式', () => {
    expect(judgeAnswer('ease', reps)).toMatchObject({ correct: true, matched: 'ease' })
    expect(judgeAnswer('  Alleviate ', reps)).toMatchObject({ correct: true, matched: 'alleviate' })
    expect(judgeAnswer('alleviate.', reps)).toMatchObject({ correct: true, matched: 'alleviate' })
  })

  it('未命中词库答案时判错，且不臆断为“英语里错误”', () => {
    const r = judgeAnswer('lighten', reps)
    expect(r.correct).toBe(false)
    expect(r.matched).toBeNull()
  })

  it('空输入判错', () => {
    expect(judgeAnswer('', reps).correct).toBe(false)
    expect(judgeAnswer('   ', reps).correct).toBe(false)
    expect(judgeAnswer('...', reps).correct).toBe(false)
  })

  it('短语和空格变体都能命中', () => {
    const phrases = ['give up', 'result in', 'be responsible for']
    expect(judgeAnswer('give  up', phrases).correct).toBe(true)
    expect(judgeAnswer('result in.', phrases).correct).toBe(true)
    expect(judgeAnswer('Be Responsible For', phrases).correct).toBe(true)
    expect(judgeAnswer('be responsible', phrases).correct).toBe(false)
  })

  it('手动追加的“可接受答案”参与判分', () => {
    expect(judgeAnswer('lighten', reps, ['lighten'])).toMatchObject({ correct: true, matched: 'lighten' })
    expect(judgeAnswer('LIGHTEN', reps, ['lighten']).correct).toBe(true)
  })

  it('getAcceptedList 合并预设替换词与可接受答案并去重', () => {
    expect(getAcceptedList(['ease', 'reduce'], ['Reduce', 'lighten'])).toEqual(['ease', 'reduce', 'lighten'])
  })
})

describe('默写“必须写出全部替换词”', () => {
  const reps = ['ease', 'alleviate']

  it('按顺序全部写对才算通过（同样做归一化）', () => {
    const ok = judgeRecallAll(['Ease ', 'alleviate.'], reps)
    expect(ok.correct).toBe(true)
    expect(ok.slots.every((s) => s.correct)).toBe(true)
  })

  it('顺序不对不算通过', () => {
    const r = judgeRecallAll(['alleviate', 'ease'], reps)
    expect(r.correct).toBe(false)
    expect(r.slots[0].correct).toBe(false)
    expect(r.slots[1].correct).toBe(false)
  })

  it('有空或错误的空不通过，并能定位到具体空', () => {
    const r = judgeRecallAll(['ease', ''], reps)
    expect(r.correct).toBe(false)
    expect(r.slots[0].correct).toBe(true)
    expect(r.slots[1].correct).toBe(false)
  })
})

describe('拼写提示', () => {
  it('逐级揭示字母，保留空格', () => {
    expect(buildHint('give up', 1)).toBe('g___ __')
    expect(buildHint('give up', 2)).toBe('gi__ __')
    expect(buildHint('give up', 7)).toBe('give up')
  })

  it('首字母提示给出每个单词的首字母', () => {
    expect(buildFirstLetterHint('give up')).toBe('g___ u_')
    expect(buildFirstLetterHint('due to')).toBe('d__ t_')
  })
})
