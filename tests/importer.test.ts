import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import type { WordEntry } from '@/types'
import {
  analyzeTable,
  applyImportPreview,
  buildImportPreview,
  decodeTextBuffer,
  matchField,
  normalizeHeader,
  parseCsvText,
  parseJsonTextToRawTable,
  parseUploadedFile,
  TEMPLATE_HEADERS,
  type RawTable,
} from '@/utils/importer'
import { buildTemplateAoa, buildTemplateCsvText, wordsToAoa, wordsToCsvText, wordsToJsonText } from '@/utils/exporter'

function rawTable(aoa: string[][], fileName = 'test.csv'): RawTable {
  return {
    fileName,
    sheetName: 'Sheet1',
    rows: aoa.map((cells, i) => ({ rowNumber: i + 1, cells })),
    blankRows: 0,
  }
}

function existingRelieve(overrides: Partial<WordEntry> = {}): WordEntry {
  return {
    id: 'e-relieve',
    dictId: 'd-old',
    word: 'relieve',
    meaning: 'v. 缓解；减轻',
    replacements: ['ease', 'alleviate'],
    accepted: ['lighten'],
    category: '阅读与听力',
    frequency: '高频',
    example: 'old example',
    exampleZh: '',
    exampleReplaced: '',
    source: '',
    note: '',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

const HEADERS = TEMPLATE_HEADERS
const row = (word: string, meaning: string, reps: string, extra: Partial<Record<number, string>> = {}) => {
  const r: string[] = [word, meaning, reps, '阅读', '高频', '', '', '', '', '']
  for (const [idx, v] of Object.entries(extra)) {
    if (v !== undefined) r[Number(idx)] = v
  }
  return r
}

// ---------------------------------------------------------------------------
describe('CSV 解析与编码识别', () => {
  it('处理引号、引号内逗号、双引号转义和引号内换行', () => {
    const text = '考点词,中文释义,高频替换词\r\nrelieve,"v. 缓解, 减轻","ease | alleviate"\r\n"say ""hi""","line1\nline2",x\r\n'
    const rows = parseCsvText(text)
    expect(rows).toHaveLength(3)
    expect(rows[1]).toEqual(['relieve', 'v. 缓解, 减轻', 'ease | alleviate'])
    expect(rows[2]).toEqual(['say "hi"', 'line1\nline2', 'x'])
  })

  it('自动识别制表符和分号分隔', () => {
    expect(parseCsvText('a\tb\tc\n1\t2\t3')[1]).toEqual(['1', '2', '3'])
    expect(parseCsvText('a;b;c\n1;2;3')[1]).toEqual(['1', '2', '3'])
  })

  it('解码 UTF-8 BOM / 普通 UTF-8 / GBK（Excel 中文 CSV 常见）', () => {
    const utf8 = new TextEncoder().encode('考点词').buffer
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...new Uint8Array(utf8)]).buffer
    expect(decodeTextBuffer(withBom)).toBe('考点词')
    expect(decodeTextBuffer(utf8)).toBe('考点词')
    // “考点词”的 GBK 字节：BF BC / B5 E3 / B4 CA
    const gbk = new Uint8Array([0xbf, 0xbc, 0xb5, 0xe3, 0xb4, 0xca]).buffer
    expect(decodeTextBuffer(gbk)).toBe('考点词')
  })
})

// ---------------------------------------------------------------------------
describe('表头识别 matchField / normalizeHeader', () => {
  it('识别常见中文表头及其带说明的写法', () => {
    expect(matchField('考点词')).toBe('word')
    expect(matchField('考点词（必填）')).toBe('word')
    expect(matchField(' 中文 释义 ')).toBe('meaning')
    expect(matchField('高频替换词')).toBe('replacements')
    expect(matchField('同义词')).toBe('replacements')
    expect(matchField('例句中文翻译')).toBe('exampleZh')
    expect(matchField('替换后例句')).toBe('exampleReplaced')
    expect(matchField('备注')).toBe('note')
    expect(matchField('来源')).toBe('source')
  })

  it('识别常见英文表头（忽略大小写）', () => {
    expect(matchField('Word')).toBe('word')
    expect(matchField('MEANING')).toBe('meaning')
    expect(matchField('synonyms')).toBe('replacements')
    expect(matchField('replacements')).toBe('replacements')
    expect(matchField('category')).toBe('category')
    expect(matchField('Frequency')).toBe('frequency')
    expect(matchField('example_sentence')).toBe('example')
    expect(matchField('replaced example')).toBe('exampleReplaced')
    expect(matchField('translation')).toBe('exampleZh')
    expect(matchField('notes')).toBe('note')
  })

  it('不认识的表头返回 null', () => {
    expect(matchField('填写说明')).toBeNull()
    expect(matchField('')).toBeNull()
    expect(normalizeHeader(' 高频_替换词 ')).toBe('高频替换词')
  })
})

