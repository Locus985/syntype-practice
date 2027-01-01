/**
 * 生成静态的词典导入模板文件到 public/templates/：
 *   pnpm templates / npx vite-node scripts/make-templates.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as XLSX from 'xlsx'
import { buildInstructionAoa, buildTemplateAoa, buildTemplateCsvText } from '../src/utils/exporter'

const outDir = resolve(process.cwd(), 'public/templates')
mkdirSync(outDir, { recursive: true })

const wb = XLSX.utils.book_new()
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildTemplateAoa()), '词条')
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(buildInstructionAoa()), '填写说明')
const xlsxBuf = XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }) as Buffer

writeFileSync(resolve(outDir, 'syntype-template.xlsx'), xlsxBuf)
writeFileSync(resolve(outDir, 'syntype-template.csv'), buildTemplateCsvText(), 'utf8')
console.log('模板已生成：public/templates/syntype-template.xlsx, syntype-template.csv')
