/**
 * 词典文件解析、表头识别、逐行校验与导入合并。
 * 所有逻辑都是纯函数（除了 parseUploadedFile 读取浏览器 File 对象），可在 Node 中直接测试。
 */
import * as XLSX from 'xlsx'
import type { Category, Frequency, WordEntry } from '@/types'
import { cleanPhrase, dedupeKeepOrder, normalizeAnswer, splitReplacements } from '@/utils/text'
import { uid } from '@/utils/id'

export type FieldKey =
  | 'word'
  | 'meaning'
  | 'replacements'
  | 'category'
  | 'frequency'
  | 'example'
  | 'exampleZh'
  | 'exampleReplaced'
  | 'source'
  | 'note'

export interface FieldDef {
  key: FieldKey
  label: string
  required: boolean
  hint: string
  aliases: string[]
}

/** 模板列顺序即 FIELD_DEFS 顺序 */
export const FIELD_DEFS: FieldDef[] = [
  {
    key: 'word',
    label: '考点词',
    required: true,
    hint: '阅读/听力原文中出现的词或短语，如 relieve',
    aliases: ['考点词', '考点', '考点单词', '单词', '原词', '词', 'word', 'words', 'term', 'keyword', 'key word', 'topic word'],
  },
  {
    key: 'meaning',
    label: '中文释义',
    required: true,
    hint: '中文意思，如 v. 缓解；减轻',
    aliases: ['中文释义', '释义', '中文意思', '意思', '含义', '中文含义', '中文', 'meaning', 'definition', 'chinese meaning', 'cn meaning'],
  },
  {
    key: 'replacements',
    label: '高频替换词',
    required: true,
    hint: '多个答案用英文竖线 | 分隔，如 ease | alleviate | reduce',
    aliases: [
      '高频替换词', '替换词', '同义替换词', '同义替换', '同义词', '同义短语', '替换短语', '替换表达', '高频替换',
      'replacements', 'replacement', 'synonyms', 'synonym', 'paraphrase', 'paraphrases',
    ],
  },
  {
    key: 'category',
    label: '分类',
    required: false,
    hint: '阅读 / 听力 / 阅读与听力，留空默认“阅读与听力”',
    aliases: ['分类', '类别', '模块', '题型', '科目', 'category', 'type', 'skill', 'section'],
  },
  {
    key: 'frequency',
    label: '频率',
    required: false,
    hint: '高频 / 中频 / 低频，可留空',
    aliases: ['频率', '频次', '考频', '重要程度', 'frequency', 'freq', 'priority'],
  },
  {
    key: 'example',
    label: '英文例句',
    required: false,
    hint: '含考点词的英文原句，选填',
    aliases: ['英文例句', '例句', '例句英文', '原句', '原例句', 'example', 'example sentence', 'sentence'],
  },
  {
    key: 'exampleZh',
    label: '例句中文翻译',
    required: false,
    hint: '英文例句的中文翻译，选填',
    aliases: ['例句中文翻译', '例句翻译', '例句中文', '例句译文', '译文', '中文翻译', 'examplezh', 'example zh', 'example translation', 'translation', 'chinese translation'],
  },
  {
    key: 'exampleReplaced',
    label: '替换后例句',
    required: false,
    hint: '把考点词换成替换词后的例句，选填',
    aliases: ['替换后例句', '替换例句', '替换后英文例句', '改写例句', '换词例句', 'examplereplaced', 'example replaced', 'replaced example', 'replaced sentence', 'paraphrased example'],
  },
  {
    key: 'source',
    label: '来源',
    required: false,
    hint: '真题/文章出处，无法核实请留空，选填',
    aliases: ['来源', '出处', '真题来源', 'source', 'origin', 'from'],
  },
  {
    key: 'note',
    label: '备注',
    required: false,
    hint: '其他说明，选填',
    aliases: ['备注', '说明', '注释', '笔记', 'note', 'notes', 'remark', 'comment'],
  },
]

export const TEMPLATE_HEADERS: string[] = FIELD_DEFS.map((f) => f.label)
const FIELD_BY_KEY: Record<FieldKey, FieldDef> = FIELD_DEFS.reduce(
  (acc, f) => {
    acc[f.key] = f
    return acc
  },
  {} as Record<FieldKey, FieldDef>,
)