// ---------------------------------------------------------------------------
describe('文件结构分析 analyzeTable 与逐行校验', () => {
  it('使用英文表头时自动映射列', () => {
    const t = rawTable([
      ['Word', 'Meaning', 'Synonyms', 'Category', 'Frequency'],
      ['boost', 'v. 促进', 'increase | raise', '听力', '中频'],
    ])
    const a = analyzeTable(t)
    expect(a.hasHeaderRow).toBe(true)
    expect(a.missingRequired).toEqual([])
    const pv = buildImportPreview(t, [])
    expect(pv.validRows).toHaveLength(1)
    expect(pv.validRows[0].fields).toMatchObject({
      word: 'boost',
      meaning: 'v. 促进',
      replacements: ['increase', 'raise'],
      category: '听力',
      frequency: '中频',
    })
  })

  it('未检测到表头时按模板列顺序读取', () => {
    const t = rawTable([['relieve', 'v. 缓解', 'ease | alleviate', '阅读', '高频']])
    const a = analyzeTable(t)
    expect(a.hasHeaderRow).toBe(false)
    expect(a.columns[0]).toMatchObject({ field: 'word', columnIndex: 0 })
    const pv = buildImportPreview(t, [])
    expect(pv.validRows).toHaveLength(1)
    expect(pv.validRows[0].fields.word).toBe('relieve')
    expect(pv.validRows[0].fields.replacements).toEqual(['ease', 'alleviate'])
  })

  it('表头缺少必填列时给出明确的致命错误', () => {
    const t = rawTable([
      ['考点词', '中文释义', '备注'],
      ['relieve', 'v. 缓解', ''],
    ])
    const pv = buildImportPreview(t, [])
    expect(pv.hasFatalError).toBe(true)
    expect(pv.fatalMessage).toContain('高频替换词')
    expect(pv.validRows).toHaveLength(0)
  })

  it('空文件给出致命错误', () => {
    const pv = buildImportPreview(rawTable([['考点词', '中文释义', '高频替换词']]), [])
    expect(pv.hasFatalError).toBe(true)
    expect(pv.fatalMessage).toContain('没有可导入的数据行')
  })

  it('逐行校验：指出第几行、哪一列有问题', () => {
    const t = rawTable([
      HEADERS,
      row('relieve', 'v. 缓解', 'ease | alleviate'), // 2 与现有词库重复
      row('boost', 'v. 促进', 'increase | raise'), // 3 新增
      row('Boost', 'v. 促进', 'increase | lift'), // 4 与文件第 3 行重复
      row('', 'v. 下降', 'decline | drop'), // 5 缺少考点词
      row('decline', '', 'decline | drop'), // 6 缺少中文释义
      row('rare', 'adj. 罕见的', '   '), // 7 缺少替换词
      row('odd', 'adj. 奇怪的', 'strange', { 3: '作文', 4: '超高' }), // 8 分类、频率非法
      row('decline', 'v. 下降', 'fall | drop', { 3: '听力', 4: '中频', 5: 'Sales declined.', 6: '销售额下降了。', 7: 'Sales fell.', 8: '示例出处', 9: '示例备注' }),
    ])
    const pv = buildImportPreview(t, [existingRelieve()])

    expect(pv.hasFatalError).toBe(false)
    expect(pv.totalRows).toBe(8)
    expect(pv.validRows.map((r) => r.rowNumber)).toEqual([2, 3, 4, 9])
    expect(pv.errorRows.map((r) => r.rowNumber)).toEqual([5, 6, 7, 8])

    expect(pv.duplicates.map((d) => [d.rowNumber, d.kind])).toEqual([
      [2, 'existing'],
      [4, 'file'],
    ])
    expect(pv.duplicates[0].existingWordId).toBe('e-relieve')
    expect(pv.duplicates[1].firstRowNumber).toBe(3)

    const err5 = pv.errorRows.find((e) => e.rowNumber === 5)!
    expect(err5.errors).toEqual([{ field: 'word', label: '考点词', message: '不能为空' }])
    const err6 = pv.errorRows.find((e) => e.rowNumber === 6)!
    expect(err6.errors[0]).toMatchObject({ field: 'meaning', label: '中文释义' })
    const err7 = pv.errorRows.find((e) => e.rowNumber === 7)!
    expect(err7.errors[0]).toMatchObject({ field: 'replacements', label: '高频替换词' })
    expect(err7.errors[0].message).toContain('|')

    const err8 = pv.errorRows.find((e) => e.rowNumber === 8)!
    expect(err8.errors.map((x) => x.field)).toEqual(['category', 'frequency'])
    expect(err8.errors[0].message).toContain('阅读 / 听力 / 阅读与听力')

    const last = pv.validRows.find((r) => r.rowNumber === 9)!
    expect(last.fields).toMatchObject({
      word: 'decline',
      category: '听力',
      frequency: '中频',
      example: 'Sales declined.',
      exampleZh: '销售额下降了。',
      exampleReplaced: 'Sales fell.',
      source: '示例出处',
      note: '示例备注',
    })
  })

  it('分类留空默认“阅读与听力”，频率留空保持为空', () => {
    const t = rawTable([HEADERS, row('boost', 'v. 促进', 'increase', { 3: '', 4: '' })])
    const pv = buildImportPreview(t, [])
    expect(pv.validRows[0].fields.category).toBe('阅读与听力')
    expect(pv.validRows[0].fields.frequency).toBe('')
  })

  it('分类 / 频率也接受英文写法', () => {
    const t = rawTable([
      ['word', 'meaning', 'replacements', 'category', 'frequency'],
      ['a', '释义', 'b', 'reading and listening', 'medium'],
      ['c', '释义', 'd', 'listening', 'low'],
      ['e', '释义', 'f', 'reading', 'high'],
    ])
    const pv = buildImportPreview(t, [])
    expect(pv.errorRows).toHaveLength(0)
    expect(pv.validRows.map((r) => [r.fields.category, r.fields.frequency])).toEqual([
      ['阅读与听力', '中频'],
      ['听力', '低频'],
      ['阅读', '高频'],
    ])
  })
})

