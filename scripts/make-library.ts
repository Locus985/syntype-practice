/**
 * 生成「同义替换高频词库」文件：Excel / CSV / JSON 各一份，输出到 public/data/。
 * 运行：npm run library（等价于 vite-node scripts/make-library.ts）
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { SYNONYM_SOURCE, synonymDict, synonymWords } from '@/data/synonymWords'
import { aoaToXlsxBlob, buildInstructionAoa, wordsToAoa, wordsToCsvText, wordsToJsonText } from '@/utils/exporter'

const outDir = resolve(process.cwd(), 'public/data')
mkdirSync(outDir, { recursive: true })

const aoa = wordsToAoa(synonymWords)
const blob = aoaToXlsxBlob(aoa, '同义替换词库', [{ name: '填写说明', aoa: buildInstructionAoa() }])
writeFileSync(resolve(outDir, 'syntype-synonyms.xlsx'), Buffer.from(await blob.arrayBuffer()))
writeFileSync(resolve(outDir, 'syntype-synonyms.csv'), wordsToCsvText(synonymWords), 'utf8')
writeFileSync(resolve(outDir, 'syntype-synonyms.json'), wordsToJsonText(synonymWords, synonymDict.name), 'utf8')

console.log(`已生成 ${synonymWords.length} 条 → public/data/syntype-synonyms.{xlsx,csv,json}`)
console.log('来源字段：' + SYNONYM_SOURCE)
