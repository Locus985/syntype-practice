/**
 * 文本标准化与答案判定。
 *
 * 设计原则：
 * - 只做“书写形式”层面的归一（大小写、首尾空格、多余空格、常见英文标点、弯引号、连字符、所有格撇号）。
 * - 不做同义改写、不做词形还原、不调用任何外部接口；命中与否完全由词库预设答案 + 用户手动追加的“可接受答案”决定。
 * - 未命中时只提示“未命中当前词库答案”，不宣称用户的表达在英语中绝对错误。
 */

/** 把用户输入/词库答案归一为可直接比较的字符串 */
export function normalizeAnswer(raw: string): string {
  let t = String(raw ?? '')
    .normalize('NFKC')
    .toLowerCase()
  // 弯引号、反引号统一为直引号
  t = t.replace(/[’‘`´]/g, "'").replace(/[“”]/g, '"')
  // 常见英文标点 → 空格（问号、逗号、句号、感叹号、分号、冒号、括号、引号、斜杠等）
  t = t.replace(/[.,!?;:"()\[\]{}<>/\\]/g, ' ')
  // 撇号去掉：don't / don’t / dont 视为同一形式
  t = t.replace(/'/g, '')
  // 连字符、破折号 → 空格：well-known 与 well known 视为同一形式
  t = t.replace(/[-–—]/g, ' ')
  // 其它非字母数字符号 → 空格
  t = t.replace(/[^a-z0-9\s]/g, ' ')
  // 合并多余空格并去掉首尾空格
  t = t.replace(/\s+/g, ' ').trim()
  return t
}

/** 把 “a | b｜c” 这类原始字符串拆成替换词数组 */
export function splitReplacements(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return dedupeKeepOrder(raw.map((x) => cleanPhrase(String(x ?? ''))).filter(Boolean))
  }
  const text = String(raw ?? '').trim()
  if (!text) return []
  return dedupeKeepOrder(
    text
      .split(/[|｜]/g)
      .map((s) => cleanPhrase(s))
      .filter(Boolean),
  )
}

/** 清理短语：去首尾空格、压缩连续空白 */
export function cleanPhrase(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

export function dedupeKeepOrder<T>(list: T[]): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const item of list) {
    const key = typeof item === 'string' ? normalizeAnswer(item) : JSON.stringify(item)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

/** 一个词条的全部可接受答案：词库预设替换词 + 用户手动加入的接受答案 */
export function getAcceptedList(replacements: string[], accepted: string[] = []): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of [...replacements, ...accepted]) {
    const norm = normalizeAnswer(item)
    if (!norm || seen.has(norm)) continue
    seen.add(norm)
    out.push(cleanPhrase(item))
  }
  return out
}

export interface JudgeResult {
  /** 是否命中 */
  correct: boolean
  /** 归一化后的输入 */
  normalized: string
  /** 命中的那条答案（原始书写形式） */
  matched: string | null
}

/** 判断一次输入是否命中词库答案（任意一个即可） */
export function judgeAnswer(
  input: string,
  replacements: string[],
  accepted: string[] = [],
): JudgeResult {
  const normalized = normalizeAnswer(input)
  if (!normalized) return { correct: false, normalized, matched: null }
  for (const item of getAcceptedList(replacements, accepted)) {
    if (normalizeAnswer(item) === normalized) {
      return { correct: true, normalized, matched: item }
    }
  }
  return { correct: false, normalized, matched: null }
}

export interface RecallSlotJudgement {
  index: number
  input: string
  expected: string
  correct: boolean
}

/**
 * 默写“必须写出全部替换词”：按顺序逐个比对。
 * 每个空只认对应位置的那个替换词（同样做归一化处理）。
 */
export function judgeRecallAll(inputs: string[], replacements: string[]): {
  correct: boolean
  slots: RecallSlotJudgement[]
} {
  const slots: RecallSlotJudgement[] = replacements.map((expected, index) => {
    const input = String(inputs[index] ?? '')
    return {
      index,
      input,
      expected,
      correct: normalizeAnswer(input) !== '' && normalizeAnswer(input) === normalizeAnswer(expected),
    }
  })
  return { correct: slots.length > 0 && slots.every((s) => s.correct), slots }
}

/**
 * 拼写提示：揭示答案前 level 个字母，其余字母用 _ 表示，空格/连字符/撇号保留。
 * level=0 时只显示长度骨架（首字母也会被隐藏为 _），level=1 显示每个单词首字母。
 */
export function buildHint(answer: string, level: number): string {
  const text = cleanPhrase(answer)
  let seenLetters = 0
  let out = ''
  for (const ch of text) {
    if (/[a-zA-Z0-9]/.test(ch)) {
      seenLetters++
      out += seenLetters <= level ? ch : '_'
    } else {
      out += ch
    }
  }
  return out
}

/** 默认的第一级提示：每个单词首字母 + 其余下划线（等价于 buildHint(answer, 1) 的逐词首字母版） */
export function buildFirstLetterHint(answer: string): string {
  const words = cleanPhrase(answer).split(' ')
  return words
    .map((w) => {
      const chars = Array.from(w)
      let first = true
      return chars
        .map((ch) => {
          if (/[a-zA-Z0-9]/.test(ch)) {
            if (first) {
              first = false
              return ch
            }
            return '_'
          }
          return ch
        })
        .join('')
    })
    .join(' ')
}

/** 例句中需要朗读的文本：优先“替换后例句”，否则英文例句 */
export function speakableExample(example: string, exampleReplaced: string): string {
  return (exampleReplaced || example || '').trim()
}
