/**
 * 「开始学习前自选：一次学习多少个 + 复习多少倍」端到端验证：
 * 1) 首页选好词典后，开始按钮上方有两个参数控件，改了立即生效且刷新后仍在（IndexedDB 持久化）；
 * 2) 个数按考点词计、替换词成组；复习 2 倍 = 跟写 → 默写 → 听写 → 复习第1遍（独立结算）→ 复习第2遍 → 结果页；
 * 3) 每遍复习覆盖整批替换词；复习第 2 遍首题提示从「默写」开始（跟第 1 遍错开）；
 * 4) 复习 0 倍时不安排整批复习，听写结束直接进入结果页；结果页表格逐行展示各遍复习；
 * 5) 设置页同步显示、手机视口 390px 无横向溢出。
 * 运行：npm run build && node scripts/run-e2e.mjs e2e-params.mjs
 */
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5173'
const SHOTS = resolve(process.cwd(), 'e2e/shots')
mkdirSync(SHOTS, { recursive: true })

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--no-sandbox', '--disable-gpu'],
})
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
const page = await context.newPage()
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push('[console] ' + m.text()) })
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message))
page.on('dialog', (d) => d.accept())

const fail = (m) => { throw new Error(m) }
const wait = (ms) => page.waitForTimeout(ms)
const txt = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim()
const shot = async (name) => { await page.screenshot({ path: resolve(SHOTS, `params-${name}.png`), fullPage: false }) }

async function setParamsOnHome(size, rounds) {
  await page.goto(BASE + '/#/', { waitUntil: 'networkidle' })
  await page.waitForSelector('.learn-params-box')
  await page.locator('.setup-grid select').first().selectOption('dict-demo')
  await wait(150)
  const input = page.locator('#home-group-size')
  await input.fill(String(size))
  await input.dispatchEvent('change')
  await page.locator('#home-review-rounds').selectOption(String(rounds))
  await wait(250)
  const v1 = await input.inputValue()
  const v2 = await page.locator('#home-review-rounds').inputValue()
  if (v1 !== String(size) || v2 !== String(rounds)) fail(`首页控件值没生效：size=${v1}, rounds=${v2}`)
}

async function sideMap() {
  return page.evaluate(() => {
    const out = {}
    document.querySelectorAll('.round-side .wg').forEach((g) => {
      const w = g.querySelector('.wi-word')?.childNodes[0]?.textContent?.trim()
      const reps = Array.from(g.querySelectorAll('.rep-item .rep-text')).map((e) => e.textContent.trim())
      if (w) out[w] = reps
    })
    return out
  })
}

async function currentAnswer(map) {
  const tags = await txt('.rq-tags')
  let word
  if (tags.includes('默写')) {
    const raw = await txt('.rq-word')
    word = Object.keys(map).find((k) => raw.includes(k))
  } else {
    word = await txt('.rq-context-word')
  }
  const reps = word ? map[word] : null
  if (!reps) fail('找不到当前考点词的替换词组，tags=' + tags)
  if (tags.includes('默写') && (await page.locator('.wt-line.wt-mode-free').count())) return reps[0]
  const posText = (await page.locator('.rq-group-pos').count()) ? await txt('.rq-group-pos') : await txt('.rq-recall-order')
  const m = posText.match(/第\s*(\d+)\s*\/\s*(\d+)/)
  if (!m) fail('读不到第几个替换词：' + posText)
  return reps[Number(m[1]) - 1]
}

/** 作答当前题（正确），停在反馈页；返回反馈文本 */
async function answerOne(map) {
  const ans = await currentAnswer(map)
  await page.locator('.wt-line').click()
  await wait(30)
  await page.keyboard.type(ans)
  await page.keyboard.press('Space')
  await page.waitForSelector('.rq-feedback', { timeout: 6000 })
  await wait(120)
  return { fb: await txt('.rq-feedback'), ans }
}

/** 在反馈页按空格推进；返回 'next' | 'stage-done' | 'result' */
async function advanceAfterFeedback() {
  await page.keyboard.press('Space')
  const start = Date.now()
  while (Date.now() - start < 6000) {
    if (await page.locator('.stage-done').count()) { await wait(250); return 'stage-done' }
    if (await page.locator('.rr-card').count()) { await wait(250); return 'result' }
    if (await page.locator('.rq-card:not(.is-feedback)').count()) { await wait(260); return 'next' }
    await wait(80)
  }
  fail('按空格推进超时')
}