// ---------------------------------------------------------------------------
describe('重复词处理：跳过 / 覆盖 / 合并替换词', () => {
  const table = rawTable([
    HEADERS,
    row('relieve', 'v. 缓解；减轻', 'ease | soothe'), // 2 与现有词库重复
    row('boost', 'v. 促进；提高', 'increase | raise'), // 3 新增
    row('Boost', 'v. 促进；推动', 'increase | lift'), // 4 与文件第 3 行重复
    row('boom', 'n. 繁荣', 'grow | expand'), // 5 新增
    row('', 'v. 缺少考点词', 'x'), // 6 失败
  ])

  function run(action: 'skip' | 'overwrite' | 'merge') {
    const existing = [existingRelieve()]
    const pv = buildImportPreview(table, existing)
    let seq = 0
    const res = applyImportPreview(pv, action, {
      existingWords: existing,
      dictId: 'd-new',
      now: 1000,
      createId: () => `id-${++seq}`,
    })
    return { existing, res, pv }
  }

  it('跳过：只导入新增行，不写入重复词', () => {
    const { existing, res } = run('skip')
    expect(res.counts).toEqual({ success: 2, overwritten: 0, merged: 0, skipped: 2, failed: 1 })
    expect(res.toPut.map((w) => w.word)).toEqual(['boost', 'boom'])
    expect(res.toPut[0].replacements).toEqual(['increase', 'raise'])
    expect(res.toPut[0].dictId).toBe('d-new')
    expect(res.toPut[0].createdAt).toBe(1000)
    expect(res.toPut[1].createdAt).toBe(1001) // 同批导入按行序递增，保证词库顺序
    // 原对象不被修改
    expect(existing[0].replacements).toEqual(['ease', 'alleviate'])
  })

  it('覆盖：保留原 id 与词典，内容整条替换，accepted 清空', () => {
    const { res } = run('overwrite')
    expect(res.counts).toEqual({ success: 2, overwritten: 2, merged: 0, skipped: 0, failed: 1 })
    const relieve = res.toPut.find((w) => w.word === 'relieve')!
    expect(res.toPut).toHaveLength(3) // relieve + boost + boom
    expect(relieve.id).toBe('e-relieve')
    expect(relieve.dictId).toBe('d-old')
    expect(relieve.replacements).toEqual(['ease', 'soothe'])
    expect(relieve.accepted).toEqual([])
    expect(relieve.example).toBe('') // 新行没填例句 → 覆盖为空
    expect(relieve.updatedAt).toBe(1000)

    const boost = res.toPut.find((w) => w.word === 'Boost')!
    expect(boost.meaning).toBe('v. 促进；推动')
    expect(boost.replacements).toEqual(['increase', 'lift'])
    expect(boost.createdAt).toBe(1000)
    expect(res.toPut.filter((w) => w.word.toLowerCase() === 'boost')).toHaveLength(1)
  })

  it('合并：替换词取并集，保留原 accepted 与已有字段，空字段用新值补齐', () => {
    const { res } = run('merge')
    expect(res.counts).toEqual({ success: 2, overwritten: 0, merged: 2, skipped: 0, failed: 1 })
    const relieve = res.toPut.find((w) => w.word === 'relieve')!
    expect(relieve.id).toBe('e-relieve')
    expect(relieve.replacements).toEqual(['ease', 'alleviate', 'soothe'])
    expect(relieve.accepted).toEqual(['lighten'])
    expect(relieve.example).toBe('old example') // 旧值保留
    expect(relieve.createdAt).toBe(1)

    const boost = res.toPut.find((w) => w.word.toLowerCase() === 'boost')!
    expect(boost.replacements).toEqual(['increase', 'raise', 'lift'])
    expect(boost.meaning).toBe('v. 促进；提高') // 原值保留（合并不覆盖已有字段）
    expect(boost.word).toBe('boost') // 合并保留旧词条原写法
    expect(boost.source).toBe('')
    expect(res.toPut.filter((w) => w.word.toLowerCase() === 'boost')).toHaveLength(1)
  })

  it('致命错误的预览不会写入任何词条', () => {
    const pv = buildImportPreview(rawTable([['考点词', '中文释义'], ['a', 'b']]), [])
    const res = applyImportPreview(pv, 'skip', { existingWords: [], dictId: 'd', createId: () => 'x' })
    expect(res.toPut).toEqual([])
    expect(res.counts.success).toBe(0)
  })
})

