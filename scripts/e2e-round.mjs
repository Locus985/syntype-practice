/**
 * 一轮学习（跟写 → 默写 → 听写 → 复习）端到端验证：
 * 用本机 Chrome（playwright-core，无头模式）真实走完一整轮，重点验证：
 * 1) 同一考点词的替换词成组连续出题（跟写 / 听写 / 复习每组 4 个替换词连着来）；
 * 2) 直接在单词行上打字（没有下方拼写框）：逐字变绿 / 标红、听写与默写用下划线占位、默写任意一个的空书写线；
 * 3) 右侧词表按考点词分组列出全部替换词，逐条打勾 / 标错；
 * 4) 默写“必须写出全部替换词”开启后按顺序逐个精确判定；
 * 5) 错词本联动、只练本轮错词、中途结束、手机视口、深色主题。
 * 运行：node scripts/e2e-round.mjs   （需要先启动 npm run dev）
 */
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5173'
const SHOTS = resolve(process.cwd(), 'e2e/shots')
mkdirSync(SHOTS, { recursive: true })

/** 演示词典（演示数据）前 5 个考点词的全部替换词（按词库顺序） */
const REPS = {
  relieve: ['ease', 'alleviate', 'reduce', 'lessen'],
  important: ['crucial', 'vital', 'significant', 'essential'],
  cause: ['lead to', 'result in', 'bring about', 'give rise to'],
  increase: ['rise', 'grow', 'climb', 'surge'],
  decrease: ['decline', 'drop', 'fall', 'shrink'],
  rare: ['scarce', 'uncommon', 'infrequent'],
}
const WORDS_5 = ['relieve', 'important', 'cause', 'increase', 'decrease']

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'],
})
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
const page = await context.newPage()
const errors = []
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('[console] ' + m.text())
})
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message))
page.on('dialog', (d) => d.accept())

let step = 0
const shot = async (p, name) => {
  step++
  const file = resolve(SHOTS, `round2-${String(step).padStart(2, '0')}-${name}.png`)
  await p.screenshot({ path: file, fullPage: false })
  console.log('  screenshot:', file.replace(process.cwd(), '.'))
}
const wait = (ms) => page.waitForTimeout(ms)
const fail = (msg) => {
  throw new Error(msg)
}
const txt = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim()
const readKv = async (key) =>
  page.evaluate(
    (k) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('syntype-db')
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('kv', 'readonly').objectStore('kv').get(k)
          get.onsuccess = () => {
            resolve(get.result?.value ?? null)
            db.close()
          }
          get.onerror = () => reject(get.error)
        }
        req.onerror = () => reject(req.error)
      }),
    key,
  )

/** 当前题单词行上每一格（字符 + 样式类） */
const cells = () =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('.wt-line .wt-c')).map((e) => ({ ch: e.textContent, cls: e.className })),
  )
const cellText = async () => (await cells()).map((c) => c.ch).join('')
const countCls = (cls) => page.locator(`.wt-line .wt-c.${cls}`).count()

/** 点一下单词行（把焦点放回隐藏输入框），把字一个个敲进去 */
async function typeOnWord(text) {
  await page.locator('.wt-line').click()
  await wait(40)
  await page.keyboard.type(text)
}
/** 提交当前答案，等反馈区出现 */
async function submitText(text) {
  await typeOnWord(text)
  await page.keyboard.press('Enter')
  await page.waitForSelector('.rq-feedback', { timeout: 5000 })
  await wait(160)
  return txt('.rq-feedback')
}

/** 反馈区按 Enter，等下一题的作答区或板块结算页 / 结果页出现 */
async function nextFromFeedback() {
  await page.keyboard.press('Enter')
  const start = Date.now()
  while (Date.now() - start < 6000) {
    if (await page.locator('.stage-done').count()) {
      await wait(280)
      return '.stage-done'
    }
    if (await page.locator('.rr-card').count()) {
      await wait(280)
      return '.rr-card'
    }
    const answerVisible =
      (await page.locator('.rq-card .rq-answer').count()) > 0 && (await page.locator('.rq-feedback').count()) === 0
    if (answerVisible) {
      await wait(320)
      return '.rq-card'
    }
    await wait(60)
  }
  fail('等待下一题 / 结算页超时')
}

const ctxWord = () => txt('.rq-context-word')
const ctxPos = async () => {
  const gp = page.locator('.rq-group-pos').first()
  let s = (await gp.count()) ? await gp.innerText() : ''
  s = s.replace(/\s+/g, ' ').trim()
  if (!s) s = await txt('.rq-recall-order')
  const m = s.match(/第\s*(\d+)\s*\/\s*(\d+)/)
  if (!m) fail('考点词分组标记读不出来：' + s)
  return { pos: Number(m[1]), total: Number(m[2]) }
}
const noOldInputBox = async (where) => {
  const n = await page.locator('.rq-input-wrap, .rq-input, .slot-input, .rq-big').count()
  if (n > 0) fail(`${where}：不应再出现下方拼写框 / 单独输入框（找到 ${n} 个）`)
}
/** 侧边词表分组概况 */
const sidebarSummary = () =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('.round-side .wg')).map((g) => ({
      word: g.querySelector('.wi-word')?.childNodes[0]?.textContent?.trim() ?? '',
      cls: g.className,
      reps: Array.from(g.querySelectorAll('.rep-item')).map((r) => ({
        text: r.querySelector('.rep-text')?.textContent?.trim() ?? '',
        cls: r.className,
      })),
    })),
  )

