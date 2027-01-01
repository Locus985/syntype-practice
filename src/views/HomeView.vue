<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import { appState, clearRoundDraft, pushToast, summary, todayStat, updateSettings } from '@/stores/app'
import { summarizeDraft } from '@/utils/roundReport'
import { CATEGORIES, FREQUENCIES, MODE_META, type PracticeMode } from '@/types'
import { dateKey, formatDuration, pickFreeChapter, pickSmartQueue, sortByLibraryOrder } from '@/utils/study'
import { ROUND_STAGES, ROUND_STAGE_META, normalizeReviewRounds } from '@/utils/round'
import { SYNONYM_DICT_ID } from '@/data/synonymWords'

const router = useRouter()

const synonymCount = computed(() => appState.words.filter((w) => w.dictId === SYNONYM_DICT_ID).length)
const BASE_URL = import.meta.env.BASE_URL || '/'
const LIBRARY_FILES = [
  { fmt: 'Excel', file: 'syntype-synonyms.xlsx' },
  { fmt: 'CSV', file: 'syntype-synonyms.csv' },
  { fmt: 'JSON', file: 'syntype-synonyms.json' },
]
const dictId = ref(appState.dicts.some((d) => d.id === SYNONYM_DICT_ID) ? SYNONYM_DICT_ID : '')
const category = ref('')
const frequency = ref('')
const plan = ref<'smart' | 'free'>('smart')
const chapter = ref(0)
const selectedMode = ref<PracticeMode>('selftest')

const modeOrder: PracticeMode[] = ['follow', 'dictation', 'selftest', 'recall']
const modeIcon: Record<PracticeMode, string> = {
  follow: 'pencil',
  dictation: 'speaker',
  selftest: 'target',
  recall: 'edit',
}

/** 符合筛选条件的全部词条 */
const filteredAll = computed(() =>
  appState.words.filter(
    (w) =>
      (!dictId.value || w.dictId === dictId.value) &&
      (!category.value || w.category === category.value) &&
      (!frequency.value || w.frequency === frequency.value),
  ),
)

/** 排除已掌握的词（已掌握的词在后续练习中跳过） */
const activeWords = computed(() => filteredAll.value.filter((w) => !appState.progress[w.id]?.mastered))

const orderedActive = computed(() => sortByLibraryOrder(activeWords.value))
const freeInfo = computed(() => pickFreeChapter(orderedActive.value, chapter.value, appState.settings.chapterSize))
const masteredSkipped = computed(() => filteredAll.value.length - activeWords.value.length)

watch([dictId, category, frequency], () => {
  chapter.value = 0
})
watch(
  () => freeInfo.value.chapterCount,
  (n) => {
    if (chapter.value > n - 1) chapter.value = n - 1
  },
)

const modeChosen = computed(() => MODE_META[selectedMode.value])

function start(override?: PracticeMode) {
  if (!activeWords.value.length) return
  const mode = override ?? selectedMode.value
  const query: Record<string, string> = { mode, plan: plan.value }
  if (dictId.value) query.dict = dictId.value
  if (category.value) query.category = category.value
  if (frequency.value) query.freq = frequency.value
  if (plan.value === 'free') query.chapter = String(freeInfo.value.index)
  router.push({ path: '/practice', query })
}

function goChapter(delta: number) {
  const next = chapter.value + delta
  if (next < 0 || next >= freeInfo.value.chapterCount) return
  chapter.value = next
}

/** 一轮学习：跟写 → 默写 → 听写 → 复习，同一批考点词的替换词成组连续练 */
function startRound() {
  if (!activeWords.value.length) return
  if (appState.roundDraft) {
    const ok = window.confirm(
      '你有一轮学习还没学完。开始新一轮会覆盖这份未完成的进度（已经答过的词和错词本记录保留）。\n\n如果想接着上次继续，请点「取消」，再用上方的「接着上次继续学」。确定开始新一轮吗？',
    )
    if (!ok) return
  }
  const query: Record<string, string> = { plan: plan.value, fresh: '1' }
  if (dictId.value) query.dict = dictId.value
  if (category.value) query.category = category.value
  if (frequency.value) query.freq = frequency.value
  if (plan.value === 'free') query.chapter = String(roundFreeInfo.value.index)
  query.review = String(appState.settings.roundReviewRounds)
  router.push({ path: '/round', query })
}

/** 未完成一轮草稿的摘要（用于首页接着学卡片） */
const draftSummary = computed(() => (appState.roundDraft ? summarizeDraft(appState.roundDraft) : null))

function continueDraft(): void {
  if (!appState.roundDraft) return
  router.push({ path: '/round', query: { resume: '1' } })
}