// ---------------------------------------------------------------------------
describe('JSON 文件解析', () => {
  it('支持 { words: [...] } + 中文键', () => {
    const text = JSON.stringify({
      words: [{ 考点词: 'relieve', 中文释义: 'v. 缓解', 高频替换词: 'ease | alleviate', 分类: '阅读', 频率: '高频' }],
    })
    const t = parseJsonTextToRawTable('d.json', text)
    const pv = buildImportPreview(t, [])
    expect(pv.validRows).toHaveLength(1)
    expect(pv.validRows[0].fields.replacements).toEqual(['ease', 'alleviate'])
  })

  it('支持对象数组 + 英文键 + 数组形式的替换词', () => {
    const text = JSON.stringify([
      { word: 'relieve', meaning: 'v. 缓解', replacements: ['ease', 'alleviate'], category: '听力', frequency: '中频' },
    ])
    const t = parseJsonTextToRawTable('d.json', text)
    const pv = buildImportPreview(t, [])
    expect(pv.hasFatalError).toBe(false)
    expect(pv.validRows[0].fields).toMatchObject({
      word: 'relieve',
      meaning: 'v. 缓解',
      replacements: ['ease', 'alleviate'],
      category: '听力',
      frequency: '中频',
    })
  })

  it('格式不对时抛出中文错误', () => {
    expect(() => parseJsonTextToRawTable('bad.json', '{not json')).toThrow('JSON 文件格式有误')
    expect(() => parseJsonTextToRawTable('bad.json', '{"foo": 1}')).toThrow('词条对象数组')
    expect(() => parseJsonTextToRawTable('bad.json', '[1,2,3]')).toThrow('每一项都应是对象')
  })
})