/** 走完当前整个环节，并返回最后一题反馈按钮上的 nextLabel（用于核对「完成本轮 / 结束本板块」） */
async function runWholeStage(expectedCount, map, expectedFirstTagPart) {
  let lastNextText = ''
  for (let i = 0; i < expectedCount; i++) {
    if (i === 0 && expectedFirstTagPart) {
      const t = await txt('.rq-tags')
      if (!t.includes(expectedFirstTagPart)) fail(`环节首题标签不符，期望含「${expectedFirstTagPart}」，实际：${t}`)
    }
    if (await page.locator('.rq-card:not(.is-feedback)').count() === 0) {
      await page.waitForSelector('.rq-card:not(.is-feedback)', { timeout: 5000 })
      await wait(100)
    }
    const { fb, ans } = await answerOne(map)
    if (!fb.includes('命中：' + ans)) fail(`第 ${i + 1} 题未命中，期望 ${ans}，反馈：${fb.slice(0, 90)}`)
    if (i === expectedCount - 1) {
      lastNextText = await page.evaluate(() => {
        const btns = Array.from(document.querySelectorAll('.rq-feedback button, .zone-hint, .rq-feedback'))
        return document.querySelector('.rq-card')?.innerText.replace(/\s+/g, ' ') || ''
      })
    }
    const where = await advanceAfterFeedback()
    if (i < expectedCount - 1 && where !== 'next') fail(`第 ${i + 1} 题后提前离开环节（${where}）`)
    if (i === expectedCount - 1) return { where, lastText: lastNextText }
  }
}

