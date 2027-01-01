<script setup lang="ts">
/**
 * 学习报告页：只展示已保存的「完整一轮」报告。
 * 中途退出的学习存在草稿里（首页「接着上次继续学」），不会出现在这里。
 */
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import { appState, deleteRoundReport, pushToast } from '@/stores/app'
import { ROUND_STAGE_META } from '@/utils/round'
import { summarizeRound } from '@/utils/round'
import { formatDuration } from '@/utils/study'
import { downloadText, stampedName } from '@/utils/download'
import type { StudyReport } from '@/utils/roundReport'

const route = useRoute()
const router = useRouter()

const selectedId = computed(() => (typeof route.query.id === 'string' ? route.query.id : ''))
const selected = computed(() => appState.roundReports.find((r) => r.id === selectedId.value) ?? null)

const autoSaveOn = computed(() => appState.settings.autoSaveRoundReport)

function statsOf(r: StudyReport) {
  return summarizeRound(r.stages)
}

function accuracyText(r: StudyReport): string {
  const t = statsOf(r)
  return t.firstCorrect + t.firstWrong > 0 ? Math.round(t.accuracy * 100) + '%' : '—'
}

function formatDateTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function repsOf(report: StudyReport, wordId: string): string[] {
  return report.words.find((w) => w.id === wordId)?.replacements ?? []
}

function wordOf(report: StudyReport, wordId: string): string {
  return report.words.find((w) => w.id === wordId)?.word ?? wordId
}

function openReport(r: StudyReport): void {
  router.push({ path: '/reports', query: { id: r.id } })
}

function backToList(): void {
  router.push({ path: '/reports' })
}

async function removeReport(r: StudyReport): Promise<void> {
  if (!window.confirm(`删除 ${formatDateTime(r.createdAt)} 的这份学习报告？（不影响错词本和单词学习进度）`)) return
  await deleteRoundReport(r.id)
  pushToast('学习报告已删除', 'info', 1800)
  if (selectedId.value === r.id) backToList()
}

function exportOne(r: StudyReport): void {
  downloadText(
    stampedName('SynType-学习报告', 'json'),
    JSON.stringify(r, null, 2),
    'application/json;charset=utf-8',
  )
  pushToast('报告已导出为 JSON 文件', 'success', 2200)
}

function exportAll(): void {
  if (!appState.roundReports.length) return
  downloadText(
    stampedName('SynType-全部学习报告', 'json'),
    JSON.stringify(appState.roundReports, null, 2),
    'application/json;charset=utf-8',
  )
  pushToast(`已导出 ${appState.roundReports.length} 份学习报告`, 'success', 2200)
}
</script>

