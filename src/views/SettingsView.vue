<script setup lang="ts">
/**
 * 设置页：练习偏好、外观、声音与发音、自定义快捷键、数据备份与恢复、关于。
 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import {
  appState,
  clearAllRecords,
  createBackupText,
  pushToast,
  resetAllData,
  resetDemoDict,
  restoreFromBackup,
  updateSettings,
  updateShortcuts,
} from '@/stores/app'
import type { ShortcutMap } from '@/types'
import { downloadText, stampedName } from '@/utils/download'
import { speakText } from '@/utils/speech'
import { playCorrectSound, playKeySound } from '@/utils/sound'

const router = useRouter()

const chapterOptions = [5, 10, 20, 30, 50, 100]
const roundGroupOptions = [3, 5, 8, 10, 15, 20, 30, 50]
const reviewRoundsOptions = Array.from({ length: 11 }, (_, i) => i)

// ---------------------------------------------------------------------------
// 快捷键
// ---------------------------------------------------------------------------
const shortcutItems: { field: keyof ShortcutMap; label: string; desc: string }[] = [
  { field: 'skip', label: '跳过当前词', desc: '不记对错，把词放到本章队列末尾，稍后再出现' },
  { field: 'showAnswer', label: '显示答案', desc: '作答时按 = 本题按未命中处理；看反馈时按 = 揭示答案' },
  { field: 'hint', label: '拼写提示', desc: '逐级揭示一个替换词的字母骨架' },
  { field: 'favorite', label: '收藏', desc: '把当前词加入 / 移出收藏' },
  { field: 'mastered', label: '标记已掌握', desc: '标记后，之后的练习会跳过它' },
  { field: 'speak', label: '播放发音', desc: '朗读当前考点词' },
]

const listening = ref<keyof ShortcutMap | null>(null)

const KEY_NAMES: Record<string, string> = {
  Escape: 'Esc',
  ' ': 'Space',
  Backquote: '`',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Enter: 'Enter',
}

function formatCombo(combo: string): string {
  return String(combo || '')
    .split('+')
    .map((p) => {
      const mapped = KEY_NAMES[p] ?? p
      return mapped.length === 1 ? mapped.toUpperCase() : mapped
    })
    .join('+')
}

function comboFromEvent(e: KeyboardEvent): string | null {
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return null
  const parts: string[] = []
  if (e.ctrlKey) parts.push('Ctrl')
  if (e.altKey) parts.push('Alt')
  if (e.metaKey) parts.push('Meta')
  if (e.shiftKey) parts.push('Shift')
  let key = e.key
  if (key === ' ') key = 'Space'
  if (key === 'Esc') key = 'Escape'
  parts.push(key)
  return parts.join('+')
}

function startCapture(field: keyof ShortcutMap) {
  stopCapture()
  listening.value = field
  window.addEventListener('keydown', captureKey, true)
}

function stopCapture() {
  listening.value = null
  window.removeEventListener('keydown', captureKey, true)
}

function captureKey(e: KeyboardEvent) {
  e.preventDefault()
  e.stopPropagation()
  const field = listening.value
  if (!field) return
  if (e.key === 'Escape') {
    stopCapture()
    pushToast('已取消修改', 'info', 1400)
    return
  }
  const combo = comboFromEvent(e)
  if (!combo) return // 只按了修饰键，继续等待
  const normalized = formatCombo(combo).toLowerCase()
  if (normalized === 'enter' || normalized === 'space') {
    pushToast('空格和 Enter 固定用于提交 / 下一题，不能修改，请换一个键。', 'info', 2400)
    return
  }
  const conflict = (Object.keys(appState.settings.shortcuts) as (keyof ShortcutMap)[]).find(
    (k) => k !== field && formatCombo(appState.settings.shortcuts[k]).toLowerCase() === normalized,
  )
  if (conflict) {
    const label = shortcutItems.find((x) => x.field === conflict)?.label ?? conflict
    pushToast(`这个按键已经被「${label}」占用，请换一个。`, 'info', 2400)
    return
  }
  stopCapture()
  void updateShortcuts({ [field]: combo })
  pushToast(`快捷键已改为 ${formatCombo(combo)}`, 'success', 1600)
}

// ---------------------------------------------------------------------------
// 数据备份 / 恢复
// ---------------------------------------------------------------------------
const backupInput = ref<HTMLInputElement | null>(null)
const storageInfo = ref('')

function exportBackup() {
  const text = createBackupText()
  downloadText(stampedName('SynType-完整备份', 'json'), text, 'application/json;charset=utf-8')
  pushToast('完整备份已导出（词库 + 学习记录 + 学习报告 + 设置）', 'success', 2600)
}

function pickBackup() {
  backupInput.value?.click()
}

async function onBackupFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const text = await file.text()
    if (
      !window.confirm(
        '恢复备份会覆盖当前所有词库、学习记录和设置，确定继续吗？\n建议先“导出完整备份”保存当前数据。',
      )
    )
      return
    const res = await restoreFromBackup(text)
    pushToast(`恢复成功：${res.words} 个词条、${res.dicts} 个词典，学习记录与设置已还原`, 'success', 3400)
  } catch (err) {
    pushToast('恢复失败：' + (err instanceof Error ? err.message : String(err)), 'error', 4200)
  }
}

async function onClearRecords() {
  if (!window.confirm('清除所有学习记录（错词本、收藏、已掌握、统计、每日用时、未学完草稿、已保存的学习报告）？\n词库与设置会保留，此操作无法撤销。')) return
  await clearAllRecords()
  pushToast('学习记录已清空', 'info', 2000)
}

async function onResetDemo() {
  if (!window.confirm('把“演示词典”恢复成初始示例词条？\n演示词典里的手动改动会被覆盖，学习记录保留。')) return
  await resetDemoDict()
}

async function onResetAll() {
  if (!window.confirm('恢复出厂设置：清除全部词库、学习记录、设置和统计，并回到初始演示词典？\n此操作无法撤销，建议先导出备份。')) return
  if (!window.confirm('再确认一次：真的要清除全部数据吗？')) return
  await resetAllData()
  pushToast('已恢复到初始状态', 'success', 2200)
  router.push('/')
}

// ---------------------------------------------------------------------------
// 其它
// ---------------------------------------------------------------------------
function testVoice() {
  const ok = speakText("The medicine helped relieve the patient's pain.", appState.settings.speechAccent, 0.92)
  if (!ok) pushToast('当前浏览器不支持语音合成', 'info')
}

function testSound() {
  if (!appState.settings.keyboardSound) {
    pushToast('键盘音效当前是关闭状态', 'info', 1600)
    return
  }
  playCorrectSound()
  window.setTimeout(() => playKeySound(), 350)
}

onMounted(async () => {
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate()
      const used = (est.usage ?? 0) / 1048576
      storageInfo.value = `浏览器报告本网站本地占用约 ${used.toFixed(2)} MB`
    }
  } catch {
    /* 某些浏览器不支持 estimate，忽略 */
  }
})

