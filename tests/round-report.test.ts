import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@/types'
import { buildStagePlan, buildStageItems, type RoundStageStat } from '@/utils/round'
import {
  buildStudyReport,
  canGenerateStudyReport,
  scopeMatchesDraft,
  summarizeDraft,
  validateRoundDraft,
  validateStudyReport,
  type RoundDraft,
} from '@/utils/roundReport'

function makeStat(label: string, pass = 1, durationMs = 1000): RoundStageStat {
  return { stage: label.includes('复习') ? 'review' : 'follow', label, pass, total: 4, firstCorrect: 3, firstWrong: 1, skipped: 0, attempts: 4, durationMs }
}

function makeDraft(over: Partial<RoundDraft> = {}): RoundDraft {
  const items = buildStageItems('follow', {
    wordIds: ['w1'],
    replacementsOf: () => ['ease', 'alleviate', 'reduce', 'lessen'],
  })
  return {
    version: 1,
    roundId: 'round-1',
    plan: 'smart',
    dict: 'dict-demo',
    category: '',
    freq: '',
    chapterIndex: 0,
    chapterCount: 1,
    reviewRounds: 1,
    wordIds: ['w1'],
    reps: { w1: ['ease', 'alleviate', 'reduce', 'lessen'] },
    stageIndex: 0,
    reviewPass: 0,
    stageItems: items,
    stageQueue: items.slice(2),
    currentKey: items[1].key,
    currentId: 'w1',
    currentRepIdx: 1,
    currentStyle: 'follow',
    currentIsRetry: false,
    phase: 'answer',
    elapsedMs: 30000,
    stageElapsedMs: 20000,
    stageFirst: { [items[0].key]: true },
    stageAttempts: { [items[0].key]: 1 },
    stageSkipped: {},
    stageHitRep: {},
    reviewPos: 0,
    retryStyles: {},
    reviewTotal: 4,
    stages: [],
    wrongIds: [],
    skippedIds: [],
    input: 'all',
    revealed: false,
    fb: { input: '', correct: false, matched: null, viaShowAnswer: false },
    updatedAt: 1000,
    ...over,
  }
}