try {
  // ---------- 0. 设置：每组 5 个考点词（默认值，显式选一遍） ----------
  await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle' })
  await page.waitForSelector('.settings-page')
  const groupRow = page.locator('.set-row', { hasText: '一轮学习每组考点词数' })
  if ((await groupRow.count()) !== 1) fail('设置页缺少“一轮学习每组考点词数”')
  await groupRow.locator('select').selectOption('5')
  await wait(250)
  console.log('设置：一轮学习每组考点词数 = 5')

  // ---------- 1. 首页入口 ----------
  await page.goto(BASE + '/#/', { waitUntil: 'networkidle' })
  await page.waitForSelector('.home')
  // 默认词典是内置的同义替换词库（86 条）；这里切到演示词典，用固定的 5 个演示词跑完整轮
  await page.locator('.setup-grid select').first().selectOption('dict-demo')
  await wait(300)
  const homeText = (await page.locator('.home').innerText()).replace(/\s+/g, ' ')
  for (const kw of ['一轮学习', '跟写', '默写', '听写', '复习', '直接在单词上打字', '成组']) {
    if (!homeText.includes(kw)) fail('首页缺少“一轮学习”相关文案：' + kw)
  }
  const flowNames = await page.locator('.round-flow .flow-body b').allInnerTexts()
  console.log('首页四板块流程:', flowNames.join(' → '))
  if (flowNames.join('→') !== '跟写→默写→听写→复习') fail('首页四板块顺序不对：' + flowNames.join('→'))
  console.log('首页一轮学习说明:', (await page.locator('.hero-round-note').innerText()).replace(/\s+/g, ' '))
  await shot(page, 'home')

  await page.locator('.hero-actions .btn-primary', { hasText: '开始一轮学习' }).click()
  await page.waitForSelector('.rq-card', { timeout: 6000 })
  await wait(500)

  // ---------- 2. 跟写板块：同一考点词的 4 个替换词连着来，直接在单词上写 ----------
  if (!(await page.locator('.round-page').innerText()).includes('跟写板块')) fail('进入后不是跟写板块')
  const title0 = await txt('.round-title')
  console.log('顶部标题:', title0)
  if (!title0.includes('5 个考点词') || !title0.includes('20 个替换词')) fail('顶部标题没有显示考点词 / 替换词数量：' + title0)
  const side0 = await sidebarSummary()
  if (side0.length !== 5) fail('侧边词表应有 5 组考点词，实际 ' + side0.length)
  if (side0.some((g) => g.reps.length !== 4)) fail('每组应列出该考点词的全部 4 个替换词')
  if (side0[0].word !== 'relieve' || side0[0].reps.map((r) => r.text).join(',') !== REPS.relieve.join(',')) {
    fail('侧边词表第一组不是 relieve 的 4 个替换词：' + JSON.stringify(side0[0]))
  }
  console.log('侧边词表（分组）:', side0.map((g) => `${g.word}[${g.reps.map((r) => r.text).join('/')}]`).join(' '))
  await noOldInputBox('跟写作答时')
  if ((await page.locator('.wt-line.wt-mode-ghost').count()) !== 1) fail('跟写应为 ghost 模式（单词原样显示）')
  if ((await page.locator('.round-side .wg.ws-current').count()) !== 1) fail('侧边词表没有高亮当前考点词组')
  if ((await page.locator('.round-side .rep-item.ws-current').count()) !== 1) fail('侧边词表没有高亮当前正在写的替换词')
  const bottom0 = await txt('.round-bottom .rb-stage')
  console.log('底部板块标签:', bottom0, '| 计数:', await txt('.round-bottom .rb-count'))
  if (!bottom0.includes('跟写')) fail('底部没有显示跟写板块')
  if (!(await txt('.round-bottom .rb-count')).includes('/ 20 题')) fail('底部计数应显示 / 20 题')

  // 第 1 题：relieve 的第 1 个替换词 ease，灰字原样显示
  let w = await ctxWord()
  let { pos } = await ctxPos()
  const firstCells = await cells()
  if (w !== 'relieve' || pos !== 1) fail(`跟写第 1 题应为 relieve 第 1 个替换词，实际 ${w} 第 ${pos} 个`)
  if (firstCells.map((c) => c.ch).join('') !== 'ease') fail('跟写第 1 题没有显示目标替换词 ease：' + JSON.stringify(firstCells))
  if (firstCells.some((c) => !c.cls.includes('wt-pending'))) fail('还没打字时目标词应全是灰色占位')
  // 打一半：打对的字母原地变绿
  await page.locator('.wt-line').click()
  await page.keyboard.type('ea')
  await wait(120)
  if ((await countCls('wt-ok')) !== 2 || (await countCls('wt-bad')) !== 0) fail('跟写打对两个字母后应亮 2 个绿色')
  if ((await cellText()) !== 'ease') fail('跟写打字时目标词不应消失（原地变绿）')
  await shot(page, 'follow-typing')
  await page.keyboard.type('se')
  await wait(120)
  const fullCells = await cells()
  if (fullCells.map((c) => c.ch).join('') !== 'ease' || fullCells.some((c) => !c.cls.includes('wt-ok'))) {
    fail('跟写打完整词后应整词变绿：' + JSON.stringify(fullCells))
  }
  await shot(page, 'follow-full')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.rq-feedback')
  await wait(250)
  const fbFollow = await txt('.rq-feedback')
  if (!fbFollow.includes('命中：ease')) fail('跟写答对后反馈不对：' + fbFollow.slice(0, 120))
  if (!fbFollow.includes('全部高频替换词（4）')) fail('跟写反馈没有展示全部替换词')
  if (fbFollow.includes('加入可接受答案')) fail('跟写题不应出现“加入可接受答案”')
  const sideAfter1 = await sidebarSummary()
  if (!sideAfter1[0].reps[0].cls.includes('ws-ok')) fail('跟写答对后侧边词表没有给 ease 打勾')
  if (sideAfter1[0].reps[1].cls.includes('ws-ok')) fail('只答了 ease，侧边词表不应给 alleviate 打勾')
  console.log('跟写第 1 题反馈:', fbFollow.slice(0, 90))
  await shot(page, 'follow-feedback')

  // 剩余 19 题：逐题读当前目标词（灰字就是答案），important 第 3 个故意写错，increase 第 2 个按 Tab 跳过
  const seen = ['relieve#1']
  let wrongDone = false
  let skipDone = false
  let guard = 0
  while (guard++ < 60) {
    const nx = await nextFromFeedback()
    if (nx === '.stage-done') break
    if (nx !== '.rq-card') fail('跟写板块提前结束：' + nx)
    await wait(120)
    const word = await ctxWord()
    const p = (await ctxPos()).pos
    const target = await cellText()
    if (!REPS[word]) fail('跟写出现未知考点词：' + word)
    if (target !== REPS[word][p - 1]) fail(`跟写目标词不对：${word} 第 ${p} 个应为 ${REPS[word][p - 1]}，屏幕上是 ${target}`)
    const key = `${word}#${p}`
    seen.push(key)
    if (key === 'important#3' && !wrongDone) {
      wrongDone = true
      // 故意写错：直接原地标红
      await typeOnWord('wrongword')
      await wait(120)
      if ((await countCls('wt-bad')) < 3) fail('跟写写错时应有字母原地标红')
      await page.keyboard.press('Enter')
      await page.waitForSelector('.rq-feedback')
      await wait(200)
      const fb = await txt('.rq-feedback')
      if (!fb.includes('未命中当前词库答案')) fail('跟写写错后没有提示未命中')
      if (!fb.includes('这是跟写题')) fail('跟写写错后缺少精确题型说明')
      if (!fb.includes('我的答案') || !fb.includes('wrongword')) fail('跟写反馈没有显示我的答案')
      if (fb.includes('加入可接受答案')) fail('跟写题不应出现“加入可接受答案”')
      // 反馈里单词行按正确拼写显示，打错的位置标红
      const fbCells = await cells()
      if (fbCells.map((c) => c.ch).join('') !== 'significant') fail('跟写反馈没有按正确字母展示目标词')
      if (fbCells[2].cls.includes('wt-ok')) fail('跟写反馈里打错的位置没有标红')
      const sideW = await sidebarSummary()
      if (!sideW[1].cls.includes('ws-bad')) fail('important 组写错后侧边组头没有标红')
      await shot(page, 'follow-wrong')
    } else if (key === 'increase#2' && !skipDone) {
      skipDone = true
      // 按 Tab 跳过：本题排到本板块队列末尾，下一题应还是同一考点词组里的下一个替换词
      await page.keyboard.press('Tab')
      await wait(450)
      const w2 = await ctxWord()
      const p2 = (await ctxPos()).pos
      if (w2 !== 'increase' || p2 !== 3) fail(`跳过 increase 第 2 个替换词后，下一题应为 increase 第 3 个，实际 ${w2} 第 ${p2} 个`)
      continue
    } else {
      const fb = await submitText(target)
      if (!fb.includes('命中：' + target)) fail(`跟写 ${word} 第 ${p} 个写对但没命中：` + fb.slice(0, 100))
    }
  }
  const expectOrder = [
    'relieve#1', 'relieve#2', 'relieve#3', 'relieve#4',
    'important#1', 'important#2', 'important#3', 'important#4',
    'cause#1', 'cause#2', 'cause#3', 'cause#4',
    'increase#1', 'increase#2', 'increase#3', 'increase#4',
    'decrease#1', 'decrease#2', 'decrease#3', 'decrease#4',
    'increase#2',
  ]
  console.log('跟写出题顺序:', seen.join(' → '))
  if (seen.join(',') !== expectOrder.join(',')) fail('跟写出题顺序不对（同一考点词的替换词应连着出、跳过的排到本板块末尾）：' + seen.join(','))
  await page.waitForSelector('.stage-done')
  await wait(300)
  const sd1 = await txt('.stage-done')
  console.log('跟写结算:', sd1.slice(0, 130))
  if (!sd1.includes('跟写板块完成')) fail('结算页标题不是跟写板块完成')
  if (!sd1.includes('1 题没写对')) fail('结算页没有提示 1 题没写对')
  if (!(await page.locator('.sd-next').innerText()).includes('默写')) fail('结算页下一板块不是默写')
  const sd1Cells = await page.locator('.stage-done .rr-cell b').allInnerTexts()
  console.log('跟写结算四格（命中/未命中/跳过/作答次数）:', sd1Cells.join(' / '))
  // 作答次数 = 实际提交的次数：19 次答对 + 1 次答错 = 20；按 Tab 跳过的那题没提交、不计入
  if (sd1Cells.join(',') !== '19,1,0,20') fail('跟写结算统计不对：' + sd1Cells.join(','))
  await shot(page, 'stage-done-follow')

  // ---------- 3. 默写板块（默认：每个考点词一题，写任意一个替换词；在考点词下面直接写） ----------
  await page.getByRole('button', { name: /进入默写/ }).click()
  await page.waitForSelector('.rq-card', { timeout: 5000 })
  await wait(450)
  if (!(await page.locator('.rq-card').innerText()).includes('默写板块')) fail('没有进入默写板块')
  if (!(await txt('.round-bottom .rb-count')).includes('/ 5 题')) fail('默写默认应每个考点词 1 题，共 5 题')
  await noOldInputBox('默写作答时')
  if ((await page.locator('.wt-line.wt-mode-free').count()) !== 1) fail('默写任意一个应为 free 模式（空书写线）')
  const pendingFree = await cells()
  if (pendingFree.length !== 10 || pendingFree.some((c) => c.ch !== '_')) fail('默写空书写线应是 10 条占位下划线')
  let rWord = await txt('.rq-word')
  if (rWord !== 'relieve') fail('默写第 1 题考点词应为 relieve，实际 ' + rWord)
  if ((await page.locator('.rq-card .chips').count()) > 0) fail('默写作答时不应出现替换词 chip')
  for (const r of REPS.relieve) {
    if ((await txt('.rq-card')).includes(r)) fail(`默写作答时把替换词“${r}”显示出来了`)
  }
  const sd = await sidebarSummary()
  if (sd.length !== 5 || sd.some((g) => g.reps.length !== 4)) fail('默写板块侧边词表应仍按考点词分组列出全部替换词')
  // 写第二个替换词 alleviate（任意一个都算过）
  await page.locator('.wt-line').click()
  await page.keyboard.type('allev')
  await wait(120)
  if ((await cellText()) !== 'allev_____') fail('默写书写线打字后应直接显示已打的字：' + (await cellText()))
  await shot(page, 'recall-typing')
  await page.keyboard.type('iate')
  await wait(100)
  await page.keyboard.press('Enter')
  await page.waitForSelector('.rq-feedback')
  await wait(220)
  const fbRecall = await txt('.rq-feedback')
  if (!fbRecall.includes('命中：alleviate')) fail('默写写 alleviate 应命中：' + fbRecall.slice(0, 100))
  const hitChips = await page.locator('.rq-feedback .chip-hit').allInnerTexts()
  if (hitChips.map((x) => x.trim()).join(',') !== 'alleviate') fail('默写命中后只有命中的那个替换词高亮：' + hitChips.join(','))
  const sdAfter = await sidebarSummary()
  if (!sdAfter[0].reps[1].cls.includes('ws-ok') || sdAfter[0].reps[0].cls.includes('ws-ok')) {
    fail('默写答对后侧边词表应只给命中的那个替换词打勾')
  }
  await shot(page, 'recall-feedback')
  const nxR = await nextFromFeedback()
  if (nxR !== '.rq-card') fail('默写 5 题未走完就结束了：' + nxR)

  let recallDone = 1
  const recallStats = { ok: 1, wrong: 0 }
  while (recallDone < 5) {
    await wait(120)
    const word = await txt('.rq-word')
    const cardText = await txt('.rq-card')
    for (const r of REPS[word] ?? []) {
      if (cardText.includes(r)) fail(`默写 ${word} 作答时把替换词“${r}”显示出来了`)
    }
    if (word === 'important') {
      const fb = await submitText('key')
      if (!fb.includes('未命中当前词库答案')) fail('默写写不在词库里的答案应提示未命中')
      if (!fb.includes('这不代表你的表达在英语中一定错误')) fail('默写未命中缺少“不代表表达错误”的说明')
      if (!(await page.locator('.rq-feedback button', { hasText: '把我的答案加入可接受答案' }).count())) {
        fail('默写未命中后缺少“把我的答案加入可接受答案”按钮')
      }
      recallStats.wrong++
      await shot(page, 'recall-wrong')
    } else {
      const ansMap = { cause: 'result in', increase: 'climb', decrease: 'fall' }
      const ans = ansMap[word]
      if (!ans) fail('默写出现未知考点词：' + word)
      const fb = await submitText(ans)
      if (!fb.includes('命中：' + ans)) fail(`默写 ${word} 写 ${ans} 没命中：` + fb.slice(0, 100))
      recallStats.ok++
    }
    recallDone++
    const nx = await nextFromFeedback()
    if (recallDone < 5 && nx !== '.rq-card') fail('默写板块提前结束：' + nx)
    if (recallDone === 5 && nx !== '.stage-done') fail('默写走完后不是结算页：' + nx)
  }
  const sd2 = await txt('.stage-done')
  if (!sd2.includes('默写板块完成')) fail('默写结算页标题不对')
  const sd2Cells = await page.locator('.stage-done .rr-cell b').allInnerTexts()
  console.log('默写结算四格:', sd2Cells.join(' / '), '| 实时统计:', JSON.stringify(recallStats))
  if (sd2Cells.join(',') !== '4,1,0,5') fail('默写结算统计不对：' + sd2Cells.join(','))
  if (!(await page.locator('.sd-next').innerText()).includes('听写')) fail('默写结算页下一板块不是听写')
  await shot(page, 'stage-done-recall')

  // ---------- 4. 听写板块：同一考点词的 4 个替换词逐个听写，字母位置是下划线 ----------
  await page.getByRole('button', { name: /进入听写/ }).click()
  await page.waitForSelector('.rq-card', { timeout: 5000 })
  await wait(450)
  if (!(await page.locator('.rq-card').innerText()).includes('听写板块')) fail('没有进入听写板块')
  if ((await page.locator('.rq-speak-btn').count()) !== 1) fail('听写板块缺少喇叭按钮')
  if ((await page.locator('.wt-line.wt-mode-blank').count()) !== 1) fail('听写应为 blank 模式（字母位置是下划线占位）')
  if (!(await txt('.round-bottom .rb-count')).includes('/ 20 题')) fail('听写应逐个替换词出题，共 20 题')
  let dw = await ctxWord()
  if (dw !== 'relieve') fail('听写第 1 题考点词应为 relieve')
  if ((await cellText()) !== '____') fail('听写 ease 的占位应为 4 条下划线，实际 ' + (await cellText()))
  for (const r of REPS.relieve) {
    if ((await txt('.rq-card')).includes(r)) fail(`听写作答时把目标词“${r}”显示出来了`)
  }
  await page.locator('.wt-line').click()
  await page.keyboard.type('ea')
  await wait(120)
  if ((await cellText()) !== 'ea__' || (await countCls('wt-ok')) !== 2) fail('听写打字时字母应盖在下划线占位上并变绿')
  await shot(page, 'dictation-typing')
  await page.keyboard.type('se')
  await wait(100)
  await page.keyboard.press('Enter')
  await page.waitForSelector('.rq-feedback')
  await wait(220)
  const fbDict = await txt('.rq-feedback')
  if (!fbDict.includes('命中：ease')) fail('听写 ease 答对但没命中：' + fbDict.slice(0, 100))
  await shot(page, 'dictation-feedback')

  const dictOrder = ['relieve#1']
  const dictStats = { ok: 1, wrong: 0 }
  let dictWrongDone = false
  guard = 0
  while (guard++ < 60) {
    const nx = await nextFromFeedback()
    if (nx === '.stage-done') break
    if (nx !== '.rq-card') fail('听写板块提前结束：' + nx)
    await wait(120)
    const word = await ctxWord()
    const p = (await ctxPos()).pos
    const target = REPS[word]?.[p - 1]
    if (!target) fail(`听写出现未知考点词 / 位置：${word} 第 ${p} 个`)
    const wantMask = Array.from(target).map((c) => (c === ' ' ? ' ' : '_')).join('')
    const mask = await cellText()
    if (mask !== wantMask) fail(`听写 ${word} 第 ${p} 个占位不对：应为 ${wantMask}，实际 ${mask}`)
    if ((await txt('.rq-card')).includes(target)) fail(`听写作答时把目标词“${target}”显示出来了`)
    const key = `${word}#${p}`
    dictOrder.push(key)
    if (key === 'decrease#3' && !dictWrongDone) {
      dictWrongDone = true
      const fb = await submitText('flaw')
      if (!fb.includes('未命中当前词库答案')) fail('听写写错没有提示未命中')
      if (!fb.includes('这是听写题')) fail('听写写错缺少精确题型说明')
      const fbCells = await cells()
      if (fbCells.map((c) => c.ch).join('') !== 'fall') fail('听写反馈没有按正确字母揭晓 fall：' + JSON.stringify(fbCells))
      if (fbCells[1].cls.includes('wt-ok')) fail('听写反馈里打错的位置没有标红')
      dictStats.wrong++
      await shot(page, 'dictation-wrong')
    } else {
      const fb = await submitText(target)
      if (!fb.includes('命中：' + target)) fail(`听写 ${word} 第 ${p} 个写 ${target} 没命中：` + fb.slice(0, 100))
      dictStats.ok++
    }
  }
  const dictExpect = WORDS_5.flatMap((w) => [1, 2, 3, 4].map((n) => `${w}#${n}`))
  console.log('听写出题顺序:', dictOrder.join(' → '))
  if (dictOrder.join(',') !== dictExpect.join(',')) fail('听写出题顺序不对（同一考点词的替换词应连着出）：' + dictOrder.join(','))
  const sd3 = await txt('.stage-done')
  if (!sd3.includes('听写板块完成')) fail('听写结算页标题不对')
  if (!(await page.locator('.sd-next').innerText()).includes('复习')) fail('听写结算页下一板块不是复习')
  const sd3Cells = await page.locator('.stage-done .rr-cell b').allInnerTexts()
  console.log('听写结算四格:', sd3Cells.join(' / '), '| 实时统计:', JSON.stringify(dictStats))
  if (sd3Cells.join(',') !== '19,1,0,20') fail('听写结算统计不对：' + sd3Cells.join(','))
  await shot(page, 'stage-done-dictation')

  // ---------- 5. 复习板块：错词考点词整组排最前，三种提示轮流出题，答错当场重练 ----------
  await page.getByRole('button', { name: /进入复习/ }).click()
  await page.waitForSelector('.rq-card', { timeout: 5000 })
  await wait(450)
  const reviewTag0 = await txt('.rq-tags')
  const reviewWord0 = await ctxWord()
  console.log('复习第 1 题:', reviewTag0, '·', reviewWord0, '第', (await ctxPos()).pos, '个替换词')
  if (!reviewTag0.includes('复习 · 跟写')) fail('复习第 1 题提示方式不是 跟写：' + reviewTag0)
  if (reviewWord0 !== 'important') fail('复习第 1 题没有优先出错考点词 important，而是 ' + reviewWord0)
  if (!(await txt('.round-bottom .rb-count')).includes('/ 20 题')) fail('复习应覆盖本轮全部 20 个替换词')
  const sideR = await sidebarSummary()
  if (sideR[0].word !== 'important' || sideR[1].word !== 'decrease') {
    fail('复习板块侧边词表应把出错考点词整组排最前：' + sideR.map((g) => g.word).join(','))
  }
  // 第 1 题故意写错 → 之后这道题会重新排队，带“重练”标记再出现
  const fbR1 = await submitText('wrong-answer')
  if (!fbR1.includes('未命中当前词库答案')) fail('复习写错后没有提示未命中')
  await shot(page, 'review-wrong')
  let reviewAnswers = 1
  const reviewStyles = new Set(['跟写'])
  const reviewWords = ['important']
  let retrySeen = false
  guard = 0
  while (guard++ < 80) {
    const nx = await nextFromFeedback()
    if (nx === '.rr-card') break
    if (nx === '.stage-done') fail('复习板块应直接进入结果页，却出现了板块结算页')
    if (nx !== '.rq-card') fail('复习板块异常：' + nx)
    await wait(120)
    const tags = await txt('.rq-tags')
    let answer = ''
    let word = ''
    if (tags.includes('复习 · 跟写')) {
      reviewStyles.add('跟写')
      word = await ctxWord()
      const p = (await ctxPos()).pos
      answer = REPS[word]?.[p - 1]
      if (tags.includes('重练') && word === 'important' && p === 1) {
        if (retrySeen) fail('important 第 1 个替换词的重练出现了两次')
        retrySeen = true
        reviewWords.push(`${word}#${p}(重练)`)
      } else {
        reviewWords.push(`${word}#${p}`)
      }
    } else if (tags.includes('复习 · 听写')) {
      reviewStyles.add('听写')
      word = await ctxWord()
      const p = (await ctxPos()).pos
      answer = REPS[word]?.[p - 1]
      reviewWords.push(`${word}#${p}`)
    } else if (tags.includes('复习 · 默写')) {
      reviewStyles.add('默写')
      word = await txt('.rq-word')
      answer = REPS[word]?.[0]
      reviewWords.push(`${word}#默写`)
    } else {
      fail('复习题目标签无法识别：' + tags)
    }
    if (!answer) fail('复习出现未知考点词：' + word)
    const fb = await submitText(answer)
    if (!fb.includes('命中：')) fail('复习题写 ' + answer + ' 没命中：' + fb.slice(0, 100))
    reviewAnswers++
  }
  await page.waitForSelector('.rr-card', { timeout: 6000 })
  await wait(300)
  console.log('复习实际作答次数（含 1 次重练）:', reviewAnswers, '· 提示方式:', [...reviewStyles].join(' / '))
  console.log('复习出题顺序:', reviewWords.join(' → '))
  if (reviewAnswers !== 21) fail('复习应作答 21 次（20 题 + 1 次重练），实际 ' + reviewAnswers)
  if (!retrySeen) fail('复习写错的 important 第 1 个替换词没有重新排队带“重练”再出现')
  for (const st of ['跟写', '默写', '听写']) {
    if (!reviewStyles.has(st)) fail('复习板块没有轮换到提示方式：' + st)
  }
  // 出错的两个考点词整组排最前（各 4 个替换词）；重练项可能夹在组内，排序检查时先剔除
  const reviewOrigin = reviewWords.filter((x) => !x.includes('(重练)'))
  const first4 = reviewOrigin.slice(0, 4)
  if (first4.some((x) => !x.startsWith('important'))) {
    fail('复习前 4 题应全是 important 的替换词：' + first4.join(','))
  }
  if (reviewOrigin.slice(4, 8).some((x) => !x.startsWith('decrease'))) {
    fail('复习第 5–8 题应全是 decrease 的替换词：' + reviewOrigin.slice(4, 8).join(','))
  }

  // ---------- 6. 本轮结果页 ----------
  const rr = await txt('.rr-card')
  console.log('结果页摘要:', rr.slice(0, 150))
  if (!rr.includes('本轮学习完成')) fail('结果页没有“本轮学习完成”')
  if (!rr.includes('5 个考点词（20 个替换词）')) fail('结果页没有显示考点词 / 替换词数量')
  const rows = (await page.locator('.stage-table tbody tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ').trim())
  console.log('结果页板块表:')
  rows.forEach((r) => console.log('   ', r))
  if (rows.length !== 4) fail('结果页板块表应有 4 行，实际 ' + rows.length)
  const rowNames = rows.map((r) => r.split(' ')[0])
  if (rowNames.join(',') !== '跟写,默写,听写,复习') fail('结果页板块顺序不对：' + rowNames.join(','))
  const cols = rows.map((r) => r.split(' ').slice(1, 6))
  if (cols[0].join(',') !== '20,19,1,0,20') fail('跟写行统计不对：' + cols[0].join(','))
  if (cols[1].join(',') !== '5,4,1,0,5') fail('默写行统计不对：' + cols[1].join(','))
  if (cols[2].join(',') !== '20,19,1,0,20') fail('听写行统计不对：' + cols[2].join(','))
  if (cols[3].join(',') !== '20,19,1,0,21') fail('复习行统计不对：' + cols[3].join(','))
  const wrongItems = (await page.locator('.rr-review .review-item').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim())
  console.log('本轮没写对过的考点词:', wrongItems.join(' ; '))
  if (wrongItems.length !== 2 || !wrongItems[0].includes('important') || !wrongItems[1].includes('decrease')) {
    fail('本轮错词列表应为 important 与 decrease：' + wrongItems.join(' / '))
  }
  const resultBtns = await page.locator('.rr-actions').innerText()
  if (!resultBtns.includes('只练本轮错词（2 个考点词，再来一轮）')) fail('结果页缺少“只练本轮错词”按钮：' + resultBtns)
  if (!resultBtns.includes('再来一轮（同样 5 个考点词）')) fail('结果页缺少“再来一轮”按钮')
  if (!resultBtns.includes('下一组')) fail('结果页缺少“下一组”按钮')
  await shot(page, 'result')

  // ---------- 7. 错词本联动 ----------
  // 规则：答错自动进错词本，之后连续答对 2 次自动移出。本轮里 important 在跟写只错了 crucial 一道，
  // 随后 vital/significant/essential 连续答对 3 道，按规则已自动移出；decrease 同理。
  // 所以这里核对的是“错词本显示内容 = 数据库里 wrongBook 为 true 的词”，并检查统计数字没有丢。
  const wrongInDb = await page.evaluate(async () => {
    const rows = await new Promise((res, rej) => {
      const req = indexedDB.open('syntype-db')
      req.onsuccess = () => {
        const db = req.result
        const tx = db.transaction('progress', 'readonly')
        const r2 = tx.objectStore('progress').getAll()
        r2.onsuccess = () => res(r2.result)
        r2.onerror = () => rej(r2.error)
      }
      req.onerror = () => rej(req.error)
    })
    return rows.filter((p) => p.wrongBook).map((p) => p.wordId)
  })
  const nb = await context.newPage()
  await nb.goto(BASE + '/#/notebook?tab=wrong', { waitUntil: 'networkidle' })
  await nb.waitForSelector('.notebook-page')
  await wait(300)
  const nbText = (await nb.locator('.notebook-page').innerText()).replace(/\s+/g, ' ')
  const wrongCount = await nb.locator('.nb-item').count()
  console.log('错词本词条数（与数据库 wrongBook 字段比对）:', wrongCount, '· 数据库标记数:', wrongInDb.length, '· 累计作答 66 是否显示:', nbText.includes('66 累计作答'))
  if (wrongCount !== wrongInDb.length) fail(`错词本显示条数与数据库不一致：页面 ${wrongCount} / 数据库 ${wrongInDb.length}`)
  if (!nbText.includes('66 累计作答')) fail('一轮结束后累计作答次数没有保存：' + nbText.slice(0, 200))
  await nb.close()
  if (!(await txt('.rr-card')).includes('本轮学习完成')) fail('查看错词本后结果页丢失')

  // ---------- 8. 只练本轮错词（2 个考点词 → 8 个替换词）→ Esc 显示答案 → 中途结束 ----------
  await page.getByRole('button', { name: /只练本轮错词/ }).click()
  await page.waitForSelector('.rq-card', { timeout: 5000 })
  await wait(450)
  const retryTitle = await txt('.round-title')
  console.log('只练错词后的标题:', retryTitle)
  if (!retryTitle.includes('2 个考点词') || !retryTitle.includes('8 个替换词')) fail('只练错词应覆盖 2 个考点词 / 8 个替换词：' + retryTitle)
  if ((await page.locator('.round-side .wg').count()) !== 2) fail('只练错词后侧边应只有 2 组考点词')
  if ((await ctxWord()) !== 'important') fail('只练错词后第 1 组应是 important')
  if ((await cellText()) !== 'crucial') fail('只练错词后第 1 题应仍从 crucial 开始（每个替换词都要重练）')
  if (!(await txt('.round-bottom .rb-count')).includes('/ 8 题')) fail('只练错词后底部应显示 / 8 题')
  // 按 Esc 显示答案：按未命中处理，加入错词本；反馈里把正确词原地标出
  await page.keyboard.press('Escape')
  await page.waitForSelector('.rq-feedback')
  await wait(250)
  const fbEsc = await txt('.rq-feedback')
  if (!fbEsc.includes('已显示答案')) fail('按 Esc 显示答案后没有对应提示')
  if (!fbEsc.includes('未命中当前词库答案')) fail('按 Esc 显示答案后没有按未命中处理')
  const escCells = await cells()
  if (escCells.map((c) => c.ch).join('') !== 'crucial') fail('按 Esc 显示答案后没有把正确拼写标在单词行上')
  await shot(page, 'retry-round-esc')
  await page.locator('.round-top .exit-round-btn').click()
  await page.waitForSelector('#resume-round-card', { timeout: 5000 })
  await wait(300)
  if (await page.locator('.rr-card').count()) fail('中途退出不应出现结果页')
  const draftAtExit = await readKv('roundDraft')
  if (!draftAtExit || draftAtExit.phase !== 'feedback') fail('中途退出后应保存 feedback 阶段的草稿：' + JSON.stringify(draftAtExit?.phase))
  const reportsAtExit = (await readKv('roundReports')) || []
  if (reportsAtExit.length !== 1) fail('中途退出不应新增学习报告，当前报告数应为 1，实际 ' + reportsAtExit.length)
  console.log('中途退出验证通过：回到首页出现接着学卡片、未生成报告、草稿 phase=feedback')
  await shot(page, 'exit-saved-draft-home')
  // 接着上次继续学：应回到刚保存的那道 feedback 题
  await page.locator('#resume-round-btn').click()
  await page.waitForSelector('.rq-feedback', { timeout: 5000 })
  await wait(300)
  if ((await ctxWord()) !== 'important' || (await cellText()) !== 'crucial') {
    fail('接着上次继续学未回到 important / crucial：' + (await ctxWord()) + ' / ' + (await cellText()))
  }
  if (!(await txt('.rq-feedback')).includes('已显示答案')) fail('恢复后未还原显示答案的反馈状态')
  console.log('接着上次继续学验证通过：回到原题反馈页')
  await shot(page, 'resume-after-early-exit')
  // 中途结束时只按了 Esc 显示答案（记一次未命中）、没有后续答对 → 该考点词应实实在在躺在错词本里
  const nb2 = await context.newPage()
  await nb2.goto(BASE + '/#/notebook?tab=wrong', { waitUntil: 'networkidle' })
  await nb2.waitForSelector('.notebook-page')
  await wait(300)
  const nbText2 = (await nb2.locator('.notebook-page').innerText()).replace(/\s+/g, ' ')
  if (!nbText2.includes('important')) fail('按 Esc 显示答案（未命中）后，错词本里应有 important：' + nbText2.slice(0, 200))
  console.log('按 Esc 记未命中后，错词本包含 important：通过')
  await nb2.close()

  // ---------- 9. 开启“默写必须写出全部替换词”：按顺序逐个替换词精确判定（blank 模式） ----------
  await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle' })
  await page.waitForSelector('.settings-page')
  await page.locator('.set-row', { hasText: '必须写出全部替换词' }).locator('.switch .slider').click()
  await page.locator('.set-row', { hasText: '一轮学习每组考点词数' }).locator('select').selectOption('3')
  await wait(250)
  // 演示词典 16 个词，每组 3 个 → 第 6 组只剩最后 1 个词 rare（3 个替换词），方便完整走一轮
  await page.goto(BASE + '/#/round?plan=free&dict=dict-demo&chapter=5&fresh=1', { waitUntil: 'networkidle' })
  await page.waitForSelector('.rq-card', { timeout: 6000 })
  await wait(500)
  const allTitle = await txt('.round-title')
  console.log('全部写出测试 · 标题:', allTitle)
  if (!allTitle.includes('1 个考点词') || !allTitle.includes('3 个替换词')) fail('第 6 组应只有 rare 1 个考点词 / 3 个替换词：' + allTitle)
  for (let i = 0; i < 3; i++) {
    if (i > 0) {
      const nx = await nextFromFeedback()
      if (nx !== '.rq-card') fail('rare 跟写板块提前结束：' + nx)
      await wait(120)
    }
    const target = await cellText()
    if (target !== REPS.rare[i]) fail(`rare 第 ${i + 1} 个跟写目标应为 ${REPS.rare[i]}，实际 ${target}`)
    const fb = await submitText(target)
    if (!fb.includes('命中：' + target)) fail('rare 跟写没命中')
  }
  let nxA = await nextFromFeedback()
  if (nxA !== '.stage-done') fail('rare 跟写完成后应到结算页：' + nxA)
  await page.getByRole('button', { name: /进入默写/ }).click()
  await page.waitForSelector('.rq-card', { timeout: 5000 })
  await wait(450)
  if (!(await txt('.round-bottom .rb-count')).includes('/ 3 题')) fail('开启“必须写出全部”后默写应逐个替换词出题：3 题')
  if (!(await page.locator('.wt-line.wt-mode-blank').count())) fail('默写“全部写出”应为 blank 模式（下划线占位）')
  const orderText = await txt('.rq-recall-order')
  if (!orderText.includes('第 1 / 3 个替换词')) fail('默写“全部写出”没有显示第几个替换词：' + orderText)
  if ((await cellText()) !== '______') fail('rare 第 1 个替换词 scarce 的占位应为 6 条下划线，实际 ' + (await cellText()))
  for (const r of REPS.rare) {
    if ((await txt('.rq-card')).includes(r)) fail(`默写“全部写出”作答时把替换词“${r}”显示出来了`)
  }
  // 写同组的另一个替换词 uncommon：精确判定下不算对
  const fbExactWrong = await submitText('uncommon')
  if (!fbExactWrong.includes('未命中当前词库答案')) fail('默写“全部写出”写同组另一个替换词不应通过：' + fbExactWrong.slice(0, 90))
  if (!fbExactWrong.includes('必须写出全部替换词')) fail('默写“全部写出”写错缺少说明')
  const exactCells = await cells()
  const exactStr = exactCells.map((c) => c.ch).join('')
  // 前 6 格显示正确拼写 scarce（错的位置标红），多打出来的 2 个字母接在后面并标红
  if (exactStr.slice(0, 6) !== 'scarce') fail('默写“全部写出”写错后前 6 格应是正确拼写 scarce：' + exactStr)
  if (exactCells.length !== 8 || exactCells.slice(6).some((c) => !c.cls.includes('wt-bad'))) {
    fail('多打的字母应在末尾标红：' + JSON.stringify(exactCells.map((c) => c.cls)))
  }
  if (exactCells[0].cls.includes('wt-ok')) fail('默写“全部写出”写错后打错的位置应标红')
  await shot(page, 'recall-all-wrong')
  const nxB = await nextFromFeedback()
  if (nxB !== '.rq-card') fail('rare 默写第 1 个替换词后应继续第 2 个：' + nxB)
  await wait(120)
  if (!(await txt('.rq-recall-order')).includes('第 2 / 3 个替换词')) fail('默写“全部写出”第 2 题没有显示第 2 / 3 个')
  if ((await cellText()) !== '________') fail('uncommon 的占位应为 8 条下划线，实际 ' + (await cellText()))
  if (!(await submitText('uncommon')).includes('命中：uncommon')) fail('rare 默写第 2 个 uncommon 应命中')
  const nxC = await nextFromFeedback()
  if (nxC !== '.rq-card') fail('rare 默写第 2 个之后应继续第 3 个：' + nxC)
  await wait(120)
  if (!(await submitText('infrequent')).includes('命中：infrequent')) fail('rare 默写第 3 个 infrequent 应命中')
  nxA = await nextFromFeedback()
  if (nxA !== '.stage-done') fail('rare 默写完成后应到结算页：' + nxA)
  const sdAll = await page.locator('.stage-done .rr-cell b').allInnerTexts()
  console.log('开启全部写出后的默写结算四格:', sdAll.join(' / '))
  if (sdAll.join(',') !== '2,1,0,3') fail('默写“全部写出”结算统计不对（应为 2 命中 / 1 未命中 / 0 跳过 / 3 次作答）：' + sdAll.join(','))

  // 继续听写 + 复习走完，确认复习里的默写题也遵守“全部写出”
  await page.getByRole('button', { name: /进入听写/ }).click()
  await page.waitForSelector('.rq-card', { timeout: 5000 })
  await wait(450)
  for (let i = 0; i < 3; i++) {
    if (i > 0) {
      const nx = await nextFromFeedback()
      if (nx !== '.rq-card') fail('rare 听写提前结束：' + nx)
      await wait(120)
    }
    const p = (await ctxPos()).pos
    const fb = await submitText(REPS.rare[p - 1])
    if (!fb.includes('命中：')) fail('rare 听写没命中：' + fb.slice(0, 80))
  }
  nxA = await nextFromFeedback()
  if (nxA !== '.stage-done') fail('rare 听写完成后应到结算页：' + nxA)
  await page.getByRole('button', { name: /进入复习/ }).click()
  await page.waitForSelector('.rq-card', { timeout: 5000 })
  await wait(450)
  // 复习覆盖 3 个替换词（开启全部写出后默写题也是精确判定）；故意写错的那道会重练，重练时写对
  const rvTags = new Set()
  let didWrongRecall = false
  guard = 0
  while (guard++ < 20) {
    if (guard > 1) {
      const nx = await nextFromFeedback()
      if (nx === '.rr-card') break
      if (nx !== '.rq-card') fail('rare 复习异常：' + nx)
      await wait(120)
    }
    const tag = await txt('.rq-tags')
    rvTags.add(tag)
    const p = (await ctxPos()).pos
    if (tag.includes('复习 · 默写')) {
      if (!(await page.locator('.wt-line.wt-mode-blank').count())) fail('开启“全部写出”后复习的默写题也应按指定替换词出题')
      if (!didWrongRecall) {
        const fb = await submitText('scarce')
        if (!fb.includes('未命中当前词库答案')) fail('复习默写（全部写出）写同组别的替换词不应通过')
        didWrongRecall = true
      } else {
        if (!(await submitText(REPS.rare[p - 1])).includes('命中：')) fail('复习默写重练写对应命中')
      }
    } else if (tag.includes('复习 · 跟写') || tag.includes('复习 · 听写')) {
      if (!(await submitText(REPS.rare[p - 1])).includes('命中：')) fail('rare 复习跟写/听写没命中')
    } else {
      fail('rare 复习题目标签无法识别：' + tag)
    }
  }
  await page.waitForSelector('.rr-card', { timeout: 6000 })
  if (!didWrongRecall) fail('复习里没有走到默写题')
  console.log('rare 复习出现的提示方式:', [...rvTags].join(' | '))
  await wait(300)
  const rrAll = await txt('.rr-card')
  if (!rrAll.includes('本轮学习完成')) fail('rare 这一轮没有正常完成')
  const rowsAll = (await page.locator('.stage-table tbody tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ').trim())
  rowsAll.forEach((r) => console.log('   rare 板块行:', r))
  const rareWrong = await page.locator('.rr-review .review-item').allInnerTexts()
  if (!rareWrong.join(' ').includes('rare')) fail('rare 这一轮的错词列表应包含 rare')
  await shot(page, 'result-recall-all')

  // ---------- 10. 深色主题 ----------
  await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle' })
  await page.waitForSelector('.settings-page')
  await page.getByRole('button', { name: '深色', exact: true }).click()
  await wait(250)
  await page.goto(BASE + '/#/round?plan=free&dict=dict-demo&chapter=0&fresh=1', { waitUntil: 'networkidle' })
  await page.waitForSelector('.rq-card', { timeout: 6000 })
  await wait(450)
  await page.locator('.wt-line').click()
  await page.keyboard.type('ea')
  await wait(150)
  if ((await countCls('wt-ok')) !== 2) fail('深色主题下跟写打对两个字母应亮 2 个绿色')
  const darkInfo = await page.evaluate(() => {
    const ok = document.querySelector('.wt-line .wt-ok')
    const pending = document.querySelector('.wt-line .wt-pending')
    return {
      theme: document.documentElement.getAttribute('data-theme'),
      okColor: ok ? getComputedStyle(ok).color : '',
      pendingColor: pending ? getComputedStyle(pending).color : '',
    }
  })
  console.log('深色主题:', JSON.stringify(darkInfo))
  if (darkInfo.theme !== 'dark') fail('深色主题没有生效')
  if (darkInfo.okColor === darkInfo.pendingColor) fail('深色主题下打对的字母和灰字颜色一样')
  await shot(page, 'dark-follow-typing')
  await page.keyboard.type('se')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.rq-feedback')
  await wait(250)
  await shot(page, 'dark-follow-feedback')

  // ---------- 11. 手机视口（390px）不横向溢出 ----------
  const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'zh-CN', hasTouch: true })
  const mp = await mob.newPage()
  const mobErrs = []
  mp.on('pageerror', (e) => mobErrs.push(e.message))
  await mp.goto(BASE + '/#/', { waitUntil: 'networkidle' })
  await mp.waitForSelector('.home')
  await wait(300)
  const homeOverflow = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  console.log('手机首页横向溢出:', homeOverflow, 'px')
  await mp.screenshot({ path: resolve(SHOTS, 'round2-mobile-home.png'), fullPage: false })
  await mp.goto(BASE + '/#/round?plan=free&dict=dict-demo&chapter=0&fresh=1', { waitUntil: 'networkidle' })
  await mp.waitForSelector('.rq-card', { timeout: 6000 })
  await wait(500)
  const roundOverflow = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  console.log('手机一轮学习横向溢出:', roundOverflow, 'px')
  if (homeOverflow > 1) fail('手机首页横向溢出 ' + homeOverflow + 'px')
  if (roundOverflow > 1) fail('手机一轮学习横向溢出 ' + roundOverflow + 'px')
  if ((await mp.locator('.round-side .wg').count()) !== 5) fail('手机上一轮学习侧边词表应仍是 5 组')
  await mp.locator('.wt-line').click()
  await mp.keyboard.type('ea')
  await wait(200)
  await mp.screenshot({ path: resolve(SHOTS, 'round2-mobile-typing.png'), fullPage: false })
  await mp.keyboard.type('se')
  await mp.keyboard.press('Enter')
  await mp.waitForSelector('.rq-feedback', { timeout: 5000 })
  await wait(350)
  const mobFbOverflow = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  console.log('手机一轮学习（反馈态）横向溢出:', mobFbOverflow, 'px')
  if (mobFbOverflow > 1) fail('手机一轮学习反馈态横向溢出 ' + mobFbOverflow + 'px')
  await mp.screenshot({ path: resolve(SHOTS, 'round2-mobile-feedback.png'), fullPage: false })
  if (mobErrs.length) fail('手机视口页面报错：' + mobErrs.join(' | '))
  await mob.close()

  console.log('\nE2E（一轮学习·分组原地键入）完成。页面错误数:', errors.length)
  if (errors.length) console.log(errors.join('\n'))
  await browser.close()
  process.exit(errors.length ? 2 : 0)
} catch (e) {
  console.error('\nE2E（一轮学习·分组原地键入）失败:', e.message)
  try {
    await page.screenshot({ path: resolve(SHOTS, 'round2-FAILED.png') })
    console.log('页面文本片段:', (await page.locator('body').innerText()).replace(/\n+/g, ' | ').slice(0, 800))
    if (errors.length) console.log('页面错误:', errors.join('\n'))
  } catch {}
  await browser.close()
  process.exit(1)
}
