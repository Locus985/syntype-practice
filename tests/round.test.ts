import { describe, expect, it } from 'vitest'
import type { WordEntry } from '@/types'
import {
  ANY_REP,
  ROUND_STAGES,
  REVIEW_STYLES,
  buildReviewQueue,
  buildStageItems,
  buildStagePlan,
  buildStageQueue,
  expandRepItems,
  feedbackTypingCells,
  judgeExact,
  liveTypingCells,
  nextStageOf,
  repItemKey,
  requeueItem,
  reviewStyleFor,
  shouldSubmitOnSpace,
  normalizeReviewRounds,
  roundTarget,
  summarizeRound,
  summarizeStage,
  typedFeedback,
} from '@/utils/round'

function word(replacements: string[]): Pick<WordEntry, 'replacements'> {
  return { replacements }
}

describe('roundTarget：本轮跟写 / 听写的目标替换词', () => {
  it('第一次见（seen=0）取第一个替换词', () => {
    expect(roundTarget(word(['ease', 'alleviate', 'reduce', 'lessen']), 0)).toBe('ease')
  })

  it('按已作答次数在替换词里轮换', () => {
    const w = word(['ease', 'alleviate', 'reduce', 'lessen'])
    expect(roundTarget(w, 1)).toBe('alleviate')
    expect(roundTarget(w, 2)).toBe('reduce')
    expect(roundTarget(w, 3)).toBe('lessen')
    expect(roundTarget(w, 4)).toBe('ease')
  })

  it('负数或非数字按 0 处理，不越界', () => {
    const w = word(['crucial', 'vital'])
    expect(roundTarget(w, -3)).toBe('vital')
    expect(roundTarget(w, NaN)).toBe('crucial')
    expect(roundTarget(w, 2)).toBe('crucial')
  })

  it('没有替换词时返回空串', () => {
    expect(roundTarget(word([]), 5)).toBe('')
  })
})

describe('judgeExact：跟写 / 听写只认目标词', () => {
  it('完全一致才算对（忽略大小写、首尾空格）', () => {
    expect(judgeExact('  Alleviate ', 'alleviate')).toEqual({ correct: true, matched: 'alleviate' })
  })

  it('写成了别的替换词不算对（听写要写听到的那个词）', () => {
    expect(judgeExact('ease', 'alleviate')).toEqual({ correct: false, matched: null })
  })

  it('拼错一个字母不算对', () => {
    expect(judgeExact('allevate', 'alleviate').correct).toBe(false)
  })

  it('短语的连字符、大小写、多余空格按归一化处理', () => {
    expect(judgeExact('Lead  To', 'lead to').correct).toBe(true)
    expect(judgeExact('lead-to', 'lead to').correct).toBe(true)
    expect(judgeExact('resultin', 'result in').correct).toBe(false)
  })

  it('空输入与空目标一律不算对', () => {
    expect(judgeExact('', 'ease').correct).toBe(false)
    expect(judgeExact('ease', '').correct).toBe(false)
    expect(judgeExact('   ', 'ease').correct).toBe(false)
  })
})

describe('复习板块的提示轮换', () => {
  it('三种提示按 跟写 → 默写 → 听写 循环', () => {
    expect(reviewStyleFor(0)).toBe('follow')
    expect(reviewStyleFor(1)).toBe('recall')
    expect(reviewStyleFor(2)).toBe('dictation')
    expect(reviewStyleFor(3)).toBe('follow')
    expect(REVIEW_STYLES.length).toBe(3)
  })

  it('offset 可以整体错开起点，负数也不会算错', () => {
    expect(reviewStyleFor(0, 1)).toBe('recall')
    expect(reviewStyleFor(1, 1)).toBe('dictation')
    expect(reviewStyleFor(-1)).toBe('dictation')
  })
})

describe('buildReviewQueue：复习板块的出题顺序', () => {
  it('出过错的词优先，其余词按原顺序补在后面', () => {
    expect(buildReviewQueue(['a', 'b', 'c', 'd', 'e'], ['d', 'b'])).toEqual(['d', 'b', 'a', 'c', 'e'])
  })

  it('优先级列表去重，且不会带进本轮以外的词', () => {
    expect(buildReviewQueue(['a', 'b', 'c'], ['c', 'c', 'x', 'a'])).toEqual(['c', 'a', 'b'])
  })

  it('没有错词时就是本轮全部词的原顺序', () => {
    expect(buildReviewQueue(['a', 'b', 'c'], [])).toEqual(['a', 'b', 'c'])
  })

  it('不修改传入的数组', () => {
    const all = ['a', 'b', 'c']
    const pri = ['c']
    buildReviewQueue(all, pri)
    expect(all).toEqual(['a', 'b', 'c'])
    expect(pri).toEqual(['c'])
  })
})

