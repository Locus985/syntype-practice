<script setup lang="ts">
/**
 * 词库页：浏览 / 搜索 / 筛选词条，增删改，词典管理，导入、导出、模板下载。
 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import ImportDialog from '@/components/ImportDialog.vue'
import {
  appState,
  createDict,
  createWord,
  deleteDictAndWords,
  deleteWordById,
  dictMap,
  pushToast,
  renameDict,
  resetDemoDict,
  updateWordFields,
} from '@/stores/app'
import { CATEGORIES, FREQUENCIES, type Frequency, type WordEntry } from '@/types'
import { validateManualWord, type ManualWordInput } from '@/utils/importer'
import { aoaToXlsxBlob, buildTemplateXlsxBlob, wordsToAoa, wordsToCsvText, wordsToJsonText } from '@/utils/exporter'
import { downloadBlob, downloadText, stampedName } from '@/utils/download'
import { normalizeAnswer } from '@/utils/text'

const route = useRoute()
const router = useRouter()

// ---------------- 筛选与分页 ----------------
const dictId = ref('')
const search = ref('')
const category = ref('')
const frequency = ref('')
const status = ref<'all' | 'new' | 'learned' | 'wrong' | 'favorite' | 'mastered'>('all')
const page = ref(1)
const PAGE_SIZE = 30

const statusOptions = [
  { value: 'all', label: '全部状态' },
  { value: 'new', label: '未学' },
  { value: 'learned', label: '已学' },
  { value: 'wrong', label: '错词本' },
  { value: 'favorite', label: '已收藏' },
  { value: 'mastered', label: '已掌握' },
]

const dictCounts = computed(() => {
  const map: Record<string, number> = {}
  for (const w of appState.words) map[w.dictId] = (map[w.dictId] ?? 0) + 1
  return map
})

const activeDict = computed(() => (dictId.value ? dictMap.value.get(dictId.value) ?? null : null))

const filtered = computed(() => {
  const kw = search.value.trim().toLowerCase()
  return appState.words.filter((w) => {
    if (dictId.value && w.dictId !== dictId.value) return false
    if (category.value && w.category !== category.value) return false
    if (frequency.value && w.frequency !== frequency.value) return false
    const p = appState.progress[w.id]
    switch (status.value) {
      case 'new':
        if (p && p.seen > 0) return false
        break
      case 'learned':
        if (!p || p.seen === 0) return false
        break
      case 'wrong':
        if (!p?.wrongBook) return false
        break
      case 'favorite':
        if (!p?.favorite) return false
        break
      case 'mastered':
        if (!p?.mastered) return false
        break
    }
    if (kw) {
      const hay = [w.word, w.meaning, ...w.replacements, ...w.accepted, w.example, w.exampleZh, w.source, w.note]
        .join(' ')
        .toLowerCase()
      if (!hay.includes(kw)) return false
    }
    return true
  })
})

const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / PAGE_SIZE)))
const pagedWords = computed(() => filtered.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE))

watch([dictId, search, category, frequency, status], () => {
  page.value = 1
})
watch(pageCount, (n) => {
  if (page.value > n) page.value = n
})

const hasFilter = computed(
  () => !!dictId.value || !!search.value.trim() || !!category.value || !!frequency.value || status.value !== 'all',
)

function clearFilters() {
  dictId.value = ''
  search.value = ''
  category.value = ''
  frequency.value = ''
  status.value = 'all'
}

function wordTags(w: WordEntry): { text: string; cls: string }[] {
  const p = appState.progress[w.id]
  const tags: { text: string; cls: string }[] = []
  if (!p || p.seen === 0) {
    tags.push({ text: '未学', cls: '' })
    return tags
  }
  if (p.mastered) tags.push({ text: '已掌握', cls: 'tag-success' })
  if (p.wrongBook) tags.push({ text: '错词本', cls: 'tag-danger' })
  if (p.favorite) tags.push({ text: '已收藏', cls: 'tag-warn' })
  if (!p.mastered) tags.push({ text: `对${p.correct} 错${p.wrong}`, cls: '' })
  return tags
}

// ---------------- 导入 ----------------
const showImport = ref(false)

function templateXlsx() {
  downloadBlob('SynType-词典导入模板.xlsx', buildTemplateXlsxBlob())
}

// ---------------- 导出 ----------------
function exportBaseName(): string {
  const d = activeDict.value
  return d ? d.name : 'SynType-词库'
}

function exportXlsx() {
  if (!filtered.value.length) return
  downloadBlob(stampedName(exportBaseName(), 'xlsx'), aoaToXlsxBlob(wordsToAoa(filtered.value), '词条'))
  pushToast(`已导出 ${filtered.value.length} 条到 Excel`, 'success')
}

function exportCsv() {
  if (!filtered.value.length) return
  downloadText(stampedName(exportBaseName(), 'csv'), wordsToCsvText(filtered.value), 'text/csv;charset=utf-8')
  pushToast(`已导出 ${filtered.value.length} 条到 CSV`, 'success')
}

function exportJson() {
  if (!filtered.value.length) return
  const text = wordsToJsonText(filtered.value, activeDict.value?.name ?? 'SynType 词库（当前筛选）')
  downloadText(stampedName(exportBaseName(), 'json'), text, 'application/json;charset=utf-8')
  pushToast(`已导出 ${filtered.value.length} 条到 JSON`, 'success')
}

// ---------------- 词典管理 ----------------
async function renameActiveDict() {
  const d = activeDict.value
  if (!d) return
  const name = window.prompt('输入新的词典名称：', d.name)
  if (name === null) return
  if (!name.trim()) {
    pushToast('词典名称不能为空', 'info')
    return
  }
  await renameDict(d.id, name.trim().slice(0, 40))
  pushToast('词典已重命名', 'success')
}

async function deleteActiveDict() {
  const d = activeDict.value
  if (!d) return
  if (d.builtin) {
    pushToast('演示词典不能删除，可以使用“重置演示数据”。', 'info')
    return
  }
  const count = dictCounts.value[d.id] ?? 0
  if (!window.confirm(`删除词典“${d.name}”以及里面的 ${count} 个词条？\n这些词的学习记录也会一起删除，且无法恢复。`)) return
  const ok = await deleteDictAndWords(d.id)
  if (ok) {
    dictId.value = ''
    pushToast('词典已删除', 'info')
  }
}

async function doResetDemo() {
  if (!window.confirm('把“演示词典”恢复成初始的示例词条？\n你在演示词典里新增、修改或删除的词会被覆盖（学习记录保留）。')) return
  await resetDemoDict()
}

// ---------------- 新增 / 编辑 ----------------
interface EditForm extends ManualWordInput {}
const showEdit = ref(false)
const editingId = ref<string | null>(null)
const formDictId = ref('')
const editErrors = reactive<Record<string, string>>({})
const form = reactive<EditForm>({
  word: '',
  meaning: '',
  replacementsText: '',
  category: '阅读与听力',
  frequency: '',
  example: '',
  exampleZh: '',
  exampleReplaced: '',
  source: '',
  note: '',
  phonetic: '',
})

function clearEditErrors() {
  for (const k of Object.keys(editErrors)) delete editErrors[k]
}

function resetForm() {
  form.word = ''
  form.meaning = ''
  form.replacementsText = ''
  form.category = '阅读与听力'
  form.frequency = ''
  form.example = ''
  form.exampleZh = ''
  form.exampleReplaced = ''
  form.source = ''
  form.note = ''
  form.phonetic = ''
  clearEditErrors()
}

function openCreate() {
  editingId.value = null
  resetForm()
  formDictId.value = dictId.value || appState.dicts[0]?.id || ''
  showEdit.value = true
}

function openEdit(w: WordEntry) {
  editingId.value = w.id
  clearEditErrors()
  form.word = w.word
  form.meaning = w.meaning
  form.replacementsText = w.replacements.join(' | ')
  form.category = w.category
  form.frequency = w.frequency
  form.example = w.example
  form.exampleZh = w.exampleZh
  form.exampleReplaced = w.exampleReplaced
  form.source = w.source
  form.note = w.note
  form.phonetic = w.phonetic ?? ''
  formDictId.value = w.dictId
  showEdit.value = true
}

async function saveEdit() {
  clearEditErrors()
  const result = validateManualWord({ ...form })
  if (!result.fields) {
    Object.assign(editErrors, result.errors)
    return
  }
  const fields = result.fields

  // 同词典 / 全词库查重（不区分大小写、忽略多余空格）
  const key = normalizeAnswer(fields.word)
  const dup = appState.words.find((w) => w.id !== editingId.value && normalizeAnswer(w.word) === key)
  if (dup) {
    editErrors.word = `词库中已存在考点词“${dup.word}”（${dictMap.value.get(dup.dictId)?.name ?? '未知词典'}），请直接编辑已有词条，避免重复。`
    return
  }

  try {
    if (editingId.value) {
      await updateWordFields(editingId.value, {
        word: fields.word,
        meaning: fields.meaning,
        replacements: fields.replacements,
        category: fields.category,
        frequency: fields.frequency,
        example: fields.example,
        exampleZh: fields.exampleZh,
        exampleReplaced: fields.exampleReplaced,
        source: fields.source,
        note: fields.note,
        phonetic: fields.phonetic,
      })
      pushToast('词条已更新', 'success')
    } else {
      let targetDict = formDictId.value
      if (!targetDict || !dictMap.value.has(targetDict)) {
        const dict = await createDict('我的词库', '手动创建')
        targetDict = dict.id
      }
      await createWord({
        dictId: targetDict,
        word: fields.word,
        meaning: fields.meaning,
        replacements: fields.replacements,
        category: fields.category,
        frequency: fields.frequency,
        example: fields.example,
        exampleZh: fields.exampleZh,
        exampleReplaced: fields.exampleReplaced,
        source: fields.source,
        note: fields.note,
        phonetic: fields.phonetic,
      })
      pushToast('词条已添加', 'success')
    }
    showEdit.value = false
  } catch (e) {
    pushToast('保存失败：' + (e instanceof Error ? e.message : String(e)), 'error')
  }
}

async function removeWord(w: WordEntry) {
  if (!window.confirm(`删除词条“${w.word}”？\n它的学习记录（错词本、收藏、掌握状态）也会一起删除。`)) return
  await deleteWordById(w.id)
  pushToast('已删除词条', 'info')
}

function onImported() {
  // 导入完成后如果当前筛选了别的词典，导入的新词可能看不到：不强制切换，交给提示
  pushToast('词库已更新', 'success')
}

onMounted(() => {
  const q = route.query
  if (typeof q.dict === 'string' && q.dict) dictId.value = q.dict
  if (q.import) {
    showImport.value = true
    const rest = { ...q }
    delete rest.import
    router.replace({ path: '/words', query: rest })
  }
})
</script>

<template>
  <div class="page words-page">
    <div class="page-head">
      <div>
        <h1>词库</h1>
        <p class="muted small">
          共 {{ appState.words.length }} 个词条 · {{ appState.dicts.length }} 个词典 · 数据保存在本机浏览器
        </p>
      </div>
      <div class="head-actions">
        <button class="btn btn-outline" @click="templateXlsx">
          <AppIcon name="download" :size="16" /> 下载模板
        </button>
        <button class="btn btn-outline" @click="openCreate">
          <AppIcon name="plus" :size="16" /> 新增词条
        </button>
        <button class="btn btn-primary" @click="showImport = true">
          <AppIcon name="upload" :size="16" /> 导入词库
        </button>
      </div>
    </div>

    <!-- 词典切换 -->
    <div class="dict-chips">
      <button class="dict-chip" :class="{ active: !dictId }" @click="dictId = ''">
        全部词典 <span>{{ appState.words.length }}</span>
      </button>
      <button
        v-for="d in appState.dicts"
        :key="d.id"
        class="dict-chip"
        :class="{ active: dictId === d.id }"
        @click="dictId = d.id"
      >
        {{ d.name }} <span>{{ dictCounts[d.id] ?? 0 }}</span>
      </button>
    </div>

    <!-- 当前词典信息与管理 -->
    <div v-if="activeDict" class="dict-bar card">
      <span class="dict-mark"><AppIcon name="folder" :size="17" /></span>
      <div class="dict-info">
        <b>{{ activeDict.name }}</b>
        <span class="faint small">{{ activeDict.description || '（没有描述）' }} · {{ dictCounts[activeDict.id] ?? 0 }} 词</span>
      </div>
      <button class="btn btn-sm btn-ghost" @click="renameActiveDict"><AppIcon name="edit" :size="14" /> 重命名</button>
      <button v-if="activeDict.builtin" class="btn btn-sm btn-ghost" @click="doResetDemo">
        <AppIcon name="refresh" :size="14" /> 重置演示数据
      </button>
      <button v-else class="btn btn-sm btn-ghost danger-text" @click="deleteActiveDict">
        <AppIcon name="trash" :size="14" /> 删除词典
      </button>
    </div>

    <!-- 搜索与筛选 -->
    <div class="filter-bar">
      <div class="search-box">
        <AppIcon name="search" :size="16" />
        <input v-model="search" class="search-input" type="search" placeholder="搜索考点词、释义、替换词、例句、备注…" />
      </div>
      <select v-model="category" class="select filter-select">
        <option value="">全部分类</option>
        <option v-for="c in CATEGORIES" :key="c" :value="c">{{ c }}</option>
      </select>
      <select v-model="frequency" class="select filter-select">
        <option value="">全部频率</option>
        <option v-for="f in FREQUENCIES.filter(Boolean)" :key="f" :value="f">{{ f }}</option>
      </select>
      <select v-model="status" class="select filter-select">
        <option v-for="s in statusOptions" :key="s.value" :value="s.value">{{ s.label }}</option>
      </select>
    </div>

    <div class="result-bar">
      <span class="small muted">
        共找到 <b>{{ filtered.length }}</b> 个词条
        <template v-if="filtered.length"> · 第 {{ page }} / {{ pageCount }} 页</template>
        <button v-if="hasFilter" class="link-btn" @click="clearFilters">清除筛选</button>
      </span>
      <span class="export-group">
        <span class="small faint">导出当前结果：</span>
        <button class="btn btn-sm btn-outline" :disabled="!filtered.length" @click="exportXlsx">
          <AppIcon name="download" :size="13" /> Excel
        </button>
        <button class="btn btn-sm btn-outline" :disabled="!filtered.length" @click="exportCsv">
          <AppIcon name="download" :size="13" /> CSV
        </button>
        <button class="btn btn-sm btn-outline" :disabled="!filtered.length" @click="exportJson">
          <AppIcon name="download" :size="13" /> JSON
        </button>
      </span>
    </div>

    <!-- 词条表 -->
    <div v-if="filtered.length" class="table-wrap words-table-wrap">
      <table class="tbl words-table">
        <thead>
          <tr>
            <th>考点词</th>
            <th>中文释义</th>
            <th>高频替换词</th>
            <th>分类 / 频率</th>
            <th>学习状态</th>
            <th class="col-actions">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="w in pagedWords" :key="w.id">
            <td>
              <div class="w-word">{{ w.word }}</div>
              <div v-if="w.phonetic" class="tiny faint">{{ w.phonetic }}</div>
              <div v-if="w.accepted.length" class="tiny faint" :title="w.accepted.join(' / ')">
                +{{ w.accepted.length }} 个可接受答案
              </div>
            </td>
            <td class="w-meaning">{{ w.meaning }}</td>
            <td>
              <div class="w-reps">
                <span v-for="r in w.replacements" :key="r" class="tag tag-primary">{{ r }}</span>
              </div>
              <div v-if="w.example" class="tiny faint w-example" :title="w.example">{{ w.example }}</div>
            </td>
            <td class="nowrap">
              <div class="w-cat">{{ w.category }}</div>
              <div v-if="w.frequency" class="tiny faint">{{ w.frequency }}</div>
            </td>
            <td>
              <div class="w-tags">
                <span v-for="t in wordTags(w)" :key="t.text" class="tag" :class="t.cls">{{ t.text }}</span>
              </div>
            </td>
            <td class="col-actions">
              <div class="row-actions">
                <button class="icon-btn" title="编辑" @click="openEdit(w)">
                  <AppIcon name="edit" :size="16" />
                </button>
                <button class="icon-btn danger-hover" title="删除" @click="removeWord(w)">
                  <AppIcon name="trash" :size="16" />
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-else class="card card-pad">
      <div class="empty">
        <div class="empty-icon"><AppIcon name="search" :size="34" /></div>
        <h3>{{ appState.words.length ? '没有符合条件的词条' : '词库还是空的' }}</h3>
        <p v-if="appState.words.length">换个关键词，或者清除筛选条件再看看。</p>
        <p v-else>导入 Excel / CSV / JSON 词表，或手动新增词条。</p>
        <div class="row gap-10 wrap" style="justify-content: center; margin-top: 14px">
          <button v-if="hasFilter" class="btn btn-outline" @click="clearFilters">清除筛选</button>
          <button class="btn btn-primary" @click="showImport = true"><AppIcon name="upload" :size="15" /> 导入词库</button>
          <button class="btn btn-outline" @click="openCreate"><AppIcon name="plus" :size="15" /> 新增词条</button>
        </div>
      </div>
    </div>

    <!-- 分页 -->
    <div v-if="pageCount > 1" class="pager">
      <button class="btn btn-sm btn-outline" :disabled="page <= 1" @click="page--">
        <AppIcon name="chevron-left" :size="15" /> 上一页
      </button>
      <span class="small muted">第 {{ page }} / {{ pageCount }} 页 · 每页 {{ PAGE_SIZE }} 条</span>
      <button class="btn btn-sm btn-outline" :disabled="page >= pageCount" @click="page++">
        下一页 <AppIcon name="chevron-right" :size="15" />
      </button>
    </div>

    <!-- 新增 / 编辑弹窗 -->
    <div v-if="showEdit" class="modal-mask" @click.self="showEdit = false">
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-head">
          <h3>{{ editingId ? '编辑词条' : '新增词条' }}</h3>
          <button class="icon-btn" title="关闭" @click="showEdit = false"><AppIcon name="x" :size="18" /></button>
        </div>
        <div class="modal-body">
          <div class="form-grid">
            <div class="field span2">
              <label>考点词<span class="req">*</span></label>
              <input v-model="form.word" class="input" type="text" placeholder="如 relieve" maxlength="80" />
              <span v-if="editErrors.word" class="err">{{ editErrors.word }}</span>
            </div>
            <div class="field span2">
              <label>中文释义<span class="req">*</span></label>
              <input v-model="form.meaning" class="input" type="text" placeholder="如 v. 缓解；减轻" maxlength="120" />
              <span v-if="editErrors.meaning" class="err">{{ editErrors.meaning }}</span>
            </div>
            <div class="field span2">
              <label>高频替换词<span class="req">*</span></label>
              <input
                v-model="form.replacementsText"
                class="input mono"
                type="text"
                placeholder="ease | alleviate | reduce"
                maxlength="300"
              />
              <span class="hint">多个替换词用英文竖线 | 分隔；短语也可以，如 due to | owing to</span>
              <span v-if="editErrors.replacements" class="err">{{ editErrors.replacements }}</span>
            </div>
            <div class="field">
              <label>分类</label>
              <select v-model="form.category" class="select">
                <option v-for="c in CATEGORIES" :key="c" :value="c">{{ c }}</option>
              </select>
            </div>
            <div class="field">
              <label>频率</label>
              <select v-model="form.frequency" class="select">
                <option value="">（不填）</option>
                <option v-for="f in FREQUENCIES.filter(Boolean)" :key="f" :value="f">{{ f }}</option>
              </select>
              <span v-if="editErrors.frequency" class="err">{{ editErrors.frequency }}</span>
            </div>
            <div class="field">
              <label>音标（选填）</label>
              <input v-model="form.phonetic" class="input" type="text" placeholder="/rɪˈliːv/" maxlength="60" />
            </div>
            <div class="field">
              <label>来源（选填）</label>
              <input v-model="form.source" class="input" type="text" placeholder="无法核实请留空" maxlength="120" />
            </div>
            <div class="field span2">
              <label>英文例句（选填）</label>
              <textarea v-model="form.example" class="textarea" placeholder="含考点词的英文原句" />
            </div>
            <div class="field span2">
              <label>例句中文翻译（选填）</label>
              <textarea v-model="form.exampleZh" class="textarea" placeholder="例句的中文翻译" />
            </div>
            <div class="field span2">
              <label>替换后例句（选填）</label>
              <textarea v-model="form.exampleReplaced" class="textarea" placeholder="把考点词换成替换词后的句子" />
            </div>
            <div class="field span2">
              <label>备注（选填）</label>
              <input v-model="form.note" class="input" type="text" placeholder="其他说明" maxlength="200" />
            </div>
            <div v-if="!editingId && appState.dicts.length" class="field span2">
              <label>所属词典</label>
              <select v-model="formDictId" class="select">
                <option v-for="d in appState.dicts" :key="d.id" :value="d.id">{{ d.name }}</option>
              </select>
            </div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="btn btn-ghost" @click="showEdit = false">取消</button>
          <button class="btn btn-primary" @click="saveEdit">{{ editingId ? '保存修改' : '添加词条' }}</button>
        </div>
      </div>
    </div>

    <ImportDialog v-if="showImport" @close="showImport = false" @imported="onImported" />
  </div>
</template>

<style scoped>
.words-page {
  max-width: 1080px;
}
.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}
.page-head h1 {
  font-size: 24px;
  font-weight: 800;
  letter-spacing: -0.01em;
  margin-bottom: 2px;
}
.head-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.dict-chips {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.dict-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-2);
  font-weight: 600;
  font-size: 13.5px;
  transition: all 0.15s ease;
}
.dict-chip span {
  font-size: 11.5px;
  background: var(--surface-3);
  color: var(--text-3);
  border-radius: 999px;
  padding: 0 7px;
  font-weight: 700;
}
.dict-chip:hover {
  border-color: var(--primary);
  color: var(--primary);
}
.dict-chip.active {
  background: var(--primary);
  border-color: var(--primary);
  color: var(--on-primary);
}
.dict-chip.active span {
  background: rgba(255, 255, 255, 0.22);
  color: inherit;
}
.dict-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 14px;
  margin-bottom: 14px;
  border-radius: 12px;
  background: var(--surface-2);
}
.dict-mark {
  display: inline-flex;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: var(--primary-soft);
  color: var(--primary);
  align-items: center;
  justify-content: center;
  flex: none;
}
.dict-info {
  display: flex;
  flex-direction: column;
  line-height: 1.4;
  flex: 1;
  min-width: 180px;
}
.danger-text {
  color: var(--danger);
}
.danger-text:hover {
  background: var(--danger-soft);
}
.filter-bar {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.search-box {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 220px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  color: var(--text-3);
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
  height: 38px;
}
.search-box:focus-within {
  border-color: var(--primary);
  box-shadow: 0 0 0 3px var(--primary-soft);
}
.search-input {
  flex: 1;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text);
  font-size: 14px;
  height: 100%;
}
.search-input::placeholder {
  color: var(--text-3);
}
.filter-select {
  width: auto;
  min-width: 118px;
  height: 38px;
  padding-top: 0;
  padding-bottom: 0;
}
.result-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.link-btn {
  border: none;
  background: transparent;
  color: var(--primary);
  font-weight: 600;
  font-size: 12.5px;
  padding: 0 4px;
  cursor: pointer;
}
.link-btn:hover {
  text-decoration: underline;
}
.export-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.words-table-wrap {
  overflow-x: auto;
}
.words-table {
  min-width: 820px;
}
.w-word {
  font-weight: 800;
  font-size: 14.5px;
}
.w-meaning {
  max-width: 220px;
  color: var(--text-2);
}
.w-reps {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.w-reps .tag {
  font-weight: 600;
}
.w-example {
  margin-top: 4px;
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.w-cat {
  font-weight: 600;
  font-size: 13px;
}
.w-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  max-width: 150px;
}
.col-actions {
  width: 84px;
  text-align: right;
}
.row-actions {
  display: inline-flex;
  gap: 2px;
  justify-content: flex-end;
}
.danger-hover:hover {
  color: var(--danger);
  background: var(--danger-soft);
}
.pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-top: 16px;
  flex-wrap: wrap;
}
.nowrap {
  white-space: nowrap;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 14px;
}
.span2 {
  grid-column: span 2;
}
.mono {
  font-family: var(--mono);
  font-size: 13.5px;
}
@media (max-width: 720px) {
  .form-grid {
    grid-template-columns: 1fr;
  }
  .span2 {
    grid-column: span 1;
  }
  .head-actions {
    width: 100%;
  }
  .head-actions .btn {
    flex: 1;
  }
}
</style>
