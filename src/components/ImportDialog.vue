<script setup lang="ts">
/**
 * 导入词库弹窗：选择文件 → 本地解析 + 预览 → 确认导入 → 完成报告。
 * 文件只在本机浏览器里解析，不会上传到任何服务器。
 */
import { computed, ref } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import { appState, commitImportedWords, createDict, dictMap, pushToast } from '@/stores/app'
import type { ImportCounts, DupAction, ImportPreview, RawTable } from '@/utils/importer'
import { applyImportPreview, buildImportPreview, parseUploadedFile } from '@/utils/importer'
import { buildTemplateCsvText, buildTemplateXlsxBlob } from '@/utils/exporter'
import { downloadBlob, downloadText } from '@/utils/download'

const emit = defineEmits<{ (e: 'close'): void; (e: 'imported', counts: ImportCounts): void }>()

const step = ref<'pick' | 'preview' | 'done'>('pick')
const rawTable = ref<RawTable | null>(null)
const preview = ref<ImportPreview | null>(null)
const fileName = ref('')
const parsing = ref(false)
const errorMsg = ref('')
const dragOver = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

const dupAction = ref<DupAction>('skip')
const targetDictId = ref('__new__')
const newDictName = ref('')
const importing = ref(false)
const resultCounts = ref<ImportCounts | null>(null)
const importedDictName = ref('')

const dupActions: DupAction[] = ['skip', 'overwrite', 'merge']
const ACTION_LABELS: Record<DupAction, string> = {
  skip: '跳过',
  overwrite: '覆盖',
  merge: '合并替换词',
}