// ---------------------------------------------------------------------------
describe('上传文件解析（xlsx / csv / json）', () => {
  it('解析 .xlsx 文件并完成预览', async () => {
    const aoa = [HEADERS, row('relieve', 'v. 缓解', 'ease | alleviate'), row('boost', 'v. 促进', 'increase')]
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), '词条')
    const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer
    const file = new File([out], '我的词库.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    const table = await parseUploadedFile(file)
    expect(table.fileName).toBe('我的词库.xlsx')
    expect(table.sheetName).toBe('词条')
    const pv = buildImportPreview(table, [])
    expect(pv.hasFatalError).toBe(false)
    expect(pv.validRows).toHaveLength(2)
    expect(pv.validRows[0].fields.word).toBe('relieve')
  })

  it('解析旧版 .xls 文件（BIFF8）', async () => {
    const aoa = [HEADERS, row('decline', 'v. 下降', 'fall | drop')]
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Sheet1')
    const out = XLSX.write(wb, { bookType: 'xls', type: 'array' }) as ArrayBuffer
    const file = new File([out], '旧版词库.xls', { type: 'application/vnd.ms-excel' })
    const table = await parseUploadedFile(file)
    const pv = buildImportPreview(table, [])
    expect(pv.validRows).toHaveLength(1)
    expect(pv.validRows[0].fields).toMatchObject({ word: 'decline', replacements: ['fall', 'drop'] })
  })

  it('解析 .csv 文件（UTF-8）', async () => {
    const csv = '\uFEFF' + HEADERS.join(',') + '\r\nrelieve,v. 缓解,ease | alleviate,阅读,高频,,,,,\r\n'
    const file = new File([csv], '词库.csv', { type: 'text/csv' })
    const table = await parseUploadedFile(file)
    const pv = buildImportPreview(table, [])
    expect(pv.validRows[0].fields.replacements).toEqual(['ease', 'alleviate'])
  })

  it('解析 .json 文件', async () => {
    const json = JSON.stringify([{ word: 'boost', meaning: 'v. 促进', replacements: 'increase | raise' }])
    const file = new File([json], '词库.json', { type: 'application/json' })
    const table = await parseUploadedFile(file)
    const pv = buildImportPreview(table, [])
    expect(pv.validRows[0].fields.word).toBe('boost')
  })

  it('不支持的扩展名抛出明确错误', async () => {
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' })
    await expect(parseUploadedFile(file)).rejects.toThrow('仅支持 .xlsx、.xls、.csv、.json')
  })
})

// ---------------------------------------------------------------------------
describe('模板与导出格式', () => {
  it('模板表头与字段定义一致，且内置两条明确标注为示例的行', () => {
    const aoa = buildTemplateAoa()
    expect(aoa[0]).toEqual(TEMPLATE_HEADERS)
    expect(aoa[0]).toEqual(['考点词', '中文释义', '高频替换词', '分类', '频率', '英文例句', '例句中文翻译', '替换后例句', '来源', '备注'])
    expect(aoa).toHaveLength(3)
    expect(aoa[1][9]).toContain('示例')
    expect(aoa[2][9]).toContain('示例')
    // 模板本身可以直接被解析为有效预览
    const pv = buildImportPreview(rawTable(aoa), [])
    expect(pv.hasFatalError).toBe(false)
    expect(pv.validRows).toHaveLength(2)
    expect(pv.errorRows).toHaveLength(0)
  })

  it('CSV 模板带 BOM 且可被重新解析', () => {
    const csv = buildTemplateCsvText()
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    const rows = parseCsvText(csv)
    expect(rows[0]).toEqual(TEMPLATE_HEADERS)
  })

  it('导出的 Excel / CSV / JSON 可以原样再导入（字段一致）', () => {
    const words: WordEntry[] = [
      existingRelieve({ example: 'A, "quoted" example.', source: '示例' }),
      existingRelieve({
        id: 'e2',
        word: 'boost',
        meaning: 'v. 促进',
        replacements: ['increase', 'raise'],
        accepted: [],
        category: '听力',
        frequency: '',
      }),
    ]
    // Excel 行
    const aoa = wordsToAoa(words)
    expect(aoa[0]).toEqual(TEMPLATE_HEADERS)
    expect(aoa[1][2]).toBe('ease | alleviate')
    expect(aoa[2][4]).toBe('')
    const pvXlsx = buildImportPreview(rawTable(aoa), [])
    expect(pvXlsx.validRows).toHaveLength(2)
    expect(pvXlsx.validRows[0].fields).toMatchObject({
      word: 'relieve',
      replacements: ['ease', 'alleviate'],
      example: 'A, "quoted" example.',
    })

    // CSV 往返（用解析器读回来）
    const csvRows = parseCsvText(wordsToCsvText(words))
    const pvCsv = buildImportPreview(rawTable(csvRows), [])
    expect(pvCsv.errorRows).toHaveLength(0)
    expect(pvCsv.validRows[1].fields).toMatchObject({ word: 'boost', category: '听力', frequency: '' })

    // JSON 往返
    const jsonText = wordsToJsonText(words, '我的词典')
    const pvJson = buildImportPreview(parseJsonTextToRawTable('exp.json', jsonText), [])
    expect(pvJson.errorRows).toHaveLength(0)
    expect(pvJson.validRows.map((r) => r.fields.word)).toEqual(['relieve', 'boost'])
  })
})