/** 表头归一：去掉括号说明、空白、下划线、连字符、冒号，转小写 */
export function normalizeHeader(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[（(].*?[)）]/g, '')
    .replace(/[\s_\-·:：/\\]/g, '')
    .trim()
    .toLowerCase()
}

const ALIAS_INDEX: Map<string, FieldKey> = (() => {
  const map = new Map<string, FieldKey>()
  // 先注册主标签，再注册别名，保证主标签优先
  for (const f of FIELD_DEFS) map.set(normalizeHeader(f.label), f.key)
  for (const f of FIELD_DEFS) {
    for (const a of f.aliases) {
      const k = normalizeHeader(a)
      if (k && !map.has(k)) map.set(k, f.key)
    }
  }
  return map
})()

/** 根据一个表头格子的内容判断它属于哪个字段 */
export function matchField(header: unknown): FieldKey | null {
  const norm = normalizeHeader(header)
  if (!norm) return null
  return ALIAS_INDEX.get(norm) ?? null
}

// ---------------------------------------------------------------------------
// 原始表格结构
// ---------------------------------------------------------------------------

export interface RawTable {
  fileName: string
  sheetName: string
  /** 表格的所有非空行（保留原 Excel 行号，从 1 开始） */
  rows: { rowNumber: number; cells: string[] }[]
  blankRows: number
}

function cellToString(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (Array.isArray(v)) return v.map((x) => cellToString(x)).join(' | ')
  if (typeof v === 'object') {
    try {
      return JSON.stringify(v)
    } catch {
      return String(v)
    }
  }
  return String(v).replace(/\r\n?/g, '\n').trim()
}

function aoaToRawTable(fileName: string, sheetName: string, aoa: unknown[][]): RawTable {
  const rows: RawTable['rows'] = []
  let blankRows = 0
  aoa.forEach((r, i) => {
    const cells = (Array.isArray(r) ? r : []).map(cellToString)
    if (cells.every((c) => c === '')) {
      blankRows++
      return
    }
    rows.push({ rowNumber: i + 1, cells })
  })
  return { fileName, sheetName, rows, blankRows }
}

/** 智能解码文本文件：支持 UTF-8（含/不含 BOM）、UTF-16 BOM、GBK/GB18030 */
export function decodeTextBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buffer)
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buffer)
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buffer)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    // 常见于 Excel 在中文 Windows 下导出的 CSV（GBK 编码）
    try {
      return new TextDecoder('gb18030', { fatal: true }).decode(buffer)
    } catch {
      return new TextDecoder('utf-8').decode(buffer)
    }
  }
}

/** 解析 CSV 文本（支持引号、引号内逗号/换行、双引号转义、自动判断分隔符） */
export function parseCsvText(text: string, forcedDelimiter?: string): string[][] {
  const src = text.replace(/^\uFEFF/, '')
  let delimiter = forcedDelimiter
  if (!delimiter) {
    const firstLine = src.split(/\r?\n/, 1)[0] ?? ''
    const candidates = [',', '\t', ';']
    let best = ','
    let bestCount = -1
    for (const c of candidates) {
      // 粗略计数（忽略引号内的分隔符；对首行足够用）
      const count = firstLine.split(c).length - 1
      if (count > bestCount) {
        bestCount = count
        best = c
      }
    }
    delimiter = best
  }

  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"' && cell.trim() === '') {
      inQuotes = true
      cell = ''
    } else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\r') {
      if (src[i + 1] === '\n') i++
      row.push(cell)
      cell = ''
      rows.push(row)
      row = []
    } else if (ch === '\n') {
      row.push(cell)
      cell = ''
      rows.push(row)
      row = []
    } else {
      cell += ch
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

/** 解析 JSON 文本为 RawTable。支持对象数组，或 { words: [...] } */
export function parseJsonTextToRawTable(fileName: string, text: string): RawTable {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (e) {
    throw new Error('JSON 文件格式有误，无法解析：' + (e as Error).message)
  }
  let list: unknown
  if (Array.isArray(parsed)) list = parsed
  else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as any).words)) list = (parsed as any).words
  else throw new Error('JSON 需为词条对象数组，或形如 { "words": [ ... ] } 的对象。')
  const arr = list as unknown[]
  if (!arr.length) return { fileName, sheetName: 'JSON', rows: [], blankRows: 0 }
  if (!arr.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
    throw new Error('JSON 数组中的每一项都应是对象（键为字段名，如 word、meaning、replacements）。')
  }
  const keys: string[] = []
  const seen = new Set<string>()
  for (const item of arr) {
    for (const k of Object.keys(item as Record<string, unknown>)) {
      if (!seen.has(k)) {
        seen.add(k)
        keys.push(k)
      }
    }
  }
  const aoa: unknown[][] = [keys, ...arr.map((item) => keys.map((k) => (item as any)[k]))]
  return aoaToRawTable(fileName, 'JSON', aoa)
}