<template>
  <div class="page reports-page">
    <div class="page-head reports-head">
      <div>
        <h1>学习报告</h1>
        <p class="muted small">
          这里只收录<strong>完整走完一轮</strong>的学习报告。中途退出的进度保存在首页「接着上次继续学」，不算完成、也不会生成报告。
        </p>
      </div>
      <div class="reports-toolbar">
        <span class="tag" :class="autoSaveOn ? 'tag-success' : ''">
          自动保存：{{ autoSaveOn ? '已开启' : '已关闭' }}
        </span>
        <router-link to="/settings" class="btn btn-sm btn-outline">去设置修改</router-link>
        <button v-if="!selected && appState.roundReports.length" class="btn btn-sm btn-outline" @click="exportAll">
          导出全部 JSON
        </button>
      </div>
    </div>

    <!-- 完整报告详情 -->
    <section v-if="selected" class="card card-pad report-detail">
      <div class="detail-top">
        <button class="btn btn-sm btn-ghost" @click="backToList">
          <AppIcon name="arrow-left" :size="15" /> 返回报告列表
        </button>
        <div class="row gap-8 wrap">
          <button class="btn btn-sm btn-outline" @click="exportOne(selected)">
            <AppIcon name="download" :size="14" /> 导出这份 JSON
          </button>
          <button class="btn btn-sm btn-danger" @click="removeReport(selected)">删除这份报告</button>
        </div>
      </div>

      <div class="detail-title-row">
        <div>
          <h2>完整学习报告 · {{ formatDateTime(selected.createdAt) }}</h2>
          <p class="muted small">
            {{ selected.scopeLabel }} · {{ selected.stageLabels.join(' → ') }} · 复习 {{ selected.reviewRounds }} 倍
          </p>
        </div>
        <span class="tag tag-success">已完整学完 {{ selected.stages.length }} / {{ selected.stageLabels.length }} 环节</span>
      </div>

      <div class="rep-stats">
        <div class="rep-cell">
          <b>{{ selected.wordIds.length }}</b>
          <span>考点词（{{ selected.words.reduce((a, w) => a + w.replacements.length, 0) }} 个替换词）</span>
        </div>
        <div class="rep-cell">
          <b class="ok">{{ statsOf(selected).firstCorrect }}</b>
          <span>首次命中</span>
        </div>
        <div class="rep-cell">
          <b class="bad">{{ statsOf(selected).firstWrong }}</b>
          <span>未命中</span>
        </div>
        <div class="rep-cell">
          <b>{{ accuracyText(selected) }}</b>
          <span>首次正确率</span>
        </div>
        <div class="rep-cell">
          <b>{{ statsOf(selected).attempts }}</b>
          <span>总作答次数</span>
        </div>
        <div class="rep-cell">
          <b>{{ formatDuration(statsOf(selected).durationMs) }}</b>
          <span>总用时</span>
        </div>
      </div>

      <div class="table-wrap">
        <h3>各环节表现</h3>
        <table class="stage-table">
          <thead>
            <tr>
              <th>环节</th>
              <th>题目数</th>
              <th>首次命中</th>
              <th>未命中</th>
              <th>跳过</th>
              <th>作答次数</th>
              <th>用时</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, i) in selected.stages" :key="(row.label ?? row.stage) + '-' + i">
              <td><b>{{ row.label || ROUND_STAGE_META[row.stage].name }}</b></td>
              <td>{{ row.total }}</td>
              <td class="ok">{{ row.firstCorrect }}</td>
              <td class="bad">{{ row.firstWrong }}</td>
              <td>{{ row.skipped }}</td>
              <td>{{ row.attempts }}</td>
              <td>{{ formatDuration(row.durationMs) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="report-words-block">
        <h3>本轮没写对过的考点词（{{ selected.wrongWordIds.length }} 个）</h3>
        <div v-if="selected.wrongWordIds.length" class="wrong-grid">
          <div v-for="id in selected.wrongWordIds" :key="id" class="wrong-item">
            <b>{{ wordOf(selected, id) }}</b>
            <span>{{ repsOf(selected, id).join(' / ') }}</span>
          </div>
        </div>
        <p v-else class="muted small">本轮每一个替换词都写对过，没有新增错词。</p>
      </div>

      <details class="all-words-details">
        <summary>查看本轮全部 {{ selected.words.length }} 个考点词与替换词快照</summary>
        <div class="wrong-grid all-grid">
          <div v-for="w in selected.words" :key="w.id" class="wrong-item">
            <b>{{ w.word }} <span class="meaning">{{ w.meaning }}</span></b>
            <span>{{ w.replacements.join(' / ') }}</span>
          </div>
        </div>
      </details>
    </section>

    <!-- 报告列表 -->
    <template v-else>
      <div v-if="selectedId && !selected" class="card card-pad empty-missing">
        <p>没有找到这份报告（可能已被删除，或当时未保存）。</p>
        <button class="btn btn-outline" @click="backToList">查看全部报告</button>
      </div>

      <div v-if="appState.roundReports.length" class="report-list">
        <article v-for="r in appState.roundReports" :key="r.id" class="card card-pad report-item">
          <div class="ri-main">
            <div class="ri-topline">
              <h2>{{ formatDateTime(r.createdAt) }}</h2>
              <span class="tag tag-primary">{{ r.stages.length }} 个环节全部完成</span>
            </div>
            <p class="ri-scope">{{ r.scopeLabel }}</p>
            <p class="ri-flow faint small">{{ r.stageLabels.join(' → ') }}</p>
            <div class="ri-stats">
              <span>{{ r.wordIds.length }} 个考点词</span>
              <span>复习 {{ r.reviewRounds }} 倍</span>
              <span>首次正确率 <b>{{ accuracyText(r) }}</b></span>
              <span>未命中 {{ statsOf(r).firstWrong }} 题</span>
              <span>用时 {{ formatDuration(statsOf(r).durationMs) }}</span>
            </div>
          </div>
          <div class="ri-actions">
            <button class="btn btn-primary view-report-btn" @click="openReport(r)">查看完整报告</button>
            <button class="btn btn-ghost btn-sm" @click="removeReport(r)">删除</button>
          </div>
        </article>
      </div>

      <section v-else class="card card-pad">
        <div class="empty">
          <div class="empty-icon"><AppIcon name="list" :size="34" /></div>
          <h3>还没有保存的学习报告</h3>
          <p>
            完整学完一轮（跟写、默写、听写和你选的复习遍数都走完）后，报告才会生成；开启「自动保存学习报告」时会自动放进这里。
          </p>
          <div class="row gap-10 wrap" style="justify-content: center; margin-top: 14px">
            <router-link to="/" class="btn btn-primary">去首页开始学习</router-link>
            <router-link to="/settings" class="btn btn-outline">检查自动保存设置</router-link>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.reports-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.reports-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.reports-toolbar .tag-success {
  font-weight: 600;
}
.row {
  display: flex;
  align-items: center;
}
.gap-8 {
  gap: 8px;
}
.wrap {
  flex-wrap: wrap;
}
.report-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.report-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
}
.ri-main {
  flex: 1;
  min-width: 0;
}
.ri-topline {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 6px;
}
.ri-topline h2 {
  margin: 0;
  font-size: 17px;
}
.ri-scope {
  margin: 0 0 4px;
  font-size: 14px;
  color: var(--text);
  font-weight: 600;
}
.ri-flow {
  margin: 0 0 10px;
}
.ri-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  font-size: 13px;
  color: var(--text-2);
}
.ri-actions {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  flex: none;
}
.detail-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 16px;
}
.detail-title-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 12px;
}
.detail-title-row h2 {
  margin: 0 0 6px;
  font-size: 20px;
}
.rep-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 10px;
  margin: 18px 0;
}
.rep-cell {
  background: var(--surface-2);
  border-radius: 12px;
  padding: 12px 10px;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.rep-cell b {
  font-size: 21px;
}
.rep-cell span {
  font-size: 12px;
  color: var(--text-3);
}
.ok {
  color: var(--success, #15803d);
}
.bad {
  color: var(--danger);
}
.table-wrap {
  overflow-x: auto;
}
h3 {
  font-size: 15px;
  margin: 18px 0 10px;
}
.stage-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13.5px;
}
.stage-table th,
.stage-table td {
  text-align: left;
  padding: 9px 10px;
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}
.stage-table th {
  color: var(--text-3);
  font-weight: 600;
  background: var(--surface-2);
}
.wrong-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
  gap: 10px;
}
.wrong-item {
  background: var(--surface-2);
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
}
.wrong-item b {
  font-size: 14px;
}
.wrong-item .meaning {
  font-weight: 400;
  color: var(--text-3);
  font-size: 12px;
  margin-left: 6px;
}
.wrong-item > span {
  color: var(--text-2);
}
.all-words-details {
  margin-top: 18px;
  border-top: 1px solid var(--border);
  padding-top: 12px;
}
.all-words-details summary {
  cursor: pointer;
  font-size: 14px;
  color: var(--text-2);
  font-weight: 600;
}
.all-grid {
  margin-top: 10px;
}
.empty-missing {
  margin-bottom: 16px;
}
@media (max-width: 720px) {
  .report-item {
    flex-direction: column;
    align-items: stretch;
  }
  .ri-actions {
    flex-direction: row;
  }
  .ri-actions .view-report-btn {
    flex: 1;
  }
}
</style>