const ACTION_DESC: Record<DupAction, string> = {
  skip: '保留词库里已有的词条，重复的行不导入。',
  overwrite: '用新行的内容整条替换已有词条（保留学习记录；手动追加过的可接受答案会被清空）。',
  merge: '把新行的替换词并入已有词条（取并集），原有字段和学习记录保留，旧值为空时用新值补上。',
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function pickFile() {
  fileInput.value?.click()
}

function resetPick() {
  step.value = 'pick'
  rawTable.value = null
  preview.value = null
  fileName.value = ''
  errorMsg.value = ''
  resultCounts.value = null
}

async function handleFile(file: File | null | undefined) {
  if (!file) return
  errorMsg.value = ''
  parsing.value = true
  rawTable.value = null
  preview.value = null
  try {
    const table = await parseUploadedFile(file)
    const pv = buildImportPreview(table, appState.words)
    rawTable.value = table
    preview.value = pv
    fileName.value = file.name
    newDictName.value = file.name.replace(/\.(xlsx|xls|csv|json)$/i, '')
    targetDictId.value = '__new__'
    dupAction.value = 'skip'
    step.value = 'preview'
  } catch (e) {
    errorMsg.value = '解析文件失败：' + errMsg(e)
  } finally {
    parsing.value = false
    if (fileInput.value) fileInput.value.value = ''
  }
}

function onFileInput(e: Event) {
  const input = e.target as HTMLInputElement
  void handleFile(input.files?.[0])
}

function onDrop(e: DragEvent) {
  dragOver.value = false
  const f = e.dataTransfer?.files?.[0]
  if (f) void handleFile(f)
}

function downloadTemplateXlsx() {
  downloadBlob('SynType-词典导入模板.xlsx', buildTemplateXlsxBlob())
}

function downloadTemplateCsv() {
  downloadText('SynType-词典导入模板.csv', buildTemplateCsvText(), 'text/csv;charset=utf-8')
}

/** 预览行（按原表行号排序） */
interface PreviewDisplayRow {
  rowNumber: number
  kind: 'new' | 'dup-existing' | 'dup-file' | 'error'
  word: string
  meaning: string
  reps: string
  category: string
  frequency: string
  problems: string
  dupText: string
}

const displayRows = computed<PreviewDisplayRow[]>(() => {
  const p = preview.value
  if (!p) return []
  const rows: PreviewDisplayRow[] = []
  for (const v of p.validRows) {
    let kind: PreviewDisplayRow['kind'] = 'new'
    let dupText = ''
    if (v.duplicate) {
      kind = v.duplicate.kind === 'existing' ? 'dup-existing' : 'dup-file'
      dupText =
        v.duplicate.kind === 'existing'
          ? '与现有词库重复（不区分大小写）'
          : `与本文件第 ${v.duplicate.firstRowNumber} 行重复`
    }
    rows.push({
      rowNumber: v.rowNumber,
      kind,
      word: v.fields.word,
      meaning: v.fields.meaning,
      reps: v.fields.replacements.join(' | '),
      category: v.fields.category,
      frequency: v.fields.frequency,
      problems: '',
      dupText: dupText ? `${dupText} → 按“${ACTION_LABELS[dupAction.value]}”处理` : '',
    })
  }
  for (const er of p.errorRows) {
    rows.push({
      rowNumber: er.rowNumber,
      kind: 'error',
      word: er.word || '（空）',
      meaning: '',
      reps: '',
      category: '',
      frequency: '',
      problems: er.errors.map((x) => `${x.label}：${x.message}`).join('；'),
      dupText: '',
    })
  }
  rows.sort((a, b) => a.rowNumber - b.rowNumber)
  return rows
})

const previewRowsShown = computed(() => displayRows.value.slice(0, 200))

const countsPreview = computed<ImportCounts | null>(() => {
  const p = preview.value
  if (!p || p.hasFatalError) return null
  try {
    return applyImportPreview(p, dupAction.value, {
      existingWords: appState.words,
      dictId: targetDictId.value === '__new__' ? 'preview-dict' : targetDictId.value,
    }).counts
  } catch {
    return null
  }
})

const stat = computed(() => {
  const p = preview.value
  if (!p) return { total: 0, valid: 0, errors: 0, dups: 0, existingDups: 0 }
  return {
    total: p.totalRows,
    valid: p.validRows.length - p.duplicates.length,
    errors: p.errorRows.length,
    dups: p.duplicates.length,
    existingDups: p.duplicates.filter((d) => d.kind === 'existing').length,
  }
})

const canImport = computed(() => {
  const p = preview.value
  if (!p || p.hasFatalError || importing.value) return false
  if (!p.validRows.length) return false
  if (targetDictId.value === '__new__' && !newDictName.value.trim()) return false
  return true
})

async function confirmImport() {
  const p = preview.value
  if (!p || !canImport.value) return
  errorMsg.value = ''
  importing.value = true
  try {
    let dictId = targetDictId.value
    let dictName = ''
    if (dictId === '__new__') {
      const name = newDictName.value.trim()
      const exists = appState.dicts.find((d) => d.name === name)
      if (exists) {
        errorMsg.value = `已存在同名词典“${name}”，请换个名字，或直接在上面的“导入到”里选择这个词典。`
        return
      }
      const dict = await createDict(name, `由文件 ${fileName.value} 导入`)
      dictId = dict.id
      dictName = dict.name
    } else {
      dictName = dictMap.value.get(dictId)?.name ?? ''
    }
    const res = applyImportPreview(p, dupAction.value, { existingWords: appState.words, dictId })
    if (!res.toPut.length) {
      errorMsg.value = '没有可写入的词条：所有有效行都是重复词，且你选择了“跳过”。可以改用覆盖或合并，或返回修改文件。'
      return
    }
    await commitImportedWords(res.toPut)
    resultCounts.value = res.counts
    importedDictName.value = dictName
    step.value = 'done'
    emit('imported', res.counts)
  } catch (e) {
    errorMsg.value = '导入失败：' + errMsg(e)
  } finally {
    importing.value = false
  }
}

const dictOptions = computed(() => appState.dicts)
</script>

<template>
  <div class="modal-mask" @click.self="emit('close')">
    <div class="modal" role="dialog" aria-modal="true" aria-label="导入词库">
      <div class="modal-head">
        <h3>导入词库</h3>
        <button class="icon-btn" title="关闭" @click="emit('close')">
          <AppIcon name="x" :size="18" />
        </button>
      </div>

      <!-- 第一步：选择文件 -->
      <div v-if="step === 'pick'" class="modal-body">
        <div
          class="drop-zone"
          :class="{ over: dragOver }"
          @click="pickFile"
          @dragover.prevent="dragOver = true"
          @dragleave.prevent="dragOver = false"
          @drop.prevent="onDrop"
        >
          <div class="drop-icon"><AppIcon name="upload" :size="28" /></div>
          <p class="drop-title">{{ parsing ? '正在解析文件…' : '点击选择文件，或把文件拖到这里' }}</p>
          <p class="drop-sub">支持 .xlsx、.xls、.csv、.json·文件只在本机浏览器中解析，不会上传到服务器</p>
          <input ref="fileInput" type="file" accept=".xlsx,.xls,.csv,.json" class="sr-input" @change="onFileInput" />
        </div>

        <p v-if="errorMsg" class="import-error"><AppIcon name="info" :size="15" /> {{ errorMsg }}</p>

        <div class="tpl-row">
          <span class="small muted">没有模板？先下载：</span>
          <button class="btn btn-outline btn-sm" @click="downloadTemplateXlsx">
            <AppIcon name="download" :size="14" /> Excel 模板（.xlsx）
          </button>
          <button class="btn btn-outline btn-sm" @click="downloadTemplateCsv">
            <AppIcon name="download" :size="14" /> CSV 模板
          </button>
        </div>

        <div class="tips-box">
          <p class="bold small">表头怎么填</p>
          <ul class="tip-list">
            <li><b>必填列：</b>考点词、中文释义、高频替换词（多个答案用英文竖线 <code>|</code> 分隔，如 <code>ease | alleviate | reduce</code>）。</li>
            <li><b>选填列：</b>分类（阅读 / 听力 / 阅读与听力，留空按“阅读与听力”）、频率（高频 / 中频 / 低频）、英文例句、例句中文翻译、替换后例句、来源、备注。</li>
            <li>支持常见中文表头和英文表头（word、meaning、replacements、category、frequency、example…）。没有表头时按模板列顺序读取。</li>
            <li>无法核实的来源、频率请留空，不要编造；空行会自动跳过。</li>
          </ul>
        </div>
      </div>

      <!-- 第二步：预览与确认 -->
      <template v-else-if="step === 'preview' && preview">
        <div class="modal-body">
          <div class="pv-file">
            <span class="tag tag-primary">{{ fileName }}</span>
            <span class="faint small">{{ preview.sheetName }} 工作表<template v-if="preview.blankRows"> · 已跳过 {{ preview.blankRows }} 个空行</template></span>
            <span class="grow"></span>
            <button class="btn btn-sm btn-ghost" @click="resetPick"><AppIcon name="refresh" :size="14" /> 换一个文件</button>
          </div>

          <!-- 致命错误 -->
          <div v-if="preview.hasFatalError" class="fatal-box">
            <p class="bold"><AppIcon name="info" :size="16" /> 无法导入这个文件</p>
            <p>{{ preview.fatalMessage }}</p>
            <button class="btn btn-outline btn-sm" @click="resetPick">重新选择文件</button>
          </div>

          <template v-else>
            <!-- 表头识别结果 -->
            <div class="pv-section">
              <p class="pv-section-title">表头识别</p>
              <p v-if="preview.hasHeaderRow" class="small muted">
                已按第 {{ preview.headerRowNumber }} 行作为表头，识别到 {{ preview.columns.length }} 列：
              </p>
              <p v-else class="small muted">未检测到可识别的表头，已按模板列顺序读取全部行（第 1 列=考点词，第 2 列=中文释义，第 3 列=高频替换词……）。</p>
              <div class="map-chips">
                <span v-for="col in preview.columns" :key="col.field" class="map-chip">
                  <b>{{ col.label }}</b>
                  <span v-if="preview.hasHeaderRow">← “{{ col.header }}”</span>
                  <span v-else>← 第 {{ col.columnIndex + 1 }} 列</span>
                </span>
              </div>
              <p v-if="preview.unknownHeaders.length" class="tiny faint" style="margin-top: 6px">
                未识别的列（会被忽略）：{{ preview.unknownHeaders.join('、') }}
              </p>
            </div>

            <!-- 统计 -->
            <div class="pv-stats">
              <div class="pv-stat"><b>{{ stat.total }}</b><span>数据行</span></div>
              <div class="pv-stat ok"><b>{{ stat.valid }}</b><span>可新增</span></div>
              <div class="pv-stat warn"><b>{{ stat.dups }}</b><span>重复行<template v-if="stat.existingDups">（{{ stat.existingDups }} 与词库重复）</template></span></div>
              <div class="pv-stat bad"><b>{{ stat.errors }}</b><span>字段有误</span></div>
            </div>

            <!-- 导入到哪个词典 -->
            <div class="pv-section">
              <p class="pv-section-title">导入到</p>
              <div class="row gap-10 wrap">
                <select v-model="targetDictId" class="select" style="max-width: 300px">
                  <option value="__new__">＋ 新建词典（推荐）</option>
                  <option v-for="d in dictOptions" :key="d.id" :value="d.id">已有：{{ d.name }}</option>
                </select>
                <input
                  v-if="targetDictId === '__new__'"
                  v-model="newDictName"
                  class="input"
                  style="max-width: 300px"
                  type="text"
                  placeholder="新词典名称，如：雅思阅读同义替换"
                  maxlength="40"
                />
              </div>
            </div>

            <!-- 重复词处理 -->
            <div v-if="preview.duplicates.length" class="pv-section">
              <p class="pv-section-title">发现 {{ preview.duplicates.length }} 个重复考点词，怎么处理？</p>
              <div class="action-options">
                <label v-for="act in dupActions" :key="act" class="action-opt" :class="{ active: dupAction === act }">
                  <input v-model="dupAction" type="radio" :value="act" />
                  <span>
                    <b>{{ ACTION_LABELS[act] }}重复词</b>
                    <em>{{ ACTION_DESC[act] }}</em>
                  </span>
                </label>
              </div>
              <p v-if="countsPreview" class="small result-predict">
                按当前选择，确认后将：<b class="ok">新增 {{ countsPreview.success }}</b>，覆盖 {{ countsPreview.overwritten }}，合并 {{ countsPreview.merged }}，跳过 {{ countsPreview.skipped }}，字段有误不导入 {{ countsPreview.failed }} 行。
              </p>
            </div>

            <!-- 行级预览 -->
            <div class="pv-section">
              <p class="pv-section-title">
                逐行预览
                <span class="faint tiny">
                  （显示前 {{ previewRowsShown.length }} 行，共 {{ displayRows.length }} 行<template v-if="displayRows.length > previewRowsShown.length">，其余已省略</template>）
                </span>
              </p>
              <div class="table-wrap pv-table-wrap">
                <table class="tbl pv-table">
                  <thead>
                    <tr>
                      <th>行号</th>
                      <th>状态</th>
                      <th>考点词</th>
                      <th>中文释义</th>
                      <th>高频替换词</th>
                      <th>分类 / 频率</th>
                      <th>说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="row in previewRowsShown" :key="row.rowNumber" :class="'row-' + row.kind">
                      <td class="num">{{ row.rowNumber }}</td>
                      <td>
                        <span v-if="row.kind === 'new'" class="tag tag-success">可新增</span>
                        <span v-else-if="row.kind === 'error'" class="tag tag-danger">字段有误</span>
                        <span v-else class="tag tag-warn">重复</span>
                      </td>
                      <td class="cell-word">{{ row.word }}</td>
                      <td>{{ row.meaning }}</td>
                      <td>{{ row.reps }}</td>
                      <td class="nowrap">
                        <template v-if="row.category">{{ row.category }}</template>
                        <template v-if="row.frequency"> · {{ row.frequency }}</template>
                      </td>
                      <td class="cell-problem">
                        <template v-if="row.kind === 'error'">{{ row.problems }}</template>
                        <template v-else>{{ row.dupText }}</template>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <p v-if="errorMsg" class="import-error"><AppIcon name="info" :size="15" /> {{ errorMsg }}</p>
            <p v-if="stat.errors" class="tiny faint" style="margin-top: 8px">
              字段有误的行会被跳过，不影响其它行导入；修正后可以重新上传。
            </p>
          </template>
        </div>

        <div class="modal-foot">
          <button class="btn btn-ghost" @click="emit('close')">取消</button>
          <template v-if="!preview.hasFatalError">
            <span class="grow"></span>
            <button class="btn btn-primary" :disabled="!canImport" @click="confirmImport">
              <AppIcon name="upload" :size="16" />
              {{ importing ? '正在导入…' : `确认导入（${preview.validRows.length - preview.duplicates.length} 条新增${preview.duplicates.length ? ' + 处理 ' + preview.duplicates.length + ' 条重复' : ''}）` }}
            </button>
          </template>
        </div>
      </template>

      <!-- 第三步：导入完成 -->
      <div v-else-if="step === 'done' && resultCounts" class="modal-body">
        <div class="done-box">
          <div class="done-icon"><AppIcon name="check-circle" :size="30" /></div>
          <h4>导入完成</h4>
          <p class="muted small">已导入到词典：<b>{{ importedDictName }}</b></p>
        </div>
        <div class="pv-stats" style="margin-top: 16px">
          <div class="pv-stat ok"><b>{{ resultCounts.success }}</b><span>成功新增</span></div>
          <div class="pv-stat"><b>{{ resultCounts.overwritten }}</b><span>覆盖</span></div>
          <div class="pv-stat"><b>{{ resultCounts.merged }}</b><span>合并</span></div>
          <div class="pv-stat warn"><b>{{ resultCounts.skipped }}</b><span>跳过</span></div>
          <div class="pv-stat bad"><b>{{ resultCounts.failed }}</b><span>失败（字段有误）</span></div>
        </div>
        <p v-if="resultCounts.failed" class="tiny faint" style="margin-top: 10px">
          “失败”指字段校验未通过而被跳过的行（如缺少考点词、中文释义或替换词），修正后可以重新上传。
        </p>
        <div class="modal-foot" style="padding-left: 0; padding-right: 0; margin-top: 16px">
          <button class="btn btn-outline" @click="resetPick">再导入一个文件</button>
          <span class="grow"></span>
          <button class="btn btn-primary" @click="emit('close')">完成</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sr-input {
  display: none;
}
.drop-zone {
  border: 2px dashed var(--border-strong);
  border-radius: 16px;
  padding: 34px 20px;
  text-align: center;
  cursor: pointer;
  background: var(--surface-2);
  transition: border-color 0.15s ease, background 0.15s ease, transform 0.12s ease;
}
.drop-zone:hover,
.drop-zone.over {
  border-color: var(--primary);
  background: var(--primary-soft);
}
.drop-icon {
  width: 56px;
  height: 56px;
  margin: 0 auto 10px;
  border-radius: 16px;
  background: var(--primary-soft);
  color: var(--primary);
  display: flex;
  align-items: center;
  justify-content: center;
}
.drop-title {
  font-size: 16px;
  font-weight: 700;
}
.drop-sub {
  font-size: 12.5px;
  color: var(--text-3);
  margin-top: 4px;
}
.import-error {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 12px;
  font-size: 13.5px;
  color: var(--danger);
  background: var(--danger-soft);
  padding: 9px 12px;
  border-radius: 10px;
  line-height: 1.55;
}
.import-error :deep(.app-icon) {
  margin-top: 3px;
  flex: none;
}
.tpl-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 14px;
}
.tips-box {
  margin-top: 16px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 12px 14px;
}
.tip-list {
  margin: 6px 0 0;
  padding-left: 18px;
  font-size: 13px;
  color: var(--text-2);
  line-height: 1.75;
}
.tip-list li {
  margin-bottom: 2px;
}
.tip-list code {
  font-family: var(--mono);
  background: var(--surface-3);
  padding: 1px 5px;
  border-radius: 5px;
  font-size: 12px;
}
.pv-file {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.fatal-box {
  background: var(--danger-soft);
  border: 1px solid color-mix(in srgb, var(--danger) 30%, var(--border));
  border-radius: 12px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: flex-start;
  font-size: 14px;
  line-height: 1.6;
  color: var(--text);
}
.fatal-box .bold {
  color: var(--danger);
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.pv-section {
  margin-top: 14px;
}
.pv-section-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--text-2);
  margin-bottom: 6px;
}
.map-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.map-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 2px 8px;
  font-size: 12px;
  color: var(--text-2);
}
.map-chip b {
  color: var(--text);
}
.pv-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
  gap: 8px;
  margin-top: 12px;
}
.pv-stat {
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 10px 8px;
  text-align: center;
  display: flex;
  flex-direction: column;
}
.pv-stat b {
  font-size: 21px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.pv-stat span {
  font-size: 11.5px;
  color: var(--text-3);
  line-height: 1.4;
}
.pv-stat.ok b {
  color: var(--success);
}
.pv-stat.warn b {
  color: var(--warn);
}
.pv-stat.bad b {
  color: var(--danger);
}
.action-options {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.action-opt {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 12px;
  border: 1.5px solid var(--border);
  border-radius: 10px;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}
.action-opt.active {
  border-color: var(--primary);
  background: var(--primary-soft);
}
.action-opt input {
  margin-top: 4px;
  accent-color: var(--primary);
}
.action-opt span {
  display: flex;
  flex-direction: column;
  line-height: 1.5;
}
.action-opt b {
  font-size: 13.5px;
}
.action-opt em {
  font-style: normal;
  font-size: 12.5px;
  color: var(--text-2);
}
.result-predict {
  margin-top: 8px;
  color: var(--text-2);
  background: var(--surface-2);
  padding: 8px 10px;
  border-radius: 8px;
}
.result-predict b.ok {
  color: var(--success);
}
.pv-table-wrap {
  max-height: 260px;
  overflow: auto;
}
.pv-table th {
  position: sticky;
  top: 0;
}
.pv-table td {
  font-size: 13px;
}
.pv-table .num {
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}
.cell-word {
  font-weight: 700;
}
.cell-problem {
  color: var(--text-2);
  min-width: 160px;
}
.row-error td {
  background: color-mix(in srgb, var(--danger-soft) 55%, transparent);
}
.row-error .cell-problem {
  color: var(--danger);
}
.row-dup-existing td,
.row-dup-file td {
  background: color-mix(in srgb, var(--warn-soft) 45%, transparent);
}
.nowrap {
  white-space: nowrap;
}
.done-box {
  text-align: center;
  padding: 12px 0 4px;
}
.done-icon {
  width: 60px;
  height: 60px;
  border-radius: 50%;
  background: var(--success-soft);
  color: var(--success);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 8px;
}
.done-box h4 {
  font-size: 19px;
  font-weight: 800;
}
</style>