/** 读取浏览器 File 为 RawTable */
export async function parseUploadedFile(file: File): Promise<RawTable> {
  const name = (file.name || '').toLowerCase()
  if (name.endsWith('.json')) {
    const text = decodeTextBuffer(await file.arrayBuffer())
    return parseJsonTextToRawTable(file.name, text)
  }
  if (name.endsWith('.csv')) {
    const text = decodeTextBuffer(await file.arrayBuffer())
    const aoa = parseCsvText(text)
    return aoaToRawTable(file.name, 'CSV', aoa)
  }
  if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
    const buffer = await file.arrayBuffer()
    const wb = XLSX.read(buffer, { type: 'array' })
    const sheetName = wb.SheetNames[0]
    if (!sheetName) throw new Error('Excel 文件中没有工作表。')
    const ws = wb.Sheets[sheetName]
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: '', blankrows: true })
    return aoaToRawTable(file.name, sheetName, aoa)
  }
  throw new Error('仅支持 .xlsx、.xls、.csv、.json 文件。')
}

// ---------------------------------------------------------------------------
// 表头映射与逐行校验
// ---------------------------------------------------------------------------

export interface ColumnMapping {
  field: FieldKey
  label: string
  columnIndex: number
  header: string
}

export interface TableAnalysis {
  hasHeaderRow: boolean
  headerRowNumber: number | null
  columns: ColumnMapping[]
  unknownHeaders: string[]
  missingRequired: FieldKey[]
  dataRows: { rowNumber: number; cells: string[] }[]
  blankRows: number
}

export function analyzeTable(table: RawTable): TableAnalysis {
  const first = table.rows[0]
  const matchedInFirst: { field: FieldKey; columnIndex: number; header: string }[] = []
  const unknownHeaders: string[] = []
  if (first) {
    first.cells.forEach((cell, idx) => {
      const field = matchField(cell)
      if (field && !matchedInFirst.some((m) => m.field === field)) {
        matchedInFirst.push({ field, columnIndex: idx, header: cell })
      } else if (cell && !field) {
        unknownHeaders.push(cell)
      }
    })
  }

  if (matchedInFirst.length > 0) {
    const columns: ColumnMapping[] = matchedInFirst.map((m) => ({
      field: m.field,
      label: FIELD_BY_KEY[m.field].label,
      columnIndex: m.columnIndex,
      header: m.header,
    }))
    const have = new Set(columns.map((c) => c.field))
    const missingRequired = FIELD_DEFS.filter((f) => f.required && !have.has(f.key)).map((f) => f.key)
    return {
      hasHeaderRow: true,
      headerRowNumber: first.rowNumber,
      columns,
      unknownHeaders,
      missingRequired,
      dataRows: table.rows.slice(1),
      blankRows: table.blankRows,
    }
  }

  // 未检测到表头：按模板列顺序读取全部行
  const columns: ColumnMapping[] = FIELD_DEFS.map((f, idx) => ({
    field: f.key,
    label: f.label,
    columnIndex: idx,
    header: TEMPLATE_HEADERS[idx],
  }))
  return {
    hasHeaderRow: false,
    headerRowNumber: null,
    columns,
    unknownHeaders: [],
    missingRequired: [],
    dataRows: table.rows,
    blankRows: table.blankRows,
  }
}

export interface ParsedWordFields {
  word: string
  meaning: string
  replacements: string[]
  category: Category
  frequency: Frequency
  example: string
  exampleZh: string
  exampleReplaced: string
  source: string
  note: string
}

export interface RowErrorItem {
  field: FieldKey
  label: string
  message: string
}

export interface ImportValidRow {
  rowNumber: number
  fields: ParsedWordFields
  key: string
  duplicate?: DuplicateInfo
}

