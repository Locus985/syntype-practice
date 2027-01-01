<script setup lang="ts">
/**
 * 错词本页：错词本 / 收藏 / 已掌握 三个列表 + 学习统计。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import {
  appState,
  progressOf,
  pushToast,
  removeFromWrongBook,
  setWordMastered,
  summary,
  toggleFavorite,
} from '@/stores/app'
import type { WordEntry } from '@/types'
import { dateKey, describeNextReview, formatDuration } from '@/utils/study'

const route = useRoute()
const router = useRouter()

type Tab = 'wrong' | 'favorite' | 'mastered'
const tabs: { key: Tab; label: string; icon: string }[] = [
  { key: 'wrong', label: '错词本', icon: 'flag' },
  { key: 'favorite', label: '收藏', icon: 'star' },
  { key: 'mastered', label: '已掌握', icon: 'cap' },
]
const tab = ref<Tab>('wrong')

function readTab() {
  const t = String(route.query.tab || 'wrong')
  tab.value = t === 'favorite' || t === 'mastered' ? t : 'wrong'
}
readTab()
watch(
  () => route.query.tab,
  () => readTab(),
)

function setTab(t: Tab) {
  tab.value = t
  router.replace({ path: '/notebook', query: { tab: t } })
}

const lists = computed<Record<Tab, WordEntry[]>>(() => {
  const wrong: WordEntry[] = []
  const favorite: WordEntry[] = []
  const mastered: WordEntry[] = []
  for (const w of appState.words) {
    const p = appState.progress[w.id]
    if (!p) continue
    if (p.wrongBook) wrong.push(w)
    if (p.favorite) favorite.push(w)
    if (p.mastered) mastered.push(w)
  }
  // 错词按“最该复习的排前面”（下次复习时间越早越靠前）
  wrong.sort((a, b) => (appState.progress[a.id]?.nextReviewAt ?? 0) - (appState.progress[b.id]?.nextReviewAt ?? 0))
  return { wrong, favorite, mastered }
})

const currentList = computed(() => lists.value[tab.value])

const canPractice = computed(() => tab.value !== 'mastered' && currentList.value.length > 0)

function practiceList() {
  if (!canPractice.value) return
  const ids = currentList.value.map((w) => w.id)
  router.push({ path: '/practice', query: { mode: 'selftest', plan: 'smart', ids: ids.join(',') } })
}

function practiceSingle(w: WordEntry) {
  router.push({ path: '/practice', query: { mode: 'selftest', plan: 'free', ids: w.id } })
}

async function onRemoveWrong(w: WordEntry) {
  await removeFromWrongBook(w.id)
  pushToast('已移出错词本', 'info', 1500)
}

async function onMaster(w: WordEntry) {
  await setWordMastered(w.id, true)
  pushToast(`“${w.word}”已标记为已掌握`, 'success', 1600)
}

async function onUnmaster(w: WordEntry) {
  await setWordMastered(w.id, false)
  pushToast(`“${w.word}”已取消已掌握，之后的练习会重新安排它`, 'info', 2200)
}

async function onToggleFav(w: WordEntry) {
  const now = await toggleFavorite(w.id)
  pushToast(now ? '已加入收藏' : '已取消收藏', 'info', 1400)
}

function reviewText(w: WordEntry): string {
  const p = progressOf(w.id)
  return `答对 ${p.correct} · 答错 ${p.wrong} · 下次复习：${describeNextReview(p.nextReviewAt)}`
}

const emptyText = computed(() => {
  if (tab.value === 'wrong') return { t: '错词本是空的', d: '练习中答错或未命中的词会自动出现在这里，并按记忆节奏安排重练。' }
  if (tab.value === 'favorite') return { t: '还没有收藏的词', d: '练习时按 F 键或点卡片右上角的星标，把想反复看的词收进来。' }
  return { t: '还没有标记为已掌握的词', d: '练习时按 ` 键或点卡片右上角的学士帽，已经掌握的词之后的练习会跳过。' }
})

// 近 14 天
const days14 = computed(() => {
  const out: { key: string; label: string; count: number; correct: number }[] = []
  const base = new Date()
  for (let i = 13; i >= 0; i--) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i)
    const key = dateKey(d)
    const s = appState.dailyStats[key]
    out.push({ key, label: `${d.getMonth() + 1}/${d.getDate()}`, count: s?.answered ?? 0, correct: s?.correct ?? 0 })
  }
  return out
})
const days14Max = computed(() => Math.max(1, ...days14.value.map((d) => d.count)))

const totals = computed(() => {
  let duration = 0
  let weightedAcc = ''
  for (const s of Object.values(appState.dailyStats)) duration += s.durationMs
  const acc = summary.value.totalSeen ? Math.round(summary.value.accuracy * 100) + '%' : '—'
  weightedAcc = acc
  return { duration, accuracy: weightedAcc, activeDays: Object.values(appState.dailyStats).filter((s) => s.answered > 0).length }
})
</script>

<template>
  <div class="page notebook-page">
    <div class="page-head">
      <div>
        <h1>错词本</h1>
        <p class="muted small">答错的词自动进入错词本；连续答对 2 次后自动移出，也可以手动移出或标记已掌握。</p>
      </div>
    </div>

    <!-- Tabs -->
    <div class="tabs">
      <button v-for="t in tabs" :key="t.key" class="tab-btn" :class="{ active: tab === t.key }" @click="setTab(t.key)">
        <AppIcon :name="t.icon" :size="16" />
        {{ t.label }}
        <span class="tab-count">{{ lists[t.key].length }}</span>
      </button>
      <span class="grow"></span>
      <button v-if="canPractice" class="btn btn-primary" @click="practiceList">
        <AppIcon name="target" :size="16" /> 自测这 {{ currentList.length }} 个词
      </button>
    </div>

    <!-- 列表 -->
    <div v-if="currentList.length" class="nb-list">
      <div v-for="w in currentList" :key="w.id" class="nb-item card">
        <div class="nb-main">
          <div class="nb-word-row">
            <span class="nb-word">{{ w.word }}</span>
            <span class="nb-meaning">{{ w.meaning }}</span>
            <span v-if="w.frequency" class="tag">{{ w.frequency }}</span>
            <span class="tag">{{ w.category }}</span>
          </div>
          <div class="nb-reps">
            <span v-for="r in w.replacements" :key="r" class="chip">{{ r }}</span>
          </div>
          <p class="tiny faint nb-meta">
            {{ reviewText(w) }}
            <template v-if="w.accepted.length"> · 可接受答案 {{ w.accepted.length }} 个</template>
            <template v-if="appState.progress[w.id]?.lastResult">
              · 最近一次：{{ appState.progress[w.id]?.lastResult === 'correct' ? '答对' : '答错' }}
            </template>
          </p>
        </div>
        <div class="nb-actions">
          <button class="btn btn-sm btn-outline" title="用自测模式练这一个词" @click="practiceSingle(w)">
            <AppIcon name="target" :size="14" /> 练这个词
          </button>
          <template v-if="tab === 'wrong'">
            <button class="btn btn-sm btn-ghost" @click="onRemoveWrong(w)">
              <AppIcon name="x" :size="14" /> 移出错词本
            </button>
            <button class="btn btn-sm btn-ghost" @click="onMaster(w)">
              <AppIcon name="cap" :size="14" /> 标记已掌握
            </button>
          </template>
          <template v-else-if="tab === 'favorite'">
            <button class="btn btn-sm btn-ghost" @click="onMaster(w)">
              <AppIcon name="cap" :size="14" /> 标记已掌握
            </button>
            <button class="btn btn-sm btn-ghost" @click="onToggleFav(w)">
              <AppIcon name="star" :size="14" /> 取消收藏
            </button>
          </template>
          <template v-else>
            <button class="btn btn-sm btn-ghost" @click="onUnmaster(w)">
              <AppIcon name="refresh" :size="14" /> 取消已掌握
            </button>
          </template>
        </div>
      </div>
    </div>
    <div v-else class="card card-pad">
      <div class="empty">
        <div class="empty-icon"><AppIcon :name="tab === 'wrong' ? 'flag' : tab === 'favorite' ? 'star' : 'cap'" :size="34" /></div>
        <h3>{{ emptyText.t }}</h3>
        <p>{{ emptyText.d }}</p>
        <div class="row gap-10 wrap" style="justify-content: center; margin-top: 14px">
          <router-link to="/" class="btn btn-primary">去首页开始练习</router-link>
          <router-link to="/words" class="btn btn-outline">看看词库</router-link>
        </div>
      </div>
    </div>

    <!-- 学习统计 -->
    <section class="card card-pad stats-card">
      <div class="section-head">
        <h2>学习统计</h2>
        <span class="faint small">数据保存在本机浏览器，刷新生效</span>
      </div>
      <div class="stats-grid">
        <div class="st-cell">
          <b>{{ summary.totalSeen }}</b>
          <span>累计作答</span>
        </div>
        <div class="st-cell">
          <b>{{ totals.accuracy }}</b>
          <span>累计正确率</span>
        </div>
        <div class="st-cell">
          <b>{{ summary.learned }}</b>
          <span>已练过的词</span>
        </div>
        <div class="st-cell">
          <b>{{ formatDuration(totals.duration) }}</b>
          <span>累计用时</span>
        </div>
        <div class="st-cell">
          <b>{{ totals.activeDays }}</b>
          <span>有练习的天数</span>
        </div>
        <div class="st-cell">
          <b>{{ summary.mastered }}</b>
          <span>已掌握</span>
        </div>
      </div>

      <div class="chart-title small muted">近 14 天作答数量</div>
      <div class="chart">
        <div v-for="d in days14" :key="d.key" class="chart-col" :title="`${d.label}：作答 ${d.count}，正确 ${d.correct}`">
          <span class="chart-num">{{ d.count || '' }}</span>
          <div class="chart-bar-wrap">
            <div
              class="chart-bar"
              :class="{ zero: d.count === 0 }"
              :style="{ height: d.count === 0 ? '4px' : Math.max(8, Math.round((d.count / days14Max) * 90)) + 'px' }"
            ></div>
          </div>
          <span class="chart-label">{{ d.label }}</span>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.notebook-page {
  max-width: 980px;
}
.page-head h1 {
  font-size: 24px;
  font-weight: 800;
  margin-bottom: 2px;
}
.tabs {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}
.tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-2);
  font-weight: 600;
  font-size: 14px;
  transition: all 0.15s ease;
}
.tab-btn:hover {
  border-color: var(--primary);
  color: var(--primary);
}
.tab-btn.active {
  background: var(--primary);
  border-color: var(--primary);
  color: var(--on-primary);
}
.tab-count {
  font-size: 11.5px;
  padding: 0 7px;
  border-radius: 999px;
  background: var(--surface-3);
  color: var(--text-2);
  font-weight: 700;
}
.tab-btn.active .tab-count {
  background: rgba(255, 255, 255, 0.22);
  color: inherit;
}
.nb-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.nb-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 14px 16px;
  flex-wrap: wrap;
}
.nb-main {
  flex: 1;
  min-width: 240px;
}
.nb-word-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}
.nb-word {
  font-size: 18px;
  font-weight: 800;
  letter-spacing: -0.01em;
}
.nb-meaning {
  color: var(--text-2);
  font-size: 14px;
}
.nb-reps {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
.chip {
  display: inline-flex;
  padding: 3px 11px;
  border-radius: 999px;
  background: var(--primary-soft);
  color: var(--primary);
  font-size: 13px;
  font-weight: 600;
}
.nb-meta {
  margin-top: 8px;
}
.nb-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.stats-card {
  margin-top: 22px;
}
.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.section-head h2 {
  font-size: 16px;
  font-weight: 700;
}
.stats-grid {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 8px;
}
.st-cell {
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 12px 6px;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.st-cell b {
  font-size: 19px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.st-cell span {
  font-size: 11.5px;
  color: var(--text-3);
}
.chart-title {
  margin: 18px 0 6px;
}
.chart {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  overflow-x: auto;
  padding-bottom: 4px;
}
.chart-col {
  flex: 1;
  min-width: 34px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
}
.chart-num {
  font-size: 10.5px;
  color: var(--text-3);
  height: 14px;
  line-height: 14px;
  font-variant-numeric: tabular-nums;
}
.chart-bar-wrap {
  height: 90px;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  width: 100%;
}
.chart-bar {
  width: 58%;
  max-width: 22px;
  border-radius: 5px 5px 3px 3px;
  background: var(--primary);
  opacity: 0.85;
  transition: height 0.3s ease;
}
.chart-bar.zero {
  background: var(--border-strong);
  opacity: 0.55;
}
.chart-label {
  font-size: 10.5px;
  color: var(--text-3);
  white-space: nowrap;
}
@media (max-width: 760px) {
  .stats-grid {
    grid-template-columns: repeat(3, 1fr);
  }
}
</style>