describe('一轮学习断点草稿与完整报告', () => {
  it('默认设置开启自动保存学习报告', () => {
    expect(DEFAULT_SETTINGS.autoSaveRoundReport).toBe(true)
  })

  it('只有完整走完所有环节才允许生成报告：中途退出、少环节、未进结果页都不行', () => {
    const fourPlan = buildStagePlan(1)
    expect(canGenerateStudyReport({ completedAll: true, phase: 'result', stagesCount: 4, reviewRounds: 1 })).toBe(true)
    expect(canGenerateStudyReport({ completedAll: true, phase: 'result', stagesCount: fourPlan.length - 1, reviewRounds: 1 })).toBe(false)
    expect(canGenerateStudyReport({ completedAll: false, phase: 'result', stagesCount: 4, reviewRounds: 1 })).toBe(false)
    expect(canGenerateStudyReport({ completedAll: false, phase: 'feedback', stagesCount: 1, reviewRounds: 1 })).toBe(false)
    expect(canGenerateStudyReport({ completedAll: true, phase: 'result', stagesCount: 3, reviewRounds: 0 })).toBe(true)
  })

  it('草稿校验接受正常作答中、反馈中、板块结算页状态，并修正当前题与替换词下标一致', () => {
    const answerDraft = validateRoundDraft(makeDraft({ currentRepIdx: 99 }))
    expect(answerDraft).not.toBeNull()
    expect(answerDraft!.currentRepIdx).toBe(1)
    expect(answerDraft!.currentId).toBe('w1')

    const fbDraft = validateRoundDraft(
      makeDraft({ phase: 'feedback', revealed: true, fb: { input: 'ease', correct: true, matched: 'ease', viaShowAnswer: false } }),
    )
    expect(fbDraft?.phase).toBe('feedback')
    expect(fbDraft?.fb.matched).toBe('ease')

    const sdDraft = validateRoundDraft(
      makeDraft({
        phase: 'stage-done',
        currentKey: null,
        currentId: null,
        stageQueue: [],
        stages: [makeStat('跟写')],
      }),
    )
    expect(sdDraft?.phase).toBe('stage-done')
    expect(sdDraft?.currentKey).toBeNull()
  })

  it('草稿校验拒绝自相矛盾的坏数据：环节结算数对不上、最后一环节还停在结算页、当前题不在题目列表里', () => {
    expect(validateRoundDraft(makeDraft({ stages: [makeStat('跟写')] }))).toBeNull() // answer 阶段却已有 1 个已结算环节
    expect(validateRoundDraft(makeDraft({ currentKey: 'w1#999' }))).toBeNull()
    const lastStage = buildStagePlan(1).length - 1
    expect(
      validateRoundDraft(
        makeDraft({ stageIndex: lastStage, phase: 'stage-done', stages: [makeStat('跟写'), makeStat('默写'), makeStat('听写'), makeStat('复习')] }),
      ),
    ).toBeNull()
    expect(validateRoundDraft({ ...makeDraft(), phase: 'result' })).toBeNull()
  })

  it('草稿进度摘要与复习环节标签正确', () => {
    const sum = summarizeDraft(makeDraft())
    expect(sum.stageLabel).toBe('跟写')
    expect(sum.stageCount).toBe(4)
    expect(sum.stageDoneCount).toBe(1)
    expect(sum.stageTotal).toBe(4)
    expect(sum.overallPct).toBeGreaterThan(0)

    const revDraft = validateRoundDraft(
      makeDraft({
        stageIndex: 4,
        reviewPass: 2,
        reviewRounds: 2,
        stages: [makeStat('跟写'), makeStat('默写'), makeStat('听写'), makeStat('复习第1遍', 1)],
      }),
    )
    expect(revDraft).not.toBeNull()
    expect(summarizeDraft(revDraft!).stageLabel).toBe('复习第2遍')
    expect(summarizeDraft(revDraft!).stageCount).toBe(5)
  })

  it('URL 范围匹配判断：复习倍数或分组不同则不误恢复旧草稿', () => {
    const d = validateRoundDraft(makeDraft({ plan: 'free', chapterIndex: 2, reviewRounds: 1 }))!
    const baseQ = { plan: 'free' as const, dict: 'dict-demo', category: '', freq: '', chapter: 2, review: 1 }
    expect(scopeMatchesDraft(baseQ, d)).toBe(true)
    expect(scopeMatchesDraft({ ...baseQ, chapter: 3 }, d)).toBe(false)
    expect(scopeMatchesDraft({ ...baseQ, review: 2 }, d)).toBe(false)
    expect(scopeMatchesDraft({ ...baseQ, plan: 'smart' }, d)).toBe(false)
  })

  it('完整报告汇总用时、保留词与替换词快照，并能通过报告校验', () => {
    const stages = [makeStat('跟写', 1, 1000), makeStat('默写', 1, 2000), makeStat('听写', 1, 3000), makeStat('复习', 1, 4000)]
    const report = buildStudyReport({
      id: 'rep-1',
      roundId: 'round-1',
      plan: 'smart',
      scopeLabel: '演示词典 · 智能模式',
      chapterIndex: 0,
      chapterCount: 1,
      reviewRounds: 1,
      words: [{ id: 'w1', word: 'relieve', meaning: '缓解', replacements: ['ease', 'alleviate'] }],
      stages,
      wrongWordIds: ['w1'],
      skippedWordIds: [],
      createdAt: 123456,
    })
    expect(report.durationMs).toBe(10000)
    expect(report.stageLabels).toEqual(['跟写', '默写', '听写', '复习'])
    const checked = validateStudyReport(report)
    expect(checked).not.toBeNull()
    expect(checked!.words[0].word).toBe('relieve')
    expect(checked!.wrongWordIds).toEqual(['w1'])

    // 半截报告不能被报告校验器放行
    expect(validateStudyReport({ ...report, stages: stages.slice(0, 2) })).toBeNull()
    expect(validateStudyReport({ ...report, reviewRounds: 3 })).toBeNull()
  })
})