export interface ImportErrorRow {
  rowNumber: number
  errors: RowErrorItem[]
  word: string
}

export interface DuplicateInfo {
  rowNumber: number
  word: string
  key: string
  /** existing = 与现有词库重复；file = 与本文件前面的行重复 */
  kind: 'existing' | 'file'
  existingWordId?: string
  firstRowNumber?: number
}

export interface ImportPreview {
  fileName: string
  sheetName: string
  hasFatalError: boolean
  fatalMessage: string
  hasHeaderRow: boolean
  headerRowNumber: number | null
  columns: ColumnMapping[]
  unknownHeaders: string[]
  totalRows: number
  blankRows: number
  validRows: ImportValidRow[]
  errorRows: ImportErrorRow[]
  duplicates: DuplicateInfo[]
}

export function normalizeCategoryInput(raw: string): { value: Category; ok: boolean } {
  const v = String(raw ?? '').trim()
  if (!v) return { value: '阅读与听力', ok: true }
  const lower = v.toLowerCase()
  const hasRead = v.includes('阅读') || lower.includes('read')
  const hasListen = v.includes('听力') || lower.includes('listen')
  if (hasRead && hasListen) return { value: '阅读与听力', ok: true }
  if (hasRead) return { value: '阅读', ok: true }
  if (hasListen) return { value: '听力', ok: true }
  return { value: '阅读与听力', ok: false }
}

export function normalizeFrequencyInput(raw: string): { value: Frequency; ok: boolean } {
  const v = String(raw ?? '').trim()
  if (!v) return { value: '', ok: true }
  const norm = v.toLowerCase().replace(/[\s（）()]/g, '')
  const startsWithAny = (prefixes: string[]) => prefixes.some((p) => norm.startsWith(p))
  if (startsWithAny(['高', '高频', 'high', 'hifreq'])) return { value: '高频', ok: true }
  if (startsWithAny(['中', '中频', 'medium', 'mid', 'med'])) return { value: '中频', ok: true }
  if (startsWithAny(['低', '低频', 'low'])) return { value: '低频', ok: true }
  return { value: '', ok: false }
}

/** 校验一行数据，返回字段错误列表和解析后的字段 */
export function validateRowCells(
  cells: string[],
  columns: ColumnMapping[],
): { fields: ParsedWordFields | null; errors: RowErrorItem[]; word: string } {
  const raw: Record<FieldKey, string> = {
    word: '',
    meaning: '',
    replacements: '',
    category: '',
    frequency: '',
    example: '',
    exampleZh: '',
    exampleReplaced: '',
    source: '',
    note: '',
  }
  for (const col of columns) {
    raw[col.field] = String(cells[col.columnIndex] ?? '').trim()
  }
  const errors: RowErrorItem[] = []
  const word = cleanPhrase(raw.word)
  const meaning = cleanPhrase(raw.meaning)
  const replacements = splitReplacements(raw.replacements)
  if (!word) errors.push({ field: 'word', label: '考点词', message: '不能为空' })
  if (!meaning) errors.push({ field: 'meaning', label: '中文释义', message: '不能为空' })
  if (!replacements.length) {
    errors.push({ field: 'replacements', label: '高频替换词', message: '不能为空（多个答案用 | 分隔）' })
  }
  const cat = normalizeCategoryInput(raw.category)
  if (!cat.ok) {
    errors.push({ field: 'category', label: '分类', message: `“${raw.category}”无法识别，只能填 阅读 / 听力 / 阅读与听力` })
  }
  const freq = normalizeFrequencyInput(raw.frequency)
  if (!freq.ok) {
    errors.push({ field: 'frequency', label: '频率', message: `“${raw.frequency}”无法识别，只能填 高频 / 中频 / 低频` })
  }
  if (errors.length) return { fields: null, errors, word }
  return {
    fields: {
      word,
      meaning,
      replacements,
      category: cat.value,
      frequency: freq.value,
      example: raw.example.trim(),
      exampleZh: raw.exampleZh.trim(),
      exampleReplaced: raw.exampleReplaced.trim(),
      source: raw.source.trim(),
      note: raw.note.trim(),
    },
    errors: [],
    word,
  }
}

/**
 * 生成导入预览：识别表头、逐行校验、标记重复行。不写入任何数据。
 * @param existingWords 当前词库全部词条（用于判断跨词库重复）
 */