onBeforeUnmount(() => {
  stopCapture()
})
</script>

<template>
  <div class="page page-narrow settings-page">
    <div class="page-head">
      <h1>设置</h1>
      <p class="muted small">所有设置保存在本机浏览器里，修改后立即生效（刷新后仍然有效）。</p>
    </div>

    <!-- 练习 -->
    <section class="card card-pad set-section">
      <div class="set-head">
        <span class="set-icon"><AppIcon name="target" :size="18" /></span>
        <h2>练习</h2>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>每章数量</b>
          <span>单模式练习（自测 / 跟写 / 听写 / 默写）按它切分章节；智能模式每次最多取这么多词。</span>
        </div>
        <select
          class="select set-select"
          :value="appState.settings.chapterSize"
          @change="updateSettings({ chapterSize: Number(($event.target as HTMLSelectElement).value) })"
        >
          <option v-for="n in chapterOptions" :key="n" :value="n">{{ n }} 个</option>
        </select>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>一轮学习每组考点词数</b>
          <span>
            一组里有几个考点词。同一考点词的全部替换词会排成一组连续练（例如一组 5 个考点词、约 20 个替换词，每个板块就是 20 题左右）。
          </span>
        </div>
        <select
          class="select set-select"
          :value="appState.settings.roundGroupSize"
          @change="updateSettings({ roundGroupSize: Number(($event.target as HTMLSelectElement).value) })"
        >
          <option v-for="n in roundGroupOptions" :key="n" :value="n">{{ n }} 个考点词</option>
        </select>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>一轮学习复习倍数</b>
          <span>
            正篇（跟写、默写、听写）学完后，把同一批替换词整批再重复复习几遍：1 倍 = 复习 1 遍（共过 2 遍），2 倍 = 复习 2 遍（共过 3 遍）；0 倍表示不安排整批复习。首页开始按钮上方也可以直接改。
          </span>
        </div>
        <select
          class="select set-select"
          :value="appState.settings.roundReviewRounds"
          @change="updateSettings({ roundReviewRounds: Number(($event.target as HTMLSelectElement).value) })"
        >
          <option v-for="n in reviewRoundsOptions" :key="n" :value="n">{{ n === 0 ? '0 倍（不复习）' : n + ' 倍（复习 ' + n + ' 遍）' }}</option>
        </select>
      </div>

      <div class="set-row" id="setting-auto-save-report">
        <div class="set-text">
          <b>自动保存学习报告</b>
          <span>
            默认开启：只有完整走完一轮（含你选的全部复习遍数）才生成完整学习报告并自动存进「学习报告」页。中途退出不生成报告，进度会保存下来供下次接着学；关闭自动保存后，完成页仍会显示本次报告，可手动点「保存这份学习报告」。
          </span>
        </div>
        <label class="switch">
          <input
            id="auto-save-round-report"
            type="checkbox"
            :checked="appState.settings.autoSaveRoundReport"
            @change="updateSettings({ autoSaveRoundReport: ($event.target as HTMLInputElement).checked })"
          />
          <span class="slider"></span>
        </label>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>随机顺序</b>
          <span>每章内的出题顺序随机打乱；关闭则按词库顺序。</span>
        </div>
        <label class="switch">
          <input
            type="checkbox"
            :checked="appState.settings.shuffle"
            @change="updateSettings({ shuffle: ($event.target as HTMLInputElement).checked })"
          />
          <span class="slider"></span>
        </label>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>答对后自动进入下一题</b>
          <span>答对后停留约 1.4 秒自动跳转；答错时不会自动跳，方便你看答案。</span>
        </div>
        <label class="switch">
          <input
            type="checkbox"
            :checked="appState.settings.autoNext"
            @change="updateSettings({ autoNext: ($event.target as HTMLInputElement).checked })"
          />
          <span class="slider"></span>
        </label>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>答错后立即显示答案</b>
          <span>关闭后，答错时只提示“未命中当前词库答案”，按 Enter 或点“查看答案”才显示全部替换词。</span>
        </div>
        <label class="switch">
          <input
            type="checkbox"
            :checked="appState.settings.showAnswerOnWrong"
            @change="updateSettings({ showAnswerOnWrong: ($event.target as HTMLInputElement).checked })"
          />
          <span class="slider"></span>
        </label>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>默写：必须写出全部替换词</b>
          <span>
            开启后，默写要按词库顺序把该考点词的全部替换词逐个写对（每个替换词一题、精确判定）；关闭时（默认）写出任意一个即通过。
            单模式练习和一轮学习里的默写都遵守这一项。
          </span>
        </div>
        <label class="switch">
          <input
            type="checkbox"
            :checked="appState.settings.recallRequireAll"
            @change="updateSettings({ recallRequireAll: ($event.target as HTMLInputElement).checked })"
          />
          <span class="slider"></span>
        </label>
      </div>
    </section>

    <!-- 外观 -->
    <section class="card card-pad set-section">
      <div class="set-head">
        <span class="set-icon"><AppIcon name="sun" :size="18" /></span>
        <h2>外观</h2>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>主题</b>
          <span>浅色 / 深色 / 跟随系统</span>
        </div>
        <div class="segmented">
          <button type="button" :class="{ active: appState.settings.theme === 'light' }" @click="updateSettings({ theme: 'light' })">
            <AppIcon name="sun" :size="14" /> 浅色
          </button>
          <button type="button" :class="{ active: appState.settings.theme === 'dark' }" @click="updateSettings({ theme: 'dark' })">
            <AppIcon name="moon" :size="14" /> 深色
          </button>
          <button type="button" :class="{ active: appState.settings.theme === 'system' }" @click="updateSettings({ theme: 'system' })">
            跟随系统
          </button>
        </div>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>练习卡片字体大小</b>
          <span>只影响练习页考点词的字号（{{ appState.settings.fontSize }}px）。</span>
          <div class="font-preview" :style="{ fontSize: appState.settings.fontSize + 'px' }">relieve</div>
        </div>
        <input
          class="range"
          type="range"
          min="24"
          max="56"
          step="2"
          :value="appState.settings.fontSize"
          @input="updateSettings({ fontSize: Number(($event.target as HTMLInputElement).value) })"
        />
      </div>
    </section>

    <!-- 声音与发音 -->
    <section class="card card-pad set-section">
      <div class="set-head">
        <span class="set-icon"><AppIcon name="volume" :size="18" /></span>
        <h2>声音与发音</h2>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>英美发音</b>
          <span>使用浏览器自带的语音合成朗读考点词与例句，不需要音频文件。</span>
        </div>
        <div class="row gap-8 wrap">
          <div class="segmented">
            <button type="button" :class="{ active: appState.settings.speechAccent === 'en-US' }" @click="updateSettings({ speechAccent: 'en-US' })">
              美式
            </button>
            <button type="button" :class="{ active: appState.settings.speechAccent === 'en-GB' }" @click="updateSettings({ speechAccent: 'en-GB' })">
              英式
            </button>
          </div>
          <button class="btn btn-sm btn-outline" @click="testVoice"><AppIcon name="speaker" :size="14" /> 试听</button>
        </div>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>自动发音</b>
          <span>进入题目时自动朗读考点词（听写模式始终会自动朗读）。</span>
        </div>
        <label class="switch">
          <input
            type="checkbox"
            :checked="appState.settings.autoSpeak"
            @change="updateSettings({ autoSpeak: ($event.target as HTMLInputElement).checked })"
          />
          <span class="slider"></span>
        </label>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>显示音标</b>
          <span>词条里有音标时才显示（演示词条带音标；自定义词条可在编辑时自行填写，系统不会自动编造）。</span>
        </div>
        <label class="switch">
          <input
            type="checkbox"
            :checked="appState.settings.showPhonetic"
            @change="updateSettings({ showPhonetic: ($event.target as HTMLInputElement).checked })"
          />
          <span class="slider"></span>
        </label>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>键盘音效</b>
          <span>打字时的轻微按键音，以及答对 / 答错提示音（由浏览器实时合成）。</span>
        </div>
        <div class="row gap-8">
          <button class="btn btn-sm btn-outline" @click="testSound"><AppIcon name="volume" :size="14" /> 试听</button>
          <label class="switch">
            <input
              type="checkbox"
              :checked="appState.settings.keyboardSound"
              @change="updateSettings({ keyboardSound: ($event.target as HTMLInputElement).checked })"
            />
            <span class="slider"></span>
          </label>
        </div>
      </div>
    </section>

    <!-- 快捷键 -->
    <section class="card card-pad set-section">
      <div class="set-head">
        <span class="set-icon"><AppIcon name="keyboard" :size="18" /></span>
        <h2>快捷键</h2>
      </div>

      <div class="fixed-key-row">
        <span class="tag tag-primary">固定按键</span>
        <div class="set-text">
          <b><kbd>空格</kbd> 或 <kbd>Enter</kbd> 提交答案 / 进入下一题 / 反馈阶段查看答案</b>
          <span>空格和 Enter 是固定按键，不参与自定义。一轮学习里打带空格的短语（如 lead to）时，短语中间按空格仍会正常输入空格。</span>
        </div>
      </div>

      <div v-for="item in shortcutItems" :key="item.field" class="set-row">
        <div class="set-text">
          <b>{{ item.label }}</b>
          <span>{{ item.desc }}</span>
        </div>
        <div class="row gap-8">
          <kbd class="key-now">{{ formatCombo(appState.settings.shortcuts[item.field]) }}</kbd>
          <button
            class="btn btn-sm"
            :class="listening === item.field ? 'btn-primary' : 'btn-outline'"
            @click="listening === item.field ? stopCapture() : startCapture(item.field)"
          >
            {{ listening === item.field ? '请按新按键…（Esc 取消）' : '修改' }}
          </button>
        </div>
      </div>

      <p class="tiny faint set-note">
        <AppIcon name="info" :size="13" />
        提示：在输入框里打字时，单字母 / 符号类的快捷键不会触发（避免“打 f 就收藏”）；带 Ctrl、Alt 的组合键随时可用。Esc 用于取消按键录制；如果要重新指定“显示答案”，可先用 Tab 等非 Esc 键替换，再把旧键改给别人。
      </p>
    </section>

    <!-- 数据与备份 -->
    <section class="card card-pad set-section">
      <div class="set-head">
        <span class="set-icon"><AppIcon name="database" :size="18" /></span>
        <h2>数据与备份</h2>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>导出完整备份</b>
          <span>把全部词库、学习记录（错词本、收藏、已掌握、复习进度）、已保存的完整学习报告、设置和每日统计导出成一个 JSON 文件。换设备或换浏览器时用它恢复。</span>
        </div>
        <button class="btn btn-primary" @click="exportBackup"><AppIcon name="save" :size="15" /> 导出备份</button>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>恢复备份</b>
          <span>选择之前导出的 SynType 备份 JSON。恢复会覆盖当前全部数据，请先导出当前备份。</span>
        </div>
        <div>
          <button class="btn btn-outline" @click="pickBackup"><AppIcon name="upload" :size="15" /> 选择备份文件</button>
          <input ref="backupInput" type="file" accept=".json,application/json" class="sr-input" @change="onBackupFile" />
        </div>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>清除所有学习记录</b>
          <span>清空错词本、收藏、已掌握、复习进度、学习统计、每日用时、未学完草稿和已保存的学习报告；词库与设置保留。</span>
        </div>
        <button class="btn btn-outline" @click="onClearRecords"><AppIcon name="refresh" :size="15" /> 清除学习记录</button>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>重置演示词典</b>
          <span>把“演示词典（示例数据）”恢复成初始的 16 个示例词条。</span>
        </div>
        <button class="btn btn-outline" @click="onResetDemo"><AppIcon name="refresh" :size="15" /> 重置演示词典</button>
      </div>

      <div class="set-row">
        <div class="set-text">
          <b>恢复出厂设置</b>
          <span>清除全部词库、学习记录、设置和统计，并回到初始演示词典。无法撤销。</span>
        </div>
        <button class="btn btn-danger" @click="onResetAll"><AppIcon name="trash" :size="15" /> 清除全部数据</button>
      </div>

      <p v-if="storageInfo" class="tiny faint set-note">{{ storageInfo }} · 数据通过 IndexedDB 保存在本机浏览器，清除浏览器网站数据会一并清空，请定期导出备份。</p>
    </section>

    <!-- 关于 -->
    <section class="card card-pad set-section">
      <div class="set-head">
        <span class="set-icon"><AppIcon name="info" :size="18" /></span>
        <h2>关于 SynType</h2>
      </div>
      <p class="about-text">
        SynType 是一个本地优先的「英语阅读与听力高频同义替换训练」工具：看到考点词，先写出它的高频替换词，再看答案。
      </p>
      <p class="about-text">
        界面风格与交互参考了开源项目
        <a href="https://github.com/zyronon/TypeWords" target="_blank" rel="noopener noreferrer">TypeWords</a>
        的设计思路；SynType 是独立项目，并非 TypeWords 官方产品，也未使用其 Logo。
      </p>
      <p class="about-text">
        内置的“演示词典”是示例数据，用于演示功能，<b>不是官方真题词库</b>，也不代表任何考试的真实命中率。来源、频率等无法核实的信息请保持留空。
      </p>
      <p class="about-text faint">版本 1.0.0 · 无需登录 · 不依赖付费接口 · 词库与学习记录只保存在当前浏览器</p>
      <div class="row gap-10 wrap" style="margin-top: 12px">
        <router-link to="/guide" class="btn btn-outline btn-sm"><AppIcon name="book" :size="14" /> 打开使用说明</router-link>
      </div>
    </section>
  </div>
