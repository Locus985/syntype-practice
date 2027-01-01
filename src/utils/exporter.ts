/**
 * 词典导出（Excel / CSV / JSON）与导入模板生成。
 * 导出格式与导入模板同构：中文表头 + 用 | 分隔的替换词，导出的文件可以直接再导入。
 */
import * as XLSX from 'xlsx'
import type { WordEntry } from '@/types'
import { FIELD_DEFS, TEMPLATE_HEADERS } from '@/utils/importer'

export type ExportFormat = 'xlsx' | 'csv' | 'json'

export const EXPORT_HEADERS = TEMPLATE_HEADERS

/** 词条 → 二维数组（含表头行） */
export function wordsToAoa(words: readonly WordEntry[]): string[][] {
  const rows = words.map((w) => [
    w.word,
    w.meaning,
    w.replacements.join(' | '),
    w.category,
    w.frequency,
    w.example,
    w.exampleZh,
    w.exampleReplaced,
    w.source,
    w.note,
  ])
  return [EXPORT_HEADERS.slice(), ...rows]
}

export function wordsToJsonText(words: readonly WordEntry[], dictName = '自定义词典'): string {
  const obj = {
    app: 'SynType',
    type: 'dictionary',
    name: dictName,
    exportedAt: new Date().toISOString(),
    fields: FIELD_DEFS.map((f) => ({ key: f.key, label: f.label, hint: f.hint })),
    words: words.map((w) => ({
      考点词: w.word,
      中文释义: w.meaning,
      高频替换词: w.replacements.join(' | '),
      分类: w.category,
      频率: w.frequency,
      英文例句: w.example,
      例句中文翻译: w.exampleZh,
      替换后例句: w.exampleReplaced,
      来源: w.source,
      备注: w.note,
    })),
  }
  return JSON.stringify(obj, null, 2)
}

function csvCell(v: string): string {
  const s = String(v ?? '')
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"'
  return s
}

export function wordsToCsvText(words: readonly WordEntry[]): string {
  const aoa = wordsToAoa(words)
  // 加 BOM，Excel 直接打开不乱码
  return '\uFEFF' + aoa.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

export function aoaToXlsxBlob(aoa: string[][], sheetName = '词条', extraSheets?: { name: string; aoa: string[][] }[]): Blob {
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet(aoa)
  // 列宽
  const colCount = Math.max(...aoa.map((r) => r.length), 1)
  const widths: number[] = []
  for (let c = 0; c < colCount; c++) {
    let max = 8
    for (const row of aoa) max = Math.max(max, String(row[c] ?? '').length * 2 + 2)
    widths.push(Math.min(Math.max(max, 10), 48))
  }
  ws['!cols'] = widths.map((wch) => ({ wch }))
  XLSX.utils.book_append_sheet(wb, ws, sheetName)
  for (const ex of extraSheets ?? []) {
    const s = XLSX.utils.aoa_to_sheet(ex.aoa)
    XLSX.utils.book_append_sheet(wb, s, ex.name)
  }
  const data = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer
  return new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

/** 导入模板：表头 + 两条明确标注“示例”的示例行（导入前请删除或替换） */
export function buildTemplateAoa(): string[][] {
  const demoRows: string[][] = [
    [
      'relieve',
      'v. 缓解；减轻',
      'ease | alleviate | reduce',
      '阅读与听力',
      '高频',
      "The medicine helped relieve the patient's pain.",
      '这种药帮助缓解了病人的疼痛。',
      "The medicine helped ease the patient's pain.",
      '示例（非真题出处）',
      '示例数据，导入前请删除或替换',
    ],
    [
      'because of',
      'prep. phr. 因为；由于',
      'due to | owing to | on account of',
      '阅读与听力',
      '',
      'The flight was cancelled because of the storm.',
      '由于暴风雨，航班被取消了。',
      'The flight was cancelled due to the storm.',
      '',
      '示例数据，导入前请删除或替换',
    ],
  ]
  return [TEMPLATE_HEADERS.slice(), ...demoRows]
}

export function buildInstructionAoa(): string[][] {
  const rows: string[][] = [['列名', '是否必填', '填写说明']]
  for (const f of FIELD_DEFS) rows.push([f.label, f.required ? '必填' : '选填', f.hint])
  rows.push([])
  rows.push(['说明', '', '1. 多个替换词统一用英文竖线 | 分隔，例如 ease | alleviate | reduce'])
  rows.push(['', '', '2. 第一行必须是表头；也可以使用常见英文表头（word / meaning / replacements ...）'])
  rows.push(['', '', '3. 无法核实的来源、频率请留空，不要编造'])
  rows.push(['', '', '4. 空行会被自动跳过；示例行导入前请删除或替换'])
  return rows
}

export function buildTemplateXlsxBlob(): Blob {
  return aoaToXlsxBlob(buildTemplateAoa(), '词条', [{ name: '填写说明', aoa: buildInstructionAoa() }])
}

export function buildTemplateCsvText(): string {
  const aoa = buildTemplateAoa()
  const csvCell = (v: string) => (/[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v)
  return '\uFEFF' + aoa.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