export function buildImportPreview(table: RawTable, existingWords: readonly WordEntry[]): ImportPreview {
  const analysis = analyzeTable(table)
  const base: ImportPreview = {
    fileName: table.fileName,
    sheetName: table.sheetName,
    hasFatalError: false,
    fatalMessage: '',
    hasHeaderRow: analysis.hasHeaderRow,
    headerRowNumber: analysis.headerRowNumber,
    columns: analysis.columns,
    unknownHeaders: analysis.unknownHeaders,
    totalRows: analysis.dataRows.length,
    blankRows: analysis.blankRows,
    validRows: [],
    errorRows: [],
    duplicates: [],
  }

  if (analysis.missingRequired.length) {
    const labels = analysis.missingRequired.map((k) => FIELD_BY_KEY[k].label).join('、')
    return {
      ...base,
      hasFatalError: true,
      fatalMessage: `表头缺少必填列：${labels}。请检查表头名称，或下载模板对照修改（考点词、中文释义、高频替换词为必填列）。`,
    }
  }
  if (!analysis.dataRows.length) {
    return { ...base, hasFatalError: true, fatalMessage: '文件中没有可导入的数据行。' }
  }

  const existingByKey = new Map<string, WordEntry>()
  for (const w of existingWords) {
    const k = normalizeAnswer(w.word)
    if (k && !existingByKey.has(k)) existingByKey.set(k, w)
  }
  const seenInFile = new Map<string, number>()

  const validRows: ImportValidRow[] = []
  const errorRows: ImportErrorRow[] = []
  const duplicates: DuplicateInfo[] = []

  for (const row of analysis.dataRows) {
    const { fields, errors, word } = validateRowCells(row.cells, analysis.columns)
    if (errors.length || !fields) {
      errorRows.push({ rowNumber: row.rowNumber, errors, word })
      continue
    }
    const key = normalizeAnswer(fields.word)
    const entry: ImportValidRow = { rowNumber: row.rowNumber, fields, key }
    const existing = existingByKey.get(key)
    if (existing) {
      const dup: DuplicateInfo = {
        rowNumber: row.rowNumber,
        word: fields.word,
        key,
        kind: 'existing',
        existingWordId: existing.id,
      }
      entry.duplicate = dup
      duplicates.push(dup)
    } else if (seenInFile.has(key)) {
      const dup: DuplicateInfo = {
        rowNumber: row.rowNumber,
        word: fields.word,
        key,
        kind: 'file',
        firstRowNumber: seenInFile.get(key),
      }
      entry.duplicate = dup
      duplicates.push(dup)
    } else {
      seenInFile.set(key, row.rowNumber)
    }
    validRows.push(entry)
  }

  return { ...base, validRows, errorRows, duplicates }
}

// ---------------------------------------------------------------------------
// 应用导入
// ---------------------------------------------------------------------------

export type DupAction = 'skip' | 'overwrite' | 'merge'

export interface ImportCounts {
  /** 新增成功 */
  success: number
  /** 覆盖已有/文件内先出现的重复词 */
  overwritten: number
  /** 合并替换词的重复词 */
  merged: number
  /** 按“跳过”处理的重复词 */
  skipped: number
  /** 字段校验失败的行 */
  failed: number
}

export interface ImportApplyResult {
  toPut: WordEntry[]
  counts: ImportCounts
}

/**
 * 把预览结果落成待写入的词条列表。
 * - 新增：生成新 id，归属目标词典
 * - 覆盖：保留原 id、词典、创建时间与学习记录，词条内容与 accepted 以新行为准
 * - 合并：保留原 id；替换词取并集，原 accepted 保留，其余字段原值为空时用新行补齐
 */