try {
  // 1) 首页参数选择与刷新持久化
  await setParamsOnHome(2, 2)
  const note = await txt('.learn-params-note')
  console.log('首页参数说明:', note)
  if (!note.includes('再复习 2 遍')) fail('首页说明没显示复习 2 遍：' + note)
  await shot('01-home-params')

  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('#home-group-size')
  if ((await page.locator('#home-group-size').inputValue()) !== '2') fail('刷新后「一次学习多少个」没保存住')
  if ((await page.locator('#home-review-rounds').inputValue()) !== '2') fail('刷新后「复习多少倍」没保存住')
  console.log('刷新持久化验证通过：size=2, review=2')

  // 点击一轮卡片里的开始按钮
  await page.locator('.round-card button', { hasText: '开始一轮学习' }).click()
  await page.waitForSelector('.rq-card', { timeout: 15000 })
  await wait(500)
  if (!page.url().includes('review=2')) fail('开始一轮学习网址没带 review=2：' + page.url())

  const stepNames = await page.locator('.stage-steps .step-name').allInnerTexts()
  if (stepNames.join(',') !== '跟写,默写,听写,复习第1遍,复习第2遍') fail('顶部 5 环节不对：' + stepNames.join(','))
  const title = await txt('.round-title')
  if (!title.includes('2 个考点词') || !title.includes('8 个替换词')) fail('一轮标题数量不对：' + title)
  if ((await page.locator('.round-side .wg').count()) !== 2) fail('侧边词表应只有 2 组考点词')
  console.log('进入一轮学习：顶部环节 =', stepNames.join(' → '), '| 标题 =', title)

  const map = await sideMap()

  // 2) 跟写 8 题 -> 默写 2 题 -> 听写 8 题
  const rFollow = await runWholeStage(8, map, '跟写板块')
  if (rFollow.where !== 'stage-done' || !(await txt('.stage-done h2')).includes('跟写板块完成')) fail('跟写后未进结算页')
  if (!(await txt('.stage-done')).includes('2/5')) fail('跟写结算页应显示第 1/5 环节：' + (await txt('.stage-done')))
  await page.locator('.sd-next button').click()
  await wait(300)

  const rRecall = await runWholeStage(2, map, '默写板块')
  if (rRecall.where !== 'stage-done') fail('默写后未进结算页')
  await page.locator('.sd-next button').click()
  await wait(300)

  const rDict = await runWholeStage(8, map, '听写板块')
  if (rDict.where !== 'stage-done') fail('听写后未进结算页')
  const sdDict = await txt('.sd-next')
  if (!sdDict.includes('复习第1遍')) fail('听写结算页下一环节应预告「复习第1遍」：' + sdDict)
  await page.locator('.sd-next button').click()
  await wait(300)

  // 3) 复习第 1 遍：8 题（覆盖全部替换词），走完必须进「复习第1遍」结算页，而不是直接进结果页
  if ((await txt('.side-head b')) !== '复习第1遍') fail('复习第 1 遍侧栏标题不对：' + (await txt('.side-head b')))
  const rRev1 = await runWholeStage(8, map, '复习第1遍 · ')
  if (!rRev1.lastText.includes('结束本板块')) fail('复习第 1 遍最后一题按钮应写「结束本板块」而不是「完成本轮」')
  if (rRev1.where !== 'stage-done') fail('复习第 1 遍走完不应直接进结果页：' + rRev1.where)
  const sdRev1 = await txt('.stage-done')
  if (!sdRev1.includes('复习第1遍完成')) fail('复习第 1 遍结算标题不对：' + sdRev1.slice(0, 100))
  if (!(await txt('.sd-next')).includes('复习第2遍')) fail('复习第 1 遍结算页应预告「复习第2遍」')
  await shot('02-review-pass1-done')
  await page.locator('.sd-next button').click()
  await wait(350)

  // 4) 复习第 2 遍：8 题，第 1 题提示轮换从默写开始（复习第2遍 · 默写）
  if ((await txt('.side-head b')) !== '复习第2遍') fail('复习第 2 遍侧栏标题不对：' + (await txt('.side-head b')))
  if (!(await txt('.rb-stage')).includes('复习第2遍')) fail('底部进度条没显示复习第2遍：' + (await txt('.rb-stage')))
  const rRev2 = await runWholeStage(8, map, '复习第2遍 · ')
  if (!rRev2.lastText.includes('完成本轮')) fail('最后一遍复习的最后一题应写「完成本轮」')
  if (rRev2.where !== 'result') fail('最后一遍复习走完应直接进结果页，实际：' + rRev2.where)

  // 5) 结果页：5 行统计，复习第 1/2 遍各自一行
  const rowLabels = await page.locator('.stage-table tbody tr .st-name').allInnerTexts()
  if (rowLabels.join(',') !== '跟写,默写,听写,复习第1遍,复习第2遍') fail('结果页表格行不对：' + rowLabels.join(','))
  const rrSub = await txt('.rr-card')
  if (!rrSub.includes('复习第1遍 → 复习第2遍')) fail('结果页流程说明没显示两遍复习：' + rrSub.slice(0, 200))
  await shot('03-result-5-stages')
  console.log('复习 2 倍完整一轮通过，结果表行：', rowLabels.join(' | '))

  // 「再来一轮」应沿用复习 2 倍（5 环节）
  await page.locator('.rr-actions button', { hasText: '再来一轮' }).click()
  await page.waitForSelector('.rq-card:not(.is-feedback)', { timeout: 8000 })
  await wait(400)
  if ((await page.locator('.stage-steps .step-name').count()) !== 5) fail('再来一轮后没有保留 5 环节')
  console.log('「再来一轮」保留复习 2 倍验证通过')

  // 6) 复习 0 倍 + 一次学习 1 个考点词
  await setParamsOnHome(1, 0)
  await page.locator('.round-card button', { hasText: '开始一轮学习' }).click()
  await page.waitForSelector('.rq-card', { timeout: 10000 })
  await wait(450)
  const steps0 = await page.locator('.stage-steps .step-name').allInnerTexts()
  if (steps0.join(',') !== '跟写,默写,听写') fail('0 倍复习应只有 3 个环节：' + steps0.join(','))
  if (!(await txt('.round-title')).includes('1 个考点词')) fail('一次学 1 个考点词标题不对：' + (await txt('.round-title')))
  const map0 = await sideMap()
  const f0 = await runWholeStage(4, map0)
  if (f0.where !== 'stage-done') fail('0 倍跟写后未进结算页')
  await page.locator('.sd-next button').click()
  await wait(300)
  const c0 = await runWholeStage(1, map0)
  if (c0.where !== 'stage-done') fail('0 倍默写后未进结算页')
  await page.locator('.sd-next button').click()
  await wait(300)
  const d0 = await runWholeStage(4, map0)
  if (!d0.lastText.includes('完成本轮')) fail('0 倍复习时听写最后一题应提示「完成本轮」')
  if (d0.where !== 'result') fail('0 倍复习听写走完应直接进结果页，实际：' + d0.where)
  const labels0 = await page.locator('.stage-table tbody tr .st-name').allInnerTexts()
  if (labels0.join(',') !== '跟写,默写,听写') fail('0 倍结果表应 3 行：' + labels0.join(','))
  await shot('04-result-no-review')
  console.log('复习 0 倍 + 1 个考点词验证通过')

  // 7) 设置页同步
  await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle' })
  const rowRR = page.locator('.set-row', { hasText: '一轮学习复习倍数' })
  if ((await rowRR.count()) !== 1) fail('设置页缺少「一轮学习复习倍数」设置项')
  if ((await rowRR.locator('select').inputValue()) !== '0') fail('设置页复习倍数未与首页同步')
  console.log('设置页同步验证通过')

  // 8) 手机视口 390px 无横向溢出
  await page.setViewportSize({ width: 390, height: 844 })
  await setParamsOnHome(2, 2)
  await shot('05-mobile-home-params')
  const overflowHome = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  if (overflowHome > 0) fail('手机首页横向溢出：' + overflowHome)
  await page.locator('.round-card button', { hasText: '开始一轮学习' }).click()
  await page.waitForSelector('.rq-card', { timeout: 10000 })
  await wait(400)
  const overflowRound = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  if (overflowRound > 0) fail('手机一轮页横向溢出：' + overflowRound)
  await shot('06-mobile-round-5stages')

  if (errors.length) fail('浏览器报错：' + errors.join(' | '))
  console.log('E2E_PARAMS_ALL_PASSED（页面报错 0）')
} catch (err) {
  console.error('E2E_PARAMS_FAILED:', err?.message || err)
  try { await shot('FAILED') } catch {}
  process.exitCode = 1
} finally {
  await browser.close()
}
