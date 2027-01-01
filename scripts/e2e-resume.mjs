/**
 * 「中途退出接着学 + 完整学习报告 + 自动保存开关」端到端验证：
 * 1) 设置默认开启自动保存；中途保存并退出回首页，不出结果页、不生成报告；
 * 2) 刷新首页草稿仍在；点「接着上次继续学」回到原题原反馈；在学习页刷新也能恢复；直接关掉页面去别的页面同样保留；
 * 3) 板块结算页刷新也能恢复；跨到下一环节再退出，进度位置准确；最后一遍复习没走完前报告数始终为 0；
 * 4) 整轮全部走完后：生成完整报告、自动保存 1 份、草稿清空；刷新结果页不丢；报告页列表与详情可看；
 * 5) 关闭自动保存：完整走完仍出结果页但不自动存列表，可手动保存；不存在的 done 链接不会误开新轮；
 * 6) 手机 390px 下首页接着学卡片、学习报告页均无横向溢出；页面错误 0。
 * 运行：npm run build && node scripts/run-e2e.mjs e2e-resume.mjs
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
// 无头 Chrome 在部分页面切换后 rAF 停转会让 page.waitForSelector 的 raf 轮询卡死；
// 改用 locator.waitFor（按毫秒定时轮询），行为等价且稳定。
page.waitForSelector = async (sel, opts = {}) => {
  const timeout = opts.timeout ?? 30000
  const wantAttached = opts.state === 'attached'
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const ok = await page
      .evaluate(
        ([s, attachedOnly]) => {
          const el = document.querySelector(s)
          if (!el) return false
          if (attachedOnly) return true
          const r = el.getBoundingClientRect()
          const cs = getComputedStyle(el)
          return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'
        },
        [sel, wantAttached],
      )
      .catch(() => false)
    if (ok) return
    await new Promise((r) => setTimeout(r, 100))
  }
  const bodyText = await page.evaluate(() => document.body.innerText).catch(() => '')
  throw new Error('waitForSelector 超时：' + sel + ' url=' + page.url() + ' body=' + String(bodyText).replace(/\s+/g, ' ').slice(0, 360))
}

const fail = (m) => { throw new Error(m) }
const wait = (ms) => page.waitForTimeout(ms)
const txt = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim()
const shot = async (name, fullPage = false) => {
  await page.screenshot({ path: resolve(SHOTS, `resume-${name}.png`), fullPage })
}

async function readKv(key) {
  return page.evaluate(
    (k) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('syntype-db')
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('kv', 'readonly').objectStore('kv').get(k)
          get.onsuccess = () => { resolve(get.result?.value ?? null); db.close() }
          get.onerror = () => reject(get.error)
        }
        req.onerror = () => reject(req.error)
      }),
    key,
  )
}
const reportsCount = async () => ((await readKv('roundReports')) || []).length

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

async function answerOne(map) {
  await page.waitForSelector('.rq-card:not(.is-feedback)', { timeout: 8000 })
  await wait(100)
  const ans = await currentAnswer(map)
  await page.locator('.wt-line').click()
  await wait(30)
  await page.keyboard.type(ans, { delay: 15 })
  await page.keyboard.press('Space')
  await page.waitForSelector('.rq-feedback', { timeout: 6000 })
  await wait(100)
  const fb = await txt('.rq-feedback')
  if (!fb.includes('命中：' + ans)) fail(`题目未命中，期望 ${ans}，反馈：${fb.slice(0, 100)}`)
  return { fb, ans }
}

async function advanceAfterFeedback() {
  await page.keyboard.press('Space')
  const start = Date.now()
  while (Date.now() - start < 6000) {
    if (await page.locator('.stage-done').count()) { await wait(250); return 'stage-done' }
    if (await page.locator('.rr-card').count()) { await wait(250); return 'result' }
    if (await page.locator('.rq-card:not(.is-feedback)').count()) { await wait(250); return 'next' }
    await wait(80)
  }
  fail('推进超时')
}

async function runWholeStage(expectedCount, map) {
  for (let i = 0; i < expectedCount; i++) {
    await answerOne(map)
    const where = await advanceAfterFeedback()
    if (i < expectedCount - 1 && where !== 'next') fail(`第 ${i + 1} 题后提前离开环节：${where}`)
    if (i === expectedCount - 1 && where === 'next') fail('走完环节后没有进入结算或结果页')
  }
}

async function setHomeParams(size, review) {
  await page.goto(BASE + '/#/', { waitUntil: 'networkidle' })
  await page.waitForSelector('.learn-params-box')
  await page.locator('.setup-grid select').first().selectOption('dict-demo')
  const input = page.locator('#home-group-size')
  await input.fill(String(size))
  await input.dispatchEvent('change')
  await page.locator('#home-review-rounds').selectOption(String(review))
  await wait(200)
}

try {
  // 1) 默认自动保存开启
  await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle' })
  await page.waitForSelector('#setting-auto-save-report')
  if (!(await page.locator('#auto-save-round-report').isChecked())) fail('自动保存学习报告默认应开启')

  // 2) 1 个考点词 + 1 倍复习 -> 共 4 环节
  await setHomeParams(1, 1)
  await page.locator('.round-card button', { hasText: '开始一轮学习' }).click()
  await page.waitForSelector('.rq-card', { timeout: 8000 })
  if (!page.url().includes('rid=')) fail('开始后 URL 应带本轮 rid：' + page.url())
  const map = await sideMap()

  await answerOne(map) // 第 1 题
  await advanceAfterFeedback()
  const second = await answerOne(map) // 第 2 题停在反馈页
  await wait(200)
  const draftBeforeExit = await readKv('roundDraft')
  if (draftBeforeExit?.phase !== 'feedback') fail('作答时草稿应自动保存为 feedback 阶段')

  await page.locator('.exit-round-btn').click()
  await page.waitForSelector('#resume-round-card', { timeout: 8000 })
  if (await page.locator('.rr-card').count()) fail('中途退出后不应出现结果页')
  if ((await reportsCount()) !== 0) fail('中途退出后不应生成报告')
  await shot('01-home-draft-card', true)

  // 3) 刷新首页草稿仍在；点接着学回到原题原反馈
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('#resume-round-card')
  const cardText = await txt('#resume-round-card')
  if (!cardText.includes('跟写') || !cardText.includes('2 / 4 题')) fail('首页接着学卡片信息不对：' + cardText)
  await page.locator('#resume-round-btn').click()
  await page.waitForSelector('.rq-feedback', { timeout: 8000 })
  await wait(250)
  const fbAfterResume = await txt('.rq-feedback')
  if (!fbAfterResume.includes('命中：' + second.ans)) fail('接着学没有回到第 2 题的反馈：' + fbAfterResume)
  if (!(await txt('.round-bottom .rb-count')).includes('2 / 4 题')) fail('接着学后底部进度不是 2/4：' + (await txt('.round-bottom .rb-count')))
  console.log('PASS 中途退出不生成报告，刷新首页后接着学回到原题反馈')

  // 4) 直接刷新学习页（URL 带 rid）也恢复同一道题
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('.rq-feedback', { timeout: 8000 })
  if (!(await txt('.rq-feedback')).includes('命中：' + second.ans)) fail('学习页刷新后未恢复到同一题反馈')

  // 5) 从恢复的第 2 题反馈页推进到第 3 题，走完跟写 -> 板块结算页刷新恢复 -> 进入下一环节退出
  await advanceAfterFeedback()
  const map2 = await sideMap()
  for (let i = 0; i < 2; i++) {
    await answerOne(map2)
    const where = await advanceAfterFeedback()
    if (i === 0 && where !== 'next') fail('跟写第 3 题后不应提前结束环节')
    if (i === 1 && where !== 'stage-done') fail('跟写第 4 题后应到结算页，实际 ' + where)
  }
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('.stage-done', { timeout: 8000 })
  if (!(await txt('.stage-done h2')).includes('跟写板块完成')) fail('结算页刷新后未恢复跟写结算')

  await page.locator('.sd-next button').click()
  await page.waitForSelector('.rq-card', { timeout: 8000 })
  await page.locator('.exit-round-btn').click()
  await page.waitForSelector('#resume-round-card')
  if (!(await txt('#resume-round-card .resume-desc')).includes('默写')) fail('进入默写后退出，卡片未显示默写：' + (await txt('#resume-round-card')))

  // 6) 走完默写、听写、复习前 2 题；复习未走完前报告数仍是 0
  await page.locator('#resume-round-btn').click()
  await page.waitForSelector('.rq-card', { timeout: 8000 })
  await runWholeStage(1, await sideMap()) // 默写（1 个考点词 1 题）
  await page.locator('.sd-next button').click()
  await page.waitForSelector('.rq-card')
  await runWholeStage(4, await sideMap()) // 听写 4 题
  await page.locator('.sd-next button').click()
  await page.waitForSelector('.rq-card')
  await answerOne(await sideMap())
  await advanceAfterFeedback()
  await answerOne(await sideMap())
  await advanceAfterFeedback()
  if ((await reportsCount()) !== 0) fail('复习还没走完就生成了报告')

  // 用左上角返回（带确认框，dialog 自动 accept）中途退出
  await page.locator('.round-top .icon-btn').first().click()
  await page.waitForSelector('#resume-round-card', { timeout: 8000 })
  if ((await reportsCount()) !== 0) fail('左上角中途退出后不应有报告')
  await shot('02-home-draft-review', true)

  // 7) 接着学把复习最后几题走完 -> 整轮完成 -> 完整报告 + 自动保存 1 份 + 草稿清空
  await page.locator('#resume-round-btn').click()
  await page.waitForSelector('.round-page')
  let guard = 0
  while (guard++ < 40) {
    if (await page.locator('.rr-card').count()) break
    if (await page.locator('.rq-card.is-feedback').count()) {
      await advanceAfterFeedback()
      continue
    }
    if (await page.locator('.stage-done').count()) fail('最后一环节不应出现结算页而应直接进结果页')
    await answerOne(await sideMap())
    await advanceAfterFeedback()
  }
  await page.waitForSelector('.rr-card', { state: 'attached', timeout: 8000 })
  await wait(400)
  if (!(await txt('.rr-card')).includes('本轮学习完成')) fail('整轮完成后没有显示本轮学习完成')
  if (!(await page.locator('.report-save-bar.saved').count())) fail('开启自动保存时结果页应显示报告已保存')
  const rows = await page.locator('.stage-table tbody tr').count()
  if (rows !== 4) fail('完整报告环节表应有 4 行，实际 ' + rows)
  if ((await reportsCount()) !== 1) fail('整轮完成后应自动保存 1 份报告，实际 ' + (await reportsCount()))
  if ((await readKv('roundDraft')) !== null) fail('整轮完成后草稿应被清除')
  await shot('03-complete-result-saved')

  // 8) 刷新结果页仍显示报告（不会突然变成新一轮题目）
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('.rr-card', { state: 'attached', timeout: 8000 })
  if (await page.locator('.rq-card').count()) fail('刷新已完成的报告页不应自动开始新一轮')
  if ((await page.locator('.stage-table tbody tr').count()) !== 4) fail('刷新后的完整报告表格行数不对')

  // 9) 进入学习报告列表与详情
  await page.locator('.report-save-bar a').click()
  await page.waitForSelector('.report-detail', { timeout: 8000 })
  if (!(await txt('.report-detail')).includes('已完整学完 4 / 4 环节')) fail('报告详情未显示 4/4 环节完成')
  await shot('04-report-detail', true)
  await page.getByRole('button', { name: /返回报告列表/ }).click()
  await page.waitForSelector('.report-item')
  if ((await page.locator('.report-item').count()) !== 1) fail('报告列表应只有 1 份')

  // 10) 关闭自动保存：完整走完仍显示完整报告，但不自动入库，可手动保存
  await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle' })
  await page.locator('#setting-auto-save-report .slider').click()
  await wait(250)
  if (await page.locator('#auto-save-round-report').isChecked()) fail('自动保存开关应已关闭')
  await setHomeParams(1, 0) // 0 倍：跟写4 -> 默写1 -> 听写4 -> 结果
  if (await page.locator('#resume-round-card').count()) fail('上一轮已完成后首页不应还有接着学草稿卡')
  await page.locator('.round-card button', { hasText: '开始一轮学习' }).click()
  await page.waitForSelector('.rq-card', { timeout: 8000 })
  await runWholeStage(4, await sideMap())
  await page.locator('.sd-next button').click()
  await page.waitForSelector('.rq-card')
  await runWholeStage(1, await sideMap())
  await page.locator('.sd-next button').click()
  await page.waitForSelector('.rq-card')
  await runWholeStage(4, await sideMap())
  await page.waitForSelector('.rr-card', { timeout: 8000 })
  await wait(350)
  if (await page.locator('.report-save-bar.saved').count()) fail('关闭自动保存后不应显示已自动保存')
  if (!(await page.locator('#save-report-manual').count())) fail('关闭自动保存后结果页应有手动保存按钮')
  if ((await reportsCount()) !== 1) fail('关闭自动保存后不应自动写入新报告')
  await shot('05-autosave-off-manual-btn')
  await page.locator('#save-report-manual').click()
  await page.waitForSelector('.report-save-bar.saved', { timeout: 5000 })
  if ((await reportsCount()) !== 2) fail('手动保存后报告数应变为 2')
  console.log('PASS 自动保存开关关闭时不自动入库、可手动保存')

  // 11) 不存在的 done 报告链接：给提示而不是误开新一轮
  await page.goto(BASE + '/#/round?plan=smart&done=not-exists', { waitUntil: 'networkidle' })
  await page.waitForSelector('.empty-card', { timeout: 8000 })
  if (await page.locator('.rq-card').count()) fail('无效 done 链接不应自动开始新一轮')

  // 12) 手机端：首页接着学卡片 + 报告页无横向溢出
  await setHomeParams(1, 1)
  await page.locator('.round-card button', { hasText: '开始一轮学习' }).click()
  await page.waitForSelector('.rq-card')
  await page.locator('.exit-round-btn').click()
  await page.waitForSelector('#resume-round-card')
  await page.setViewportSize({ width: 390, height: 844 })
  await wait(300)
  const overflowHome = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  if (overflowHome > 1) fail('手机端首页接着学卡片横向溢出：' + overflowHome)
  await page.goto(BASE + '/#/reports', { waitUntil: 'networkidle' })
  await page.waitForSelector('.report-item')
  await wait(250)
  const overflowReports = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  if (overflowReports > 1) fail('手机端学习报告页横向溢出：' + overflowReports)
  await shot('06-mobile-reports')
  if (errors.length) fail('页面出现报错：\n' + errors.join('\n'))
  console.log('e2e-resume 全部通过；页面错误 0')
} catch (e) {
  console.error('e2e-resume 失败：', e)
  if (errors.length) console.error('页面错误：\n' + errors.join('\n'))
  process.exitCode = 1
} finally {
  await browser.close()
}