export function applyImportPreview(
  preview: ImportPreview,
  action: DupAction,
  opts: { existingWords: readonly WordEntry[]; dictId: string; now?: number; createId?: () => string },
): ImportApplyResult {
  const now = opts.now ?? Date.now()
  const createId = opts.createId ?? (() => uid('w'))
  const counts: ImportCounts = {
    success: 0,
    overwritten: 0,
    merged: 0,
    skipped: 0,
    failed: preview.errorRows.length,
  }
  if (preview.hasFatalError) return { toPut: [], counts }

  const working = new Map<string, WordEntry>()
  for (const w of opts.existingWords) {
    const k = normalizeAnswer(w.word)
    if (k && !working.has(k)) working.set(k, w)
  }
  // 同一批新增词条用递增的创建时间，保证词库顺序与文件行序一致
  let createdSeq = 0

  for (const row of preview.validRows) {
    const f = row.fields
    const prev = working.get(row.key)
    if (!row.duplicate) {
      const entry: WordEntry = {
        id: createId(),
        dictId: opts.dictId,
        word: f.word,
        meaning: f.meaning,
        replacements: f.replacements,
        accepted: [],
        category: f.category,
        frequency: f.frequency,
        example: f.example,
        exampleZh: f.exampleZh,
        exampleReplaced: f.exampleReplaced,
        source: f.source,
        note: f.note,
        createdAt: now + createdSeq++,
        updatedAt: now,
      }
      working.set(row.key, entry)
      counts.success++
      continue
    }

    if (action === 'skip' || !prev) {
      counts.skipped++
      continue
    }

    if (action === 'overwrite') {
      const updated: WordEntry = {
        ...prev,
        word: f.word,
        meaning: f.meaning,
        replacements: f.replacements,
        accepted: [],
        category: f.category,
        frequency: f.frequency,
        example: f.example,
        exampleZh: f.exampleZh,
        exampleReplaced: f.exampleReplaced,
        source: f.source,
        note: f.note,
        updatedAt: now,
      }
      working.set(row.key, updated)
      counts.overwritten++
      continue
    }

    // merge
    const merged: WordEntry = {
      ...prev,
      word: prev.word || f.word,
      meaning: prev.meaning || f.meaning,
      replacements: dedupeKeepOrder([...prev.replacements, ...f.replacements]),
      category: prev.category || f.category,
      frequency: prev.frequency || f.frequency,
      example: prev.example || f.example,
      exampleZh: prev.exampleZh || f.exampleZh,
      exampleReplaced: prev.exampleReplaced || f.exampleReplaced,
      source: prev.source || f.source,
      note: prev.note || f.note,
      updatedAt: now,
    }
    working.set(row.key, merged)
    counts.merged++
  }

  // 只返回本次会话实际发生变化的词条（原有词条被覆盖/合并的也在其中）
  const touched = new Set<string>()
  for (const row of preview.validRows) {
    const cur = working.get(row.key)
    if (!cur) continue
    if (!row.duplicate || action !== 'skip') touched.add(row.key)
  }
  const toPut: WordEntry[] = []
  for (const key of touched) {
    const w = working.get(key)
    if (w) toPut.push(w)
  }
  return { toPut, counts }
}

/** 单条词条的手工校验（词库页新增/编辑用） */
export interface ManualWordInput {
  word: string
  meaning: string
  replacementsText: string
  category: string
  frequency: string
  example: string
  exampleZh: string
  exampleReplaced: string
  source: string
  note: string
  phonetic?: string
}

export function validateManualWord(input: ManualWordInput): {
  errors: Record<string, string>
  fields: ParsedWordFields & { phonetic?: string } | null
} {
  const errors: Record<string, string> = {}
  const word = cleanPhrase(input.word)
  const meaning = cleanPhrase(input.meaning)
  const replacements = splitReplacements(input.replacementsText)
  if (!word) errors.word = '考点词不能为空'
  if (!meaning) errors.meaning = '中文释义不能为空'
  if (!replacements.length) errors.replacements = '至少填写一个替换词（多个用 | 分隔）'
  const cat = normalizeCategoryInput(input.category)
  if (!cat.ok) errors.category = '分类只能选 阅读 / 听力 / 阅读与听力'
  const freq = normalizeFrequencyInput(input.frequency)
  if (!freq.ok) errors.frequency = '频率只能选 高频 / 中频 / 低频'
  if (Object.keys(errors).length) return { errors, fields: null }
  return {
    errors,
    fields: {
      word,
      meaning,
      replacements,
      category: cat.value,
      frequency: freq.value,
      example: input.example.trim(),
      exampleZh: input.exampleZh.trim(),
      exampleReplaced: input.exampleReplaced.trim(),
      source: input.source.trim(),
      note: input.note.trim(),
      phonetic: (input.phonetic ?? '').trim() || undefined,
    },
  }
}