describe('buildStageQueue：单个板块的初始队列', () => {
  it('关闭随机时保持词库顺序并去重', () => {
    expect(buildStageQueue(['a', 'b', 'a', 'c'], false)).toEqual(['a', 'b', 'c'])
  })

  it('开启随机时元素不丢不重', () => {
    const q = buildStageQueue(['a', 'b', 'c', 'd'], true, () => 0.42)
    expect(q.slice().sort()).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('typedFeedback：跟写时的逐字高亮', () => {
  it('打对的字母标 ok，打错的标 bad，没打到的标 pending', () => {
    const out = typedFeedback('ease', 'eaX')
    expect(out.map((c) => c.state)).toEqual(['ok', 'ok', 'bad', 'pending'])
    expect(out.map((c) => c.ch).join('')).toBe('ease')
  })

  it('大小写不敏感', () => {
    expect(typedFeedback('lead to', 'LEAD').map((c) => c.state)).toEqual(['ok', 'ok', 'ok', 'ok', 'pending', 'pending', 'pending'])
  })

  it('输入超长时只显示目标词本身的字母', () => {
    expect(typedFeedback('ease', 'easeeee').length).toBe(4)
  })
})

describe('板块顺序与汇总', () => {
  it('四个板块顺序固定：跟写 → 默写 → 听写 → 复习', () => {
    expect(ROUND_STAGES).toEqual(['follow', 'recall', 'dictation', 'review'])
  })

  it('nextStageOf 走到最后一个板块返回 null', () => {
    expect(nextStageOf('follow')).toBe('recall')
    expect(nextStageOf('recall')).toBe('dictation')
    expect(nextStageOf('dictation')).toBe('review')
    expect(nextStageOf('review')).toBeNull()
  })

  it('summarizeRound 把各板块的首次对错、跳过、作答次数、用时加总', () => {
    const sum = summarizeRound([
      { stage: 'follow', total: 4, firstCorrect: 3, firstWrong: 1, skipped: 0, attempts: 4, durationMs: 1000 },
      { stage: 'recall', total: 4, firstCorrect: 2, firstWrong: 2, skipped: 0, attempts: 4, durationMs: 2000 },
      { stage: 'dictation', total: 4, firstCorrect: 1, firstWrong: 2, skipped: 1, attempts: 3, durationMs: 3000 },
      { stage: 'review', total: 4, firstCorrect: 4, firstWrong: 0, skipped: 0, attempts: 6, durationMs: 4000 },
    ])
    expect(sum.total).toBe(16)
    expect(sum.firstCorrect).toBe(10)
    expect(sum.firstWrong).toBe(5)
    expect(sum.skipped).toBe(1)
    expect(sum.attempts).toBe(17)
    expect(sum.durationMs).toBe(10000)
    expect(Math.round(sum.accuracy * 100)).toBe(67)
  })

  it('没有作答记录时正确率为 0 而不是 NaN', () => {
    expect(summarizeRound([]).accuracy).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// 分组：同一个考点词的替换词放在一起
// ---------------------------------------------------------------------------
const REPS: Record<string, string[]> = {
  w1: ['ease', 'alleviate', 'reduce'],
  w2: ['lead to', 'result in'],
  w3: [],
  w4: ['crucial'],
}
const repsOf = (id: string) => REPS[id]

describe('expandRepItems：把考点词展开成替换词题目', () => {
  it('同一考点词的替换词按词库顺序连续排列，不同考点词不交叉', () => {
    const items = expandRepItems(['w1', 'w2'], repsOf)
    expect(items.map((x) => x.key)).toEqual([
      repItemKey('w1', 0),
      repItemKey('w1', 1),
      repItemKey('w1', 2),
      repItemKey('w2', 0),
      repItemKey('w2', 1),
    ])
    expect(items.map((x) => x.repIdx)).toEqual([0, 1, 2, 0, 1])
    expect(items.every((x) => x.wordId === 'w1' || x.wordId === 'w2')).toBe(true)
  })

  it('没有替换词的考点词不产生题目', () => {
    expect(expandRepItems(['w3', 'w4'], repsOf).map((x) => x.key)).toEqual([repItemKey('w4', 0)])
  })

  it('未知考点词按没有替换词处理，不报错', () => {
    expect(expandRepItems(['nope'], repsOf)).toEqual([])
  })
})

describe('buildStageItems：四个板块的题目', () => {
  it('跟写 / 听写：每个考点词的全部替换词一组一组出', () => {
    for (const stage of ['follow', 'dictation'] as const) {
      const items = buildStageItems(stage, { wordIds: ['w1', 'w2'], replacementsOf: repsOf })
      expect(items.map((x) => x.key)).toEqual(['w1#0', 'w1#1', 'w1#2', 'w2#0', 'w2#1'])
    }
  })

  it('默写默认：每个考点词一题（任意一个替换词即通过）', () => {
    const items = buildStageItems('recall', { wordIds: ['w1', 'w2'], replacementsOf: repsOf })
    expect(items.map((x) => x.key)).toEqual(['w1#-1', 'w2#-1'])
    expect(items.every((x) => x.repIdx === ANY_REP)).toBe(true)
  })

  it('默写开启“必须写出全部替换词”：按顺序逐个替换词出题', () => {
    const items = buildStageItems('recall', { wordIds: ['w1', 'w2'], replacementsOf: repsOf, recallAll: true })
    expect(items.map((x) => x.key)).toEqual(['w1#0', 'w1#1', 'w1#2', 'w2#0', 'w2#1'])
  })

  it('复习：按传入的考点词优先顺序整组展开', () => {
    const items = buildStageItems('review', {
      wordIds: ['w1', 'w2'],
      reviewWordIds: ['w2', 'w1'],
      replacementsOf: repsOf,
    })
    expect(items.map((x) => x.key)).toEqual(['w2#0', 'w2#1', 'w1#0', 'w1#1', 'w1#2'])
  })

  it('随机顺序只打乱考点词组之间的顺序，组内替换词顺序不变', () => {
    const items = buildStageItems('follow', {
      wordIds: ['w1', 'w2', 'w4'],
      replacementsOf: repsOf,
      shuffle: true,
      rng: () => 0.99,
    })
    const order = items.map((x) => x.wordId)
    // 每个词出现的位置必须是一段连续的区间
    const spans = new Map<string, [number, number]>()
    order.forEach((id, i) => {
      const cur = spans.get(id)
      if (!cur) spans.set(id, [i, i])
      else cur[1] = i
    })
    for (const [id, [a, b]] of spans) {
      expect(order.slice(a, b + 1).every((x) => x === id)).toBe(true)
    }
    expect(order.filter((x) => x === 'w1')).toEqual(['w1', 'w1', 'w1'])
    expect(items.filter((x) => x.wordId === 'w1').map((x) => x.repIdx)).toEqual([0, 1, 2])
    expect(new Set(order).size).toBe(3)
  })
})

describe('requeueItem：复习板块答错后重新排队', () => {
  const a = { key: 'w1#0', wordId: 'w1', repIdx: 0 }
  const b = { key: 'w1#1', wordId: 'w1', repIdx: 1 }
  const c = { key: 'w2#0', wordId: 'w2', repIdx: 0 }

  it('至少隔一题再出现，且不会重复', () => {
    const out = requeueItem([b, c], a, () => 0)
    expect(out.map((x) => x.key)).toEqual(['w1#1', 'w1#0', 'w2#0'])
  })

  it('队列空了就只留这道题', () => {
    expect(requeueItem([], a).map((x) => x.key)).toEqual(['w1#0'])
  })

  it('不修改传入的数组', () => {
    const q = [b, c]
    requeueItem(q, a)
    expect(q).toEqual([b, c])
  })
})

describe('summarizeStage：按题目 key 统计一个板块', () => {
  it('首次对错、跳过、作答次数都按题目算', () => {
    const items = expandRepItems(['w1', 'w2'], repsOf)
    const stat = summarizeStage({
      stage: 'follow',
      items,
      first: { 'w1#0': true, 'w1#1': false, 'w2#0': true, 'w2#1': true },
      skipped: { 'w1#2': true },
      attempts: { 'w1#0': 1, 'w1#1': 2, 'w2#0': 1, 'w2#1': 1 },
      durationMs: 1500,
    })
    expect(stat).toEqual({ stage: 'follow', total: 5, firstCorrect: 3, firstWrong: 1, skipped: 1, attempts: 5, durationMs: 1500 })
  })
})

// ---------------------------------------------------------------------------
// 原地键入：直接在单词上写
// ---------------------------------------------------------------------------
describe('liveTypingCells：作答时逐字上色', () => {
  it('跟写（ghost）：没打到的是目标字母灰色，打对的变绿，打错的显示你打的字并标红', () => {
    const out = liveTypingCells('ease', 'eaX', 'ghost')
    expect(out.map((c) => c.ch).join('')).toBe('eaXe')
    expect(out.map((c) => c.state)).toEqual(['ok', 'ok', 'bad', 'pending'])
  })

  it('大小写不敏感，打对时显示你打出来的大小写', () => {
    const out = liveTypingCells('ease', 'EA', 'ghost')
    expect(out.map((c) => c.ch).join('')).toBe('EAse')
    expect(out.map((c) => c.state)).toEqual(['ok', 'ok', 'pending', 'pending'])
  })

  it('多打的字母追加在末尾标红', () => {
    const out = liveTypingCells('ease', 'easeee', 'ghost')
    expect(out.length).toBe(6)
    expect(out.slice(4).map((c) => c.state)).toEqual(['bad', 'bad'])
    expect(out.slice(4).map((c) => c.extra)).toEqual([true, true])
  })

  it('短语里的空格渲染成空档，打对是 ok，没打到是 pending', () => {
    const out = liveTypingCells('lead to', 'lead', 'ghost')
    expect(out.map((c) => c.state)).toEqual(['ok', 'ok', 'ok', 'ok', 'pending', 'pending', 'pending'])
    expect(out[4].gap).toBe(true)
    const typed = liveTypingCells('lead to', 'lead to', 'ghost')
    expect(typed.map((c) => c.state).every((s) => s === 'ok')).toBe(true)
    expect(typed[4].gap).toBe(true)
  })

  it('听写（blank）：没打到的字母显示下划线占位，不泄露单词', () => {
    const out = liveTypingCells('ease', 'ea', 'blank')
    expect(out.map((c) => c.ch).join('')).toBe('ea__')
    expect(out.map((c) => c.state)).toEqual(['ok', 'ok', 'pending', 'pending'])
  })

  it('听写里把空格位置打错：显示空格空档并标红', () => {
    const out = liveTypingCells('lead to', 'leadx', 'blank')
    expect(out[4].gap).toBe(true)
    expect(out[4].state).toBe('bad')
  })

  it('默写任意一个（free）：只显示打出来的字，后面补占位下划线', () => {
    const empty = liveTypingCells('', '', 'free')
    expect(empty.length).toBe(10)
    expect(empty.every((c) => c.state === 'pending' && c.ch === '_')).toBe(true)
    const out = liveTypingCells('', 'ease', 'free')
    expect(out.slice(0, 4).map((c) => c.ch).join('')).toBe('ease')
    expect(out.slice(0, 4).every((c) => c.state === 'typed')).toBe(true)
    expect(out.length).toBe(10)
  })
})

describe('feedbackTypingCells：提交后把目标和你的输入叠在同一行', () => {
  it('跟写答对：整词绿色', () => {
    const out = feedbackTypingCells('ease', 'ease', 'ghost', { revealed: true, correct: true })
    expect(out.map((c) => c.ch).join('')).toBe('ease')
    expect(out.every((c) => c.state === 'ok')).toBe(true)
  })

  it('跟写答错：按正确字母显示，打错的位置标红', () => {
    const out = feedbackTypingCells('ease', 'eaze', 'ghost', { revealed: true, correct: false })
    expect(out.map((c) => c.ch).join('')).toBe('ease')
    expect(out.map((c) => c.state)).toEqual(['ok', 'ok', 'bad', 'ok'])
  })

  it('隐藏答案的题答错且没揭示：只把你打的字标红，不泄露正确字母', () => {
    const out = feedbackTypingCells('ease', 'eX', 'blank', { revealed: false, correct: false })
    expect(out.map((c) => c.ch).join('')).toBe('eX__')
    expect(out.map((c) => c.state)).toEqual(['ok', 'bad', 'pending', 'pending'])
  })

  it('隐藏答案的题揭示后：显示正确拼写，错的位置标红，没写到的字母灰色', () => {
    const out = feedbackTypingCells('ease', 'ea', 'blank', { revealed: true, correct: false })
    expect(out.map((c) => c.ch).join('')).toBe('ease')
    expect(out.map((c) => c.state)).toEqual(['ok', 'ok', 'pending', 'pending'])
  })

  it('多打的字母在末尾标红', () => {
    const out = feedbackTypingCells('ease', 'eases', 'ghost', { revealed: true, correct: false })
    expect(out.length).toBe(5)
    expect(out[4]).toMatchObject({ ch: 's', state: 'bad', extra: true })
  })

  it('默写任意一个：答对整行绿色，答错整行红色', () => {
    const ok = feedbackTypingCells('', 'ease', 'free', { revealed: true, correct: true })
    expect(ok.map((c) => c.ch).join('')).toBe('ease')
    expect(ok.every((c) => c.state === 'ok')).toBe(true)
    const bad = feedbackTypingCells('', 'eazy', 'free', { revealed: false, correct: false })
    expect(bad.map((c) => c.state)).toEqual(['bad', 'bad', 'bad', 'bad'])
  })

  it('短语里的空格在反馈里保持空档', () => {
    const out = feedbackTypingCells('lead to', 'lead to', 'ghost', { revealed: true, correct: true })
    expect(out[4].gap).toBe(true)
    expect(out.map((c) => c.state).every((s) => s === 'ok')).toBe(true)
  })
})

describe('shouldSubmitOnSpace：空格什么时候算提交', () => {
  it('单词已经打完整时按空格 = 提交', () => {
    expect(shouldSubmitOnSpace('ease', ['ease'])).toBe(true)
    expect(shouldSubmitOnSpace('EASE', ['ease'])).toBe(true)
    expect(shouldSubmitOnSpace('ease  ', ['ease'])).toBe(true)
  })
  it('短语 lead to 刚打完 lead 时按空格 = 输入空格，不提交', () => {
    expect(shouldSubmitOnSpace('lead', ['lead to', 'result in'])).toBe(false)
    expect(shouldSubmitOnSpace('Lead', ['lead to'])).toBe(false)
  })
  it('短语的最后一个词打完（lead to）后按空格 = 提交', () => {
    expect(shouldSubmitOnSpace('lead to', ['lead to'])).toBe(true)
  })
  it('中途按空格（如 ease 打了 ea 就按空格）= 提交当前输入交给判分', () => {
    expect(shouldSubmitOnSpace('ea', ['ease'])).toBe(true)
  })
  it('输入为空或只有空格时不提交，避免误触扣分', () => {
    expect(shouldSubmitOnSpace('', ['ease'])).toBe(false)
    expect(shouldSubmitOnSpace('   ', ['ease'])).toBe(false)
  })
  it('默写「任意一个」：写非短语的替换词 alleviate 按空格直接提交', () => {
    expect(shouldSubmitOnSpace('alleviate', ['ease', 'alleviate', 'reduce', 'lead to'])).toBe(true)
    expect(shouldSubmitOnSpace('result', ['result in', 'lead to'])).toBe(false)
  })
})

describe('复习倍数与多遍复习环节计划', () => {
  it('normalizeReviewRounds 把非法值兜底、负数归零、超过 10 截到 10', () => {
    expect(normalizeReviewRounds(undefined, 1)).toBe(1)
    expect(normalizeReviewRounds('abc', 1)).toBe(1)
    expect(normalizeReviewRounds('', 1)).toBe(0) // Number('') 为 0；空串由调用方先行拦截
    expect(normalizeReviewRounds(-3, 1)).toBe(0)
    expect(normalizeReviewRounds(99, 1)).toBe(10)
    expect(normalizeReviewRounds('2', 1)).toBe(2)
  })
  it('复习 1 倍时保持原四板块与名称（向后兼容）', () => {
    const plan = buildStagePlan(1)
    expect(plan.map((p) => p.stage)).toEqual(['follow', 'recall', 'dictation', 'review'])
    expect(plan.map((p) => p.label)).toEqual(['跟写', '默写', '听写', '复习'])
  })
  it('复习 2 倍时正篇 3 个环节后接 2 遍整批复习，各自 label 与 pass 独立', () => {
    const plan = buildStagePlan(2)
    expect(plan.length).toBe(5)
    expect(plan.map((p) => p.label)).toEqual(['跟写', '默写', '听写', '复习第1遍', '复习第2遍'])
    expect(plan.slice(3).map((p) => p.pass)).toEqual([1, 2])
  })
  it('复习 3 倍共 6 个环节；0 倍只有正篇 3 个环节', () => {
    expect(buildStagePlan(3).length).toBe(6)
    const zero = buildStagePlan(0)
    expect(zero.map((p) => p.stage)).toEqual(['follow', 'recall', 'dictation'])
  })
  it('summarizeStage 带上 label 与 pass，方便结果页分行显示多遍复习', () => {
    const items = [{ key: 'w#0', wordId: 'w', repIdx: 0 }]
    const stat = summarizeStage({
      stage: 'review',
      items,
      first: { 'w#0': true },
      skipped: {},
      attempts: { 'w#0': 1 },
      durationMs: 5000,
      label: '复习第2遍',
      pass: 2,
    })
    expect(stat.label).toBe('复习第2遍')
    expect(stat.pass).toBe(2)
    expect(stat.firstCorrect).toBe(1)
  })
})