async function discardDraft(): Promise<void> {
  if (!appState.roundDraft) return
  if (!window.confirm('放弃这份没学完的学习进度？\n之前已经答过的词、错词本和每日统计会保留，只是下次不再接着这一轮。')) return
  await clearRoundDraft()
  pushToast('已放弃未完成的进度，可以开始新一轮学习。', 'info', 2200)
}

function formatDraftTime(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`
}

/** 一轮学习每组考点词数（首页与设置里都可调，1~100，默认 5） */
const roundGroupSize = computed(() => {
  const n = Number(appState.settings.roundGroupSize)
  return Number.isFinite(n) && n >= 1 ? Math.min(100, Math.round(n)) : 5
})
/** 复习倍数：正篇学完后整批词再重复复习几遍（0~10，默认 1） */
const reviewRoundsValue = computed(() => normalizeReviewRounds(appState.settings.roundReviewRounds, 1))
const reviewRoundOptions = Array.from({ length: 11 }, (_, i) => i)
const groupSizePresets = [5, 10, 20, 30]

function setGroupSize(n: number): void {
  const v = Math.max(1, Math.min(100, Math.round(Number(n) || 5)))
  updateSettings({ roundGroupSize: v })
}

function onGroupSizeInput(ev: Event): void {
  const el = ev.target as HTMLInputElement
  setGroupSize(Number(el.value))
  el.value = String(roundGroupSize.value)
}

function onReviewRoundsChange(ev: Event): void {
  const n = normalizeReviewRounds(Number((ev.target as HTMLSelectElement).value), 1)
  updateSettings({ roundReviewRounds: n })
}
/** 一轮学习在自由模式下的分组（按考点词分组，不是按替换词） */
const roundChapter = ref(0)
const roundFreeInfo = computed(() => pickFreeChapter(orderedActive.value, roundChapter.value, roundGroupSize.value))
watch([dictId, category, frequency, roundGroupSize], () => {
  roundChapter.value = 0
})
watch(
  () => roundFreeInfo.value.chapterCount,
  (n) => {
    if (roundChapter.value > n - 1) roundChapter.value = n - 1
  },
)

function goRoundChapter(delta: number) {
  const next = roundChapter.value + delta
  if (next < 0 || next >= roundFreeInfo.value.chapterCount) return
  roundChapter.value = next
}

/** 本次一轮学习会练到的考点词（智能模式按错词 / 到期 / 新词优先取一组） */
const roundSmartWords = computed(() =>
  pickSmartQueue(orderedActive.value, appState.progress, roundGroupSize.value, Date.now()),
)
const roundWords = computed(() => (plan.value === 'smart' ? roundSmartWords.value : roundFreeInfo.value.items))
/** 这些考点词展开后的替换词总数（也就是每个板块的题量） */
const roundRepCount = computed(() => roundWords.value.reduce((a, w) => a + w.replacements.length, 0))
const roundBatchSize = computed(() => roundWords.value.length)

const todayAccuracy = computed(() => {
  const s = todayStat.value
  return s.answered > 0 ? Math.round((s.correct / s.answered) * 100) : 0
})

const week = computed(() => {
  const out: { key: string; label: string; count: number; correct: number }[] = []
  const base = new Date()
  for (let i = 6; i >= 0; i--) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i)
    const key = dateKey(d)
    const stat = appState.dailyStats[key]
    out.push({ key, label: `${d.getMonth() + 1}/${d.getDate()}`, count: stat?.answered ?? 0, correct: stat?.correct ?? 0 })
  }
  return out
})
const weekMax = computed(() => Math.max(1, ...week.value.map((d) => d.count)))

const progressPercent = computed(() => {
  const s = summary.value
  return s.totalWords > 0 ? Math.round((s.learned / s.totalWords) * 100) : 0
})
</script>

<template>
  <div class="page home">
    <!-- Hero -->
    <section class="hero">
      <div class="hero-main">
        <p class="eyebrow">英语阅读与听力 · 高频同义替换训练</p>
        <h1>看到考点词，<br />先写出它的<span>替换词</span></h1>
        <p class="hero-desc">
          界面照 TypeWords 的拼写单词流程做的，默认词库就是内置的「同义替换高频词库」（{{ synonymCount }} 条）：一轮学习里，
          同一批词按 <b>跟写 → 默写 → 听写 → 复习</b> 四个板块依次过一遍。你写的始终是考点词的替换词，提交后按词库预设答案判定，
          并展示全部高频替换、例句与你的答案；写错的词自动进入错词本，按记忆节奏安排重练。
        </p>
        <div class="hero-actions">
          <button class="btn btn-primary btn-lg" :disabled="!activeWords.length" @click="startRound">
            开始一轮学习
            <AppIcon name="arrow-right" :size="18" />
          </button>
          <button class="btn btn-outline btn-lg" :disabled="!activeWords.length" @click="start('selftest')">直接自测</button>
          <router-link to="/guide" class="btn btn-ghost btn-lg">使用说明</router-link>
        </div>
        <p class="hero-round-note">
          <AppIcon name="refresh" :size="14" />
          一轮学习 = 跟写 → 默写 → 听写 → 复习；同一考点词的替换词排成一组连续练（本次 {{ roundBatchSize }} 个考点词 · {{ roundRepCount }} 个替换词）
        </p>
      </div>

      <aside class="hero-side card card-pad">
        <div class="today-head">
          <span class="today-title">今日练习</span>
          <span class="tag">本地保存</span>
        </div>
        <div class="today-grid">
          <div class="today-cell">
            <b>{{ todayStat.answered }}</b>
            <span>已作答</span>
          </div>
          <div class="today-cell">
            <b>{{ todayStat.answered ? todayAccuracy + '%' : '—' }}</b>
            <span>正确率</span>
          </div>
          <div class="today-cell">
            <b>{{ todayStat.newWords }}</b>
            <span>新词</span>
          </div>
          <div class="today-cell">
            <b>{{ formatDuration(todayStat.durationMs) }}</b>
            <span>用时</span>
          </div>
        </div>
        <div class="week-chart" aria-label="近 7 天作答数量">
          <div v-for="d in week" :key="d.key" class="week-col" :title="`${d.label}：作答 ${d.count} 次，正确 ${d.correct} 次`">
            <div class="week-bar-track">
              <div
                class="week-bar"
                :class="{ zero: d.count === 0 }"
                :style="{ height: d.count === 0 ? '4px' : Math.max(8, Math.round((d.count / weekMax) * 52)) + 'px' }"
              ></div>
            </div>
            <span class="week-label">{{ d.label }}</span>
          </div>
        </div>
      </aside>
    </section>

    <!-- 未学完的一轮：接着上次继续学（不计完成、不出报告） -->
    <section v-if="draftSummary" id="resume-round-card" class="card card-pad resume-round-card">
      <div class="resume-main">
        <div class="resume-title-row">
          <h2><AppIcon name="refresh" :size="19" /> 有一轮学习还没学完</h2>
          <span class="tag tag-primary">不算完成 · 不出报告</span>
        </div>
        <p class="resume-desc">
          进度：第 <b>{{ draftSummary.stageIndex + 1 }}</b> / {{ draftSummary.stageCount }} 环节（<b>{{ draftSummary.stageLabel }}</b>）· 本环节已做
          <b>{{ draftSummary.stageDoneCount }}</b> / {{ draftSummary.stageTotal }} 题 · 共 {{ draftSummary.wordCount }} 个考点词 · 复习倍数
          {{ draftSummary.reviewRounds }} 倍
        </p>
        <div class="resume-bar-row">
          <div class="progress-bar resume-bar"><div class="progress-fill" :style="{ width: draftSummary.overallPct + '%' }"></div></div>
          <span class="faint small">约 {{ draftSummary.overallPct }}% · 上次学到 {{ formatDraftTime(draftSummary.updatedAt) }}</span>
        </div>
      </div>
      <div class="resume-actions">
        <button id="resume-round-btn" class="btn btn-primary btn-lg" @click="continueDraft">
          接着上次继续学 <AppIcon name="arrow-right" :size="17" />
        </button>
        <button class="btn btn-ghost btn-sm" @click="discardDraft">放弃这份进度</button>
      </div>
    </section>

    <div v-if="!appState.words.length" class="card card-pad empty-block">
      <div class="empty">
        <div class="empty-icon"><AppIcon name="book" :size="34" /></div>
        <h3>词库还是空的</h3>
        <p>先导入一个自己的词库（支持 Excel / CSV / JSON），或者恢复演示词典。</p>
        <div class="row gap-10" style="justify-content: center; margin-top: 14px">
          <router-link to="/words?import=1" class="btn btn-primary">去导入词库</router-link>
          <router-link to="/words" class="btn btn-outline">打开词库管理</router-link>
        </div>
      </div>
    </div>

    <div v-else class="home-grid">
      <div class="home-left">
        <!-- 练习范围 -->
        <section class="card card-pad">
          <div class="card-title-row">
            <h2>练习范围</h2>
            <span class="faint small">
              可用 {{ activeWords.length }} 词
              <template v-if="masteredSkipped > 0">（已掌握 {{ masteredSkipped }} 词自动跳过）</template>
            </span>
          </div>

          <div class="setup-grid">
            <div class="field">
              <label>词典</label>
              <select v-model="dictId" class="select">
                <option value="">全部词典（{{ appState.words.length }} 词）</option>
                <option v-for="d in appState.dicts" :key="d.id" :value="d.id">{{ d.name }}</option>
              </select>
            </div>
            <div class="field">
              <label>分类</label>
              <select v-model="category" class="select">
                <option value="">全部</option>
                <option v-for="c in CATEGORIES" :key="c" :value="c">{{ c }}</option>
              </select>
            </div>
            <div class="field">
              <label>频率</label>
              <select v-model="frequency" class="select">
                <option value="">全部</option>
                <option v-for="f in FREQUENCIES.filter(Boolean)" :key="f" :value="f">{{ f }}</option>
              </select>
            </div>
            <div class="field">
              <label>练习计划</label>
              <div class="segmented">
                <button type="button" :class="{ active: plan === 'smart' }" @click="plan = 'smart'">智能模式</button>
                <button type="button" :class="{ active: plan === 'free' }" @click="plan = 'free'">自由模式</button>
              </div>
            </div>
          </div>

          <div class="learn-params-box">
            <div class="learn-params-grid">
              <div class="field">
                <label for="home-group-size">一次学习多少个（考点词）</label>
                <div class="param-input-line">
                  <input
                    id="home-group-size"
                    class="input param-number"
                    type="number"
                    min="1"
                    max="100"
                    :value="roundGroupSize"
                    @change="onGroupSizeInput"
                  />
                  <div class="preset-chips">
                    <button
                      v-for="p in groupSizePresets"
                      :key="p"
                      type="button"
                      class="preset-chip"
                      :class="{ on: roundGroupSize === p }"
                      @click="setGroupSize(p)"
                    >
                      {{ p }}
                    </button>
                  </div>
                </div>
              </div>
              <div class="field">
                <label for="home-review-rounds">复习多少倍</label>
                <select id="home-review-rounds" class="select" :value="reviewRoundsValue" @change="onReviewRoundsChange">
                  <option v-for="n in reviewRoundOptions" :key="n" :value="n">
                    {{ n === 0 ? '0 倍（只学正篇 1 遍，不再复习）' : n + ' 倍（复习 ' + n + ' 遍 · 共过 ' + (n + 1) + ' 遍）' }}
                  </option>
                </select>
              </div>
            </div>
            <p class="learn-params-note">
              <template v-if="reviewRoundsValue > 0">
                本轮计划：{{ roundBatchSize }} 个考点词（约 {{ roundRepCount }} 个替换词）；跟写、默写、听写学完后，把这批词整批再复习
                {{ reviewRoundsValue }} 遍（每遍都覆盖全部替换词，答错的题仍会当场重练）。
              </template>
              <template v-else>
                本轮计划：{{ roundBatchSize }} 个考点词（约 {{ roundRepCount }} 个替换词）；只跟写、默写、听写各过一遍，不安排最后的整批复习。
              </template>
            </p>
          </div>

          <p class="plan-hint">
            <template v-if="plan === 'smart'">
              <AppIcon name="bulb" :size="15" />
              智能模式：优先安排错词本和到期的复习词，再补新词；每次取一章（最多 {{ appState.settings.chapterSize }} 个词）。
            </template>
            <template v-else>
              <AppIcon name="list" :size="15" />
              自由模式：按词库顺序自己选章节，每章 {{ appState.settings.chapterSize }} 个词（可在设置中修改每章数量）。
            </template>
          </p>

          <div v-if="plan === 'free'" class="chapter-row">
            <button class="icon-btn" :disabled="chapter <= 0" title="上一章" @click="goChapter(-1)">
              <AppIcon name="chevron-left" :size="18" />
            </button>
            <div class="chapter-info">
              <b>第 {{ freeInfo.index + 1 }} / {{ freeInfo.chapterCount }} 章</b>
              <span class="faint small">本章 {{ freeInfo.items.length }} 词 · 共 {{ freeInfo.total }} 词</span>
            </div>
            <button class="icon-btn" :disabled="chapter >= freeInfo.chapterCount - 1" title="下一章" @click="goChapter(1)">
              <AppIcon name="chevron-right" :size="18" />
            </button>
          </div>
        </section>

        <!-- 一轮学习（TypeWords 式四板块） -->
        <section class="card card-pad round-card">
          <div class="card-title-row">
            <h2>一轮学习</h2>
            <span class="faint small">
              跟写 → 默写 → 听写{{ reviewRoundsValue > 0 ? ' → 整批复习 ' + reviewRoundsValue + ' 遍' : '（不额外复习）' }} · 同一考点词的替换词成组练
            </span>
          </div>
          <ol class="round-flow">
            <li v-for="(st, i) in ROUND_STAGES" :key="st" class="flow-step">
              <span class="flow-no">{{ i + 1 }}</span>
              <span class="flow-body">
                <b>{{ ROUND_STAGE_META[st].name }}</b>
                <em>{{ ROUND_STAGE_META[st].short }}</em>
              </span>
              <AppIcon v-if="i < ROUND_STAGES.length - 1" name="chevron-right" :size="15" class="flow-arrow" />
            </li>
          </ol>
          <p class="mode-desc">
            屏幕中央一次只放一个词，<b>直接在单词上打字</b>：<b>跟写</b>把一个替换词原样摆出来，打对的字母原地变绿；
            <b>默写</b>只给考点词和中文释义，在它下面直接写出替换词；<b>听写</b>只播发音；<b>复习</b>把三种提示混着出，答错当场重练。
            同一个考点词的全部替换词排成一组连续过：例如 relieve 的 ease / alleviate / reduce / lessen 会一个接一个跟写、听写，
            右侧词表也按考点词分组列出全部替换词。
          </p>
          <div v-if="plan === 'free'" class="chapter-row round-group-row">
            <button class="icon-btn" :disabled="roundChapter <= 0" title="上一组" @click="goRoundChapter(-1)">
              <AppIcon name="chevron-left" :size="18" />
            </button>
            <div class="chapter-info">
              <b>本轮第 {{ roundFreeInfo.index + 1 }} / {{ roundFreeInfo.chapterCount }} 组</b>
              <span class="faint small">
                本组 {{ roundFreeInfo.items.length }} 个考点词 · {{ roundRepCount }} 个替换词（每组 {{ roundGroupSize }} 个考点词，可在设置里改）
              </span>
            </div>
            <button class="icon-btn" :disabled="roundChapter >= roundFreeInfo.chapterCount - 1" title="下一组" @click="goRoundChapter(1)">
              <AppIcon name="chevron-right" :size="18" />
            </button>
          </div>
          <div class="start-row">
            <button class="btn btn-primary btn-lg" :disabled="!activeWords.length" @click="startRound">
              开始一轮学习
              <AppIcon name="arrow-right" :size="18" />
            </button>
            <span class="faint small">
              <template v-if="!orderedActive.length">当前筛选下没有可练习的词</template>
              <template v-else>
                本组 {{ roundBatchSize }} 个考点词 · {{ roundRepCount }} 个替换词 · {{ plan === 'smart' ? '智能模式' : `自由模式 · 第 ${roundFreeInfo.index + 1} 组` }}
              </template>
            </span>
          </div>
        </section>

        <!-- 练习模式 -->
        <section class="card card-pad" style="margin-top: 16px">
          <div class="card-title-row">
            <h2>练习模式</h2>
            <span class="faint small">练习对象始终是「替换词」，不是拼写考点词本身</span>
          </div>
          <div class="mode-grid">
            <button
              v-for="m in modeOrder"
              :key="m"
              type="button"
              class="mode-card"
              :class="{ active: selectedMode === m }"
              @click="selectedMode = m"
            >
              <span class="mode-icon"><AppIcon :name="modeIcon[m]" :size="21" /></span>
              <span class="mode-info">
                <span class="mode-name">
                  {{ MODE_META[m].name }}
                  <span v-if="m === 'selftest'" class="tag tag-primary mode-default">默认</span>
                </span>
                <span class="mode-short">{{ MODE_META[m].short }}</span>
              </span>
            </button>
          </div>
          <p class="mode-desc">{{ modeChosen.desc }}</p>

          <div class="start-row">
            <button class="btn btn-primary btn-lg" :disabled="!activeWords.length" @click="start()">
              开始{{ modeChosen.name }}
              <AppIcon name="arrow-right" :size="18" />
            </button>
            <span class="faint small">
              <template v-if="!orderedActive.length">当前筛选下没有可练习的词</template>
              <template v-else-if="plan === 'smart'">
                智能模式 · 本批最多 {{ Math.min(appState.settings.chapterSize, orderedActive.length) }} 个词
              </template>
              <template v-else>自由模式 · 第 {{ freeInfo.index + 1 }} 章 · {{ freeInfo.items.length }} 个词</template>
            </span>
          </div>
          <p v-if="appState.words.length && !filteredAll.length" class="warn-line">
            <AppIcon name="info" :size="15" />
            当前筛选条件下没有词条，请放宽上面的筛选范围。
          </p>
          <p v-else-if="filteredAll.length && !activeWords.length" class="warn-line">
            <AppIcon name="info" :size="15" />
            这些词都已标记为“已掌握”。想重新练，可到
            <router-link to="/notebook?tab=mastered">已掌握</router-link> 里取消标记。
          </p>
        </section>
      </div>

      <!-- 右侧：学习概况 -->
      <aside class="home-right">
        <section class="card card-pad">
          <div class="card-title-row">
            <h2>学习概况</h2>
            <span class="faint small">{{ progressPercent }}%</span>
          </div>
          <div class="progress-bar">
            <div class="progress-fill" :style="{ width: progressPercent + '%' }"></div>
          </div>
          <p class="faint small" style="margin-top: 6px">已练过 {{ summary.learned }} / {{ summary.totalWords }} 词 · 累计正确率 {{ summary.totalSeen ? Math.round(summary.accuracy * 100) + '%' : '—' }}</p>

          <div class="stat-list">
            <router-link to="/notebook?tab=wrong" class="stat-item">
              <span class="stat-label"><AppIcon name="flag" :size="16" /> 错词本</span>
              <span class="stat-num danger">{{ summary.wrongBook }}</span>
            </router-link>
            <router-link to="/notebook?tab=favorite" class="stat-item">
              <span class="stat-label"><AppIcon name="star" :size="16" /> 收藏</span>
              <span class="stat-num">{{ summary.favorite }}</span>
            </router-link>
            <router-link to="/notebook?tab=mastered" class="stat-item">
              <span class="stat-label"><AppIcon name="cap" :size="16" /> 已掌握</span>
              <span class="stat-num success">{{ summary.mastered }}</span>
            </router-link>
          </div>
        </section>

        <section class="card card-pad" style="margin-top: 16px">
          <div class="card-title-row">
            <h2>快捷入口</h2>
          </div>
          <div class="quick-links">
            <router-link to="/words" class="quick-link">
              <span class="quick-icon"><AppIcon name="book" :size="18" /></span>
              <span>
                <b>词库管理</b>
                <em>{{ appState.words.length }} 个词条 · {{ appState.dicts.length }} 个词典</em>
              </span>
              <AppIcon name="chevron-right" :size="16" />
            </router-link>
            <router-link to="/words?import=1" class="quick-link">
              <span class="quick-icon"><AppIcon name="upload" :size="18" /></span>
              <span>
                <b>导入自定义词库</b>
                <em>Excel / CSV / JSON，本地解析</em>
              </span>
              <AppIcon name="chevron-right" :size="16" />
            </router-link>
            <router-link to="/reports" class="quick-link">
              <span class="quick-icon"><AppIcon name="list" :size="18" /></span>
              <span>
                <b>学习报告</b>
                <em>已保存 {{ appState.roundReports.length }} 份完整学习报告</em>
              </span>
              <AppIcon name="chevron-right" :size="16" />
            </router-link>
            <router-link to="/settings" class="quick-link">
              <span class="quick-icon"><AppIcon name="settings" :size="18" /></span>
              <span>
                <b>练习设置</b>
                <em>发音、音效、快捷键、每章数量</em>
              </span>
              <AppIcon name="chevron-right" :size="16" />
            </router-link>
            <router-link to="/guide" class="quick-link">
              <span class="quick-icon"><AppIcon name="info" :size="18" /></span>
              <span>
                <b>使用说明</b>
                <em>模式介绍、模板格式、常见问题</em>
              </span>
              <AppIcon name="chevron-right" :size="16" />
            </router-link>
            <div class="quick-link quick-download">
              <span class="quick-icon"><AppIcon name="download" :size="18" /></span>
              <span>
                <b>同义替换词库文件</b>
                <em>内置 {{ synonymCount }} 条，下载后可直接导入本工具，也可留档</em>
                <span class="dl-row">
                  <a
                    v-for="f in LIBRARY_FILES"
                    :key="f.file"
                    class="dl-link"
                    :href="BASE_URL + 'data/' + f.file"
                    :download="'同义替换词库.' + f.file.split('.').pop()"
                  >
                    <AppIcon name="download" :size="13" /> {{ f.fmt }}
                  </a>
                </span>
              </span>
            </div>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.resume-round-card {
  margin-bottom: 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  border-color: color-mix(in srgb, var(--primary) 35%, var(--border));
  background: linear-gradient(135deg, var(--primary-soft), var(--surface) 65%);
}
.resume-main {
  flex: 1;
  min-width: 0;
}
.resume-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.resume-title-row h2 {
  margin: 0;
  font-size: 18px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
}
.resume-desc {
  margin: 0 0 10px;
  color: var(--text-2);
  font-size: 14px;
  line-height: 1.65;
}
.resume-bar-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.resume-bar {
  width: 220px;
  max-width: 100%;
  margin: 0;
}
.resume-actions {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  flex: none;
}
@media (max-width: 720px) {
  .resume-round-card {
    flex-direction: column;
    align-items: stretch;
    gap: 14px;
  }
  .resume-actions {
    align-items: stretch;
  }
}

.hero {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(280px, 0.85fr);
  gap: 26px;
  align-items: stretch;
  padding: 14px 0 26px;
}
.eyebrow {
  font-size: 13px;
  font-weight: 700;
  color: var(--primary);
  letter-spacing: 0.06em;
  margin-bottom: 10px;
}
.hero h1 {
  font-size: clamp(28px, 4vw, 40px);
  line-height: 1.22;
  font-weight: 800;
  letter-spacing: -0.02em;
}
.hero h1 span {
  color: var(--primary);
}
.hero-desc {
  margin-top: 14px;
  color: var(--text-2);
  max-width: 540px;
  font-size: 15px;
  line-height: 1.75;
}
.hero-actions {
  display: flex;
  gap: 12px;
  margin-top: 22px;
  flex-wrap: wrap;
}
.hero-side {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 16px;
}
.today-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.today-title {
  font-weight: 700;
  font-size: 15px;
}
.today-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
}
.today-cell {
  background: var(--surface-2);
  border-radius: 12px;
  padding: 10px 6px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  text-align: center;
}
.today-cell b {
  font-size: 19px;
  font-weight: 800;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
}
.today-cell span {
  font-size: 11.5px;
  color: var(--text-3);
}
.week-chart {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  padding-top: 4px;
}
.week-col {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
}
.week-bar-track {
  height: 52px;
  display: flex;
  align-items: flex-end;
  width: 100%;
  justify-content: center;
}
.week-bar {
  width: 62%;
  max-width: 22px;
  border-radius: 5px 5px 3px 3px;
  background: var(--primary);
  opacity: 0.85;
  transition: height 0.3s ease;
}
.week-bar.zero {
  background: var(--border-strong);
  opacity: 0.6;
}
.week-label {
  font-size: 10.5px;
  color: var(--text-3);
  white-space: nowrap;
}
.home-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 16px;
  align-items: start;
}
.card-title-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
  flex-wrap: wrap;
}
.card-title-row h2 {
  font-size: 16px;
  font-weight: 700;
}
.learn-params-box {
  margin-top: 14px;
  padding: 12px 14px;
  border-radius: var(--radius, 12px);
  background: var(--surface-2, var(--surface-3));
  border: 1px dashed var(--border);
}
.learn-params-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
  gap: 14px;
}
.learn-params-grid > .field {
  min-width: 0;
}
.learn-params-grid .select {
  width: 100%;
  min-width: 0;
  max-width: 100%;
}
.param-input-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.param-number {
  width: 84px;
  flex: none;
}
.preset-chips {
  display: inline-flex;
  gap: 4px;
  flex-wrap: wrap;
}
.preset-chip {
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-2);
  border-radius: 6px;
  padding: 4px 9px;
  font-size: 12px;
  cursor: pointer;
}
.preset-chip.on {
  border-color: var(--primary);
  background: var(--primary-soft);
  color: var(--primary);
  font-weight: 600;
}
.learn-params-note {
  margin: 10px 0 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--text-3);
}
.setup-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}
.segmented {
  display: inline-flex;
  background: var(--surface-3);
  border-radius: 999px;
  padding: 3px;
  gap: 2px;
  height: 38px;
}
.segmented button {
  border: none;
  background: transparent;
  color: var(--text-2);
  font-weight: 600;
  font-size: 13.5px;
  padding: 0 13px;
  border-radius: 999px;
  white-space: nowrap;
  transition: background 0.15s ease, color 0.15s ease;
}
.segmented button.active {
  background: var(--surface);
  color: var(--primary);
  box-shadow: var(--shadow-sm);
}
.plan-hint {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 12px;
  font-size: 13px;
  color: var(--text-2);
  line-height: 1.6;
}
.plan-hint :deep(.app-icon) {
  margin-top: 3px;
  color: var(--primary);
}
.chapter-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  padding: 8px 10px;
  background: var(--surface-2);
  border-radius: 12px;
}
.chapter-info {
  display: flex;
  flex-direction: column;
  line-height: 1.35;
  min-width: 120px;
}
.mode-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.mode-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px;
  border-radius: 14px;
  border: 1.5px solid var(--border);
  background: var(--surface);
  text-align: left;
  transition: border-color 0.15s ease, background 0.15s ease, transform 0.12s ease, box-shadow 0.15s ease;
  color: var(--text);
}
.mode-card:hover {
  border-color: var(--border-strong);
  transform: translateY(-1px);
}
.mode-card.active {
  border-color: var(--primary);
  background: var(--primary-soft);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--primary) 12%, transparent);
}
.mode-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border-radius: 11px;
  background: var(--surface-3);
  color: var(--text-2);
  flex: none;
  transition: background 0.15s ease, color 0.15s ease;
}
.mode-card.active .mode-icon {
  background: var(--primary);
  color: var(--on-primary);
}
.mode-info {
  display: flex;
  flex-direction: column;
  line-height: 1.35;
  min-width: 0;
}
.mode-name {
  font-weight: 700;
  font-size: 15px;
  display: flex;
  align-items: center;
  gap: 5px;
}
.mode-default {
  font-size: 10.5px;
  padding: 0 6px;
}
.mode-short {
  font-size: 12px;
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mode-desc {
  margin-top: 12px;
  font-size: 13.5px;
  color: var(--text-2);
  line-height: 1.65;
  background: var(--surface-2);
  padding: 10px 12px;
  border-radius: 10px;
}
.start-row {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 16px;
  flex-wrap: wrap;
}
.hero-round-note {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-top: 12px;
  font-size: 12.5px;
  color: var(--text-2);
}
.round-flow {
  list-style: none;
  margin: 0 0 4px;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.flow-step {
  position: relative;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 11px 12px;
  border-radius: 13px;
  border: 1.5px solid var(--border);
  background: var(--surface-2);
  min-width: 0;
}
.flow-no {
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--primary);
  color: var(--on-primary);
  font-size: 12.5px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.flow-body {
  display: flex;
  flex-direction: column;
  line-height: 1.3;
  min-width: 0;
}
.flow-body b {
  font-size: 15px;
  color: var(--text);
}
.flow-body em {
  font-style: normal;
  font-size: 11.5px;
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.flow-arrow {
  position: absolute;
  right: -11px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--text-3);
  background: var(--surface);
  border-radius: 50%;
  z-index: 1;
}
.warn-line {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 12px;
  font-size: 13px;
  color: var(--warn);
  line-height: 1.6;
}
.warn-line :deep(.app-icon) {
  margin-top: 3px;
}
.progress-bar {
  height: 9px;
  border-radius: 999px;
  background: var(--surface-3);
  overflow: hidden;
}
.progress-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--primary), #34d399);
  transition: width 0.35s ease;
}
.stat-list {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
}
.stat-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 4px;
  border-top: 1px solid var(--border);
  color: var(--text);
  font-size: 14px;
  transition: background 0.15s ease;
  border-radius: 6px;
}
.stat-item:hover {
  background: var(--surface-2);
}
.stat-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--text-2);
}
.stat-num {
  font-weight: 800;
  font-size: 17px;
  font-variant-numeric: tabular-nums;
}
.stat-num.danger {
  color: var(--danger);
}
.stat-num.success {
  color: var(--success);
}
.quick-links {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.quick-download {
  align-items: flex-start;
  cursor: default;
}
.quick-download:hover {
  background: transparent;
}
.dl-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.dl-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 9px;
  border: 1px solid var(--border);
  border-radius: 999px;
  font-size: 12.5px;
  color: var(--primary);
  background: var(--surface);
  transition: background 0.15s ease, border-color 0.15s ease;
}
.dl-link:hover {
  background: var(--primary-soft);
  border-color: var(--primary);
}
.quick-link {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 6px;
  border-radius: 10px;
  color: var(--text);
  transition: background 0.15s ease;
}
.quick-link:hover {
  background: var(--surface-2);
}
.quick-link > span:nth-child(2) {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  line-height: 1.4;
}
.quick-link b {
  font-size: 13.5px;
  font-weight: 600;
}
.quick-link em {
  font-style: normal;
  font-size: 12px;
  color: var(--text-3);
}
.quick-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: var(--surface-3);
  color: var(--text-2);
  flex: none;
}
.empty-block {
  margin-top: 10px;
}

@media (max-width: 900px) {
  .hero {
    grid-template-columns: 1fr;
    padding-top: 4px;
  }
  .home-grid {
    grid-template-columns: 1fr;
  }
  .learn-params-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .setup-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .mode-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .round-flow {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px 14px;
  }
  .flow-step:nth-child(2) .flow-arrow {
    display: none;
  }
}
@media (max-width: 520px) {
  .today-grid {
    grid-template-columns: repeat(2, 1fr);
  }
  .setup-grid {
    grid-template-columns: 1fr;
  }
  .mode-grid {
    grid-template-columns: 1fr;
  }
  .round-flow {
    grid-template-columns: 1fr;
  }
  .flow-step:nth-child(2) .flow-arrow {
    display: inline-flex;
  }
  .flow-arrow {
    position: static;
    transform: rotate(90deg);
    background: transparent;
  }
}
</style>