</template>

<style scoped>
.page-head h1 {
  font-size: 24px;
  font-weight: 800;
  margin-bottom: 2px;
}
.set-section {
  margin-bottom: 16px;
  padding: 20px 22px;
}
.set-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 6px;
}
.set-head h2 {
  font-size: 16.5px;
  font-weight: 700;
}
.set-icon {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: var(--primary-soft);
  color: var(--primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.set-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 14px 0;
  border-top: 1px solid var(--border);
}
.set-head + .set-row {
  border-top: none;
}
.set-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.set-text b {
  font-size: 14px;
  font-weight: 600;
}
.set-text span {
  font-size: 12.5px;
  color: var(--text-3);
  line-height: 1.55;
}
.set-select {
  width: 110px;
  flex: none;
}
.segmented {
  display: inline-flex;
  background: var(--surface-3);
  border-radius: 999px;
  padding: 3px;
  gap: 2px;
  flex: none;
}
.segmented button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: none;
  background: transparent;
  color: var(--text-2);
  font-weight: 600;
  font-size: 13px;
  padding: 5px 12px;
  border-radius: 999px;
  white-space: nowrap;
  transition: background 0.15s ease, color 0.15s ease;
}
.segmented button.active {
  background: var(--surface);
  color: var(--primary);
  box-shadow: var(--shadow-sm);
}
.font-preview {
  margin-top: 8px;
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1.2;
  color: var(--text);
}
.range {
  width: 180px;
  accent-color: var(--primary);
  flex: none;
}
.fixed-key-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 0 14px;
  border-top: 1px solid var(--border);
  margin-top: 6px;
}
.fixed-key-row .tag {
  flex: none;
  margin-top: 1px;
}
.key-now {
  min-width: 54px;
  text-align: center;
  font-weight: 700;
  font-size: 13px;
  padding: 4px 10px;
}
.set-note {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin-top: 10px;
  line-height: 1.6;
}
.set-note :deep(.app-icon) {
  margin-top: 3px;
  flex: none;
}
.sr-input {
  display: none;
}
.about-text {
  font-size: 13.5px;
  color: var(--text-2);
  line-height: 1.75;
  margin-top: 6px;
}
@media (max-width: 640px) {
  .set-row {
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
  }
  .range {
    width: 100%;
  }
  .font-preview {
    margin-bottom: 4px;
  }
}
</style>
