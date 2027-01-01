/**
 * 端到端冒烟测试：用本机 Chrome（playwright-core，无头模式）走一遍真实界面。
 * 运行：node scripts/e2e.mjs   （需要先启动 npm run dev）
 */
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5173'
const SHOTS = resolve(process.cwd(), 'e2e/shots')
mkdirSync(SHOTS, { recursive: true })

const ANSWER = {
  relieve: 'ease',
  important: 'crucial',
  cause: 'lead to',
  increase: 'rise',
  decrease: 'decline',
  difficult: 'challenging',
  show: 'demonstrate',
  'because of': 'due to',
  solve: 'address',
  improve: 'enhance',
  'depend on': 'rely on',
  advantage: 'benefit',
  finally: 'eventually',
  'be responsible for': 'account for',
  many: 'numerous',
  rare: 'scarce',
}

const errors = []
const logs = []
let step = 0
const shot = async (page, name) => {
  step++
  const file = resolve(SHOTS, `${String(step).padStart(2, '0')}-${name}.png`)
  await page.screenshot({ path: file, fullPage: false })
  console.log('  screenshot:', file.replace(process.cwd(), '.'))
}

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--no-sandbox', '--disable-gpu'],
})
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
const page = await context.newPage()
page.on('console', (msg) => {
  if (msg.type() === 'error') {
    errors.push('[console] ' + msg.text())
  } else if (msg.type() === 'warning') {
    logs.push('[warn] ' + msg.text())
  }
})
page.on('pageerror', (err) => errors.push('[pageerror] ' + err.message))
page.on('dialog', (d) => d.accept())
const wait = (ms) => page.waitForTimeout(ms)

try {
  // ---------- 首页 ----------
  await page.goto(BASE + '/', { waitUntil: 'networkidle' })
  await page.waitForSelector('text=练习范围', { timeout: 10000 })
  const homeText = await page.locator('body').innerText()
  if (!homeText.includes('可用 86 词')) throw new Error('首页没有默认选中同义替换高频词库（应显示 可用 86 词）')
  if (!homeText.includes('同义替换词库文件')) throw new Error('首页没有同义替换词库文件下载入口')
  await shot(page, 'home')

  // 切到演示词典（16 条固定词序），后续用例沿用演示词条的固定假设
  await page.locator('.setup-grid select').first().selectOption('dict-demo')
  await wait(250)
  const homeDemoText = await page.locator('body').innerText()
  if (!homeDemoText.includes('可用 16 词')) throw new Error('切到演示词典后没有显示 16 个词')

  // ---------- 自测：开始 → 答错 → 看反馈 → 跳过 → 提示 → 显示答案 ----------
  await page.locator('.hero-actions').getByRole('button', { name: '直接自测' }).click()
  await page.waitForSelector('.q-card .answer-input', { timeout: 8000 })
  await shot(page, 'practice-question')

  const word1 = (await page.locator('.q-word').innerText()).trim()
  console.log('  第一题考点词:', word1)
  // 先测试拼写提示
  await page.keyboard.press('Alt+h')
  await wait(150)
  const hintVisible = await page.locator('.hint-line').count()
  console.log('  拼写提示可见:', hintVisible > 0)

  // 输入一个明显错误的答案
  await page.locator('.answer-input').fill('zzzz')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.feedback-zone', { timeout: 5000 })
  await wait(400)
  const fbText = await page.locator('.feedback-zone').innerText()
  if (!fbText.includes('未命中当前词库答案')) throw new Error('答错后没有显示“未命中当前词库答案”')
  if (!fbText.includes('不代表你的表达在英语中一定错误')) throw new Error('缺少“不武断判错”的说明')
  if (!fbText.includes('全部高频替换词')) throw new Error('反馈里没有展示全部替换词')
  await shot(page, 'practice-feedback-wrong')

  // 把“我的答案”加入可接受答案（按钮应该存在）
  const addBtn = page.getByRole('button', { name: /把我的答案加入可接受答案/ })
  if ((await addBtn.count()) > 0) {
    await addBtn.click()
    await wait(300)
    console.log('  已点击“加入可接受答案”')
  }

  // Enter 进入下一题
  await page.keyboard.press('Enter')
  await page.waitForSelector('.answer-zone .answer-input', { timeout: 5000 })
  await wait(200)
  const word2 = (await page.locator('.q-word').innerText()).trim()
  console.log('  第二题考点词:', word2)

  // 跳过（Tab）
  await page.keyboard.press('Tab')
  await wait(300)
  const wordAfterSkip = (await page.locator('.q-word').innerText()).trim()
  console.log('  跳过后题目:', wordAfterSkip)

  // 在第二题故意按 Esc 显示答案（视为未命中）
  // 先确保处于作答状态
  if ((await page.locator('.feedback-zone').count()) === 0) {
    await page.keyboard.press('Escape')
    await page.waitForSelector('.feedback-zone', { timeout: 5000 })
    await wait(400)
    const fb2 = await page.locator('.feedback-zone').innerText()
    if (!fb2.includes('已显示答案')) throw new Error('按 Esc 显示答案后没有对应提示')
    await shot(page, 'practice-show-answer')
    await page.keyboard.press('Enter')
    await wait(300)
  }

  // ---------- 完整答完本章（智能模式：16 词 / 每章 20 → 一批 16 个） ----------
  let guard = 0
  let answered = 0
  while (guard++ < 80) {
    if (await page.locator('.result-card').count()) break
    if (await page.locator('.feedback-zone').count()) {
      await page.keyboard.press('Enter')
      await wait(260)
      continue
    }
    if (!(await page.locator('.q-card .answer-input').count())) {
      await wait(200)
      continue
    }
    const w = (await page.locator('.q-word').innerText()).trim()
    const ans = ANSWER[w] || 'ease'
    await page.locator('.answer-input').fill(ans)
    await page.keyboard.press('Enter')
    answered++
    try {
      await page.waitForSelector('.feedback-zone, .result-card', { timeout: 3000 })
    } catch {
      /* 继续 */
    }
    const fbNow = (await page.locator('.feedback-zone').count()) ? await page.locator('.feedback-zone').innerText() : ''
    if (fbNow && !fbNow.includes('命中')) {
      console.log('  意外未命中:', w, '→', ans)
    }
  }
  await page.waitForSelector('.result-card', { timeout: 5000 })
  const resultText = await page.locator('.result-card').innerText()
  console.log('  结果页文本片段:', resultText.replace(/\n+/g, ' | ').slice(0, 160))
  if (!resultText.includes('本章完成')) throw new Error('未出现“本章完成”结果页')
  if (!resultText.includes('默写本章') || !resultText.includes('重复本章') || !resultText.includes('下一章') || !resultText.includes('返回词库')) {
    throw new Error('结果页缺少 默写本章/重复本章/下一章/返回词库 按钮')
  }
  await shot(page, 'practice-result')

  // “默写本章” → 进入默写模式
  await page.getByRole('button', { name: /默写本章/ }).click()
  await page.waitForSelector('.q-card', { timeout: 5000 })
  await wait(300)
  const modeTag = await page.locator('.p-meta').innerText()
  console.log('  默写本章后模式标签:', modeTag.replace(/\n/g, ' '))
  if (!modeTag.includes('默写')) throw new Error('“默写本章”没有切换到默写模式')
  // 结束本章（直接返回结果/或回首页）
  await page.getByRole('button', { name: '结束本章' }).click()
  await wait(400)

  // ---------- 词库页 ----------
  await page.goto(BASE + '/#/words', { waitUntil: 'networkidle' })
  await page.waitForSelector('text=词库', { timeout: 5000 })
  await page.waitForSelector('.words-table', { timeout: 5000 })
  await shot(page, 'words')

  // 搜索
  await page.locator('.search-input').fill('relieve')
  await wait(250)
  const rowsAfterSearch = await page.locator('.words-table tbody tr').count()
  console.log('  搜索 relieve 命中行数:', rowsAfterSearch)
  if (rowsAfterSearch < 1) throw new Error('词库搜索没有结果')
  await page.locator('.search-input').fill('')
  await wait(200)

  // 新增词条
  await page.getByRole('button', { name: '新增词条' }).first().click()
  await page.waitForSelector('.modal', { timeout: 4000 })
  await page.locator('.modal input[placeholder="如 relieve"]').fill('testword')
  await page.locator('.modal input[placeholder="如 v. 缓解；减轻"]').fill('n. 冒烟测试词')
  await page.locator('.modal input[placeholder="ease | alleviate | reduce"]').fill('sample | trial')
  await shot(page, 'words-edit-modal')
  await page.getByRole('button', { name: '添加词条' }).click()
  await wait(500)
  await page.locator('.search-input').fill('testword')
  await wait(300)
  if ((await page.locator('.words-table tbody tr').count()) !== 1) throw new Error('新增词条后搜索不到')
  await page.locator('.search-input').fill('')
  await wait(200)

  // 重复词校验：再加一次 testword 应被拦截
  await page.getByRole('button', { name: '新增词条' }).first().click()
  await page.locator('.modal input[placeholder="如 relieve"]').fill('TestWord')
  await page.locator('.modal input[placeholder="如 v. 缓解；减轻"]').fill('重复')
  await page.locator('.modal input[placeholder="ease | alleviate | reduce"]').fill('x')
  await page.getByRole('button', { name: '添加词条' }).click()
  await wait(300)
  const dupErr = await page.locator('.modal .err').first().innerText()
  console.log('  重复词拦截提示:', dupErr.slice(0, 50))
  await page.locator('.modal-head .icon-btn').click()
  await wait(200)

  // ---------- 导入弹窗：CSV ----------
  const csv = [
    '考点词,中文释义,高频替换词,分类,频率,英文例句,例句中文翻译,替换后例句,来源,备注',
    'relieve,v. 缓解,ease | soothe,阅读与听力,高频,,,,,与现有词库重复的一行',
    'alleviate_test,n. 新增词1,relax | lighten,阅读,中频,,,,,新增行',
    'alleviate_test,n. 文件内重复,relax | lighten | ease,阅读,,, ,,,文件内重复行',
    ',v. 缺少考点词,foo,阅读,,,,,,字段有误行',
  ].join('\r\n')
  // 写一个带 BOM 的 UTF-8 CSV 临时文件
  const tmpCsv = resolve(SHOTS, '../e2e-import.csv')
  writeFileSync(tmpCsv, '\uFEFF' + csv, 'utf8')

  await page.getByRole('button', { name: '导入词库' }).first().click()
  await page.waitForSelector('.modal .drop-zone', { timeout: 4000 })
  await shot(page, 'import-pick')
  await page.locator('.modal input[type=file]').setInputFiles(tmpCsv)
  await page.waitForSelector('.pv-table', { timeout: 6000 })
  await wait(300)
  const pvText = await page.locator('.modal-body').innerText()
  if (!pvText.includes('表头识别')) throw new Error('导入预览缺少表头识别')
  if (!pvText.includes('字段有误')) throw new Error('导入预览没有标记字段有误行')
  if (!pvText.includes('与现有词库重复')) throw new Error('导入预览没有标记与现有词库重复')
  if (!pvText.includes('与本文件第 3 行重复')) throw new Error('导入预览没有标记文件内重复')
  await shot(page, 'import-preview')
  // 选择“合并替换词”
  await page.locator('.action-opt', { hasText: '合并替换词' }).click()
  await wait(200)
  const predict = await page.locator('.result-predict').innerText()
  console.log('  导入预测:', predict)
  await shot(page, 'import-preview-merge')
  await page.getByRole('button', { name: /确认导入/ }).click()
  await page.waitForSelector('.done-box', { timeout: 6000 })
  const doneText = await page.locator('.modal-body').innerText()
  console.log('  导入完成:', doneText.replace(/\n+/g, ' | ').slice(0, 200))
  if (!doneText.includes('导入完成')) throw new Error('导入未完成')
  await shot(page, 'import-done')
  await page.getByRole('button', { name: '完成' }).click()
  await wait(400)

  // 合并是否生效：再搜 relieve，替换词里应有 soothe
  await page.locator('.search-input').fill('relieve')
  await wait(300)
  const relieveRow = await page.locator('.words-table tbody tr').first().innerText()
  console.log('  合并后 relieve 行:', relieveRow.replace(/\s+/g, ' ').slice(0, 120))
  if (!relieveRow.includes('soothe')) throw new Error('合并替换词后 relieve 没有出现 soothe')
  await page.locator('.search-input').fill('')
  await wait(200)
  await shot(page, 'words-after-import')

  // ---------- 错词本 ----------
  await page.goto(BASE + '/#/notebook?tab=wrong', { waitUntil: 'networkidle' })
  await page.waitForSelector('.notebook-page', { timeout: 5000 })
  await wait(300)
  const nbText = await page.locator('body').innerText()
  console.log('  错词本页文本片段:', nbText.replace(/\n+/g, ' | ').slice(0, 160))
  const nbItems = await page.locator('.nb-item').count()
  console.log('  错词本条目数:', nbItems)
  if (nbItems < 1) throw new Error('错词本是空的（前面自测时答错过）')
  await shot(page, 'notebook')

  // ---------- 设置：快捷键录制 + 深色主题 + 默写全部 ----------
  await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle' })
  await page.waitForSelector('.settings-page', { timeout: 5000 })
  await shot(page, 'settings')
  // 切换深色主题
  await page.locator('.segmented button', { hasText: '深色' }).click()
  await wait(300)
  const themeAttr = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
  if (themeAttr !== 'dark') throw new Error('深色主题没有生效')
  await shot(page, 'settings-dark')

  // 开启“默写：必须写出全部替换词”（复选框是隐藏的原生 input，点可见的开关滑块）
  const rows = page.locator('.set-row', { hasText: '默写：必须写出全部替换词' })
  await rows.locator('.switch .slider').click()
  await wait(300)

  // 录制新快捷键：把“收藏”改为 Ctrl+K
  const favRow = page.locator('.set-row', { hasText: '收藏' }).first()
  await favRow.getByRole('button', { name: '修改' }).click()
  await wait(150)
  await page.keyboard.press('Control+k')
  await wait(300)
  const favKey = await favRow.locator('.key-now').innerText()
  console.log('  收藏快捷键改为:', favKey)
  if (favKey.toUpperCase() !== 'CTRL+K') throw new Error('快捷键录制没有生效')

  // 回首页（深色截图）
  await page.goto(BASE + '/#/', { waitUntil: 'networkidle' })
  await page.waitForSelector('text=练习范围', { timeout: 5000 })
  await wait(300)
  await shot(page, 'home-dark')

  // ---------- 默写“必须全部写出”模式 ----------
  await page.goto(BASE + '/#/practice?mode=recall&plan=free&chapter=0', { waitUntil: 'networkidle' })
  await page.waitForSelector('.q-card', { timeout: 6000 })
  await wait(400)
  const slotCount = await page.locator('.slot-input').count()
  console.log('  默写全部模式空位数:', slotCount)
  if (slotCount < 1) throw new Error('默写“全部写出”没有出现多个空位')
  await shot(page, 'recall-all-slots')
  // 全部填对
  const recWord = (await page.locator('.q-word').innerText()).trim()
  // 演示词条的第一个词按顺序：relieve → ease, alleviate, reduce, lessen（合并后还会多 soothe）
  const firstRow = await page.evaluate(() => {
    return null
  })
  // 从页面里读不到替换词（这是设计如此）——改成从词库里取：直接去词库页前先读出该词条的替换词
  // 这里用已知词表：第一题是 relieve（演示词典第 1 个词）
  const reps = ['ease', 'alleviate', 'reduce', 'lessen', 'soothe']
  for (let i = 0; i < slotCount; i++) {
    await page.locator('.slot-input').nth(i).fill(reps[i] || 'x')
  }
  await page.locator('.slot-input').nth(slotCount - 1).press('Enter')
  await page.waitForSelector('.feedback-zone', { timeout: 5000 })
  await wait(400)
  const fbAll = await page.locator('.feedback-zone').innerText()
  console.log('  默写全部反馈:', fbAll.replace(/\n+/g, ' | ').slice(0, 120))
  if (!fbAll.includes('全部默写正确')) throw new Error('默写全部填对后没有显示“全部默写正确”（当前词 ' + recWord + '）')
  await shot(page, 'recall-all-correct')

  // 恢复浅色 + 关闭默写全部（避免影响用户打开时的默认状态？无影响，仅本次测试 context）
  await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle' })
  await page.locator('.segmented button', { hasText: '浅色' }).click()
  await wait(200)

  // ---------- 刷新后数据仍在（IndexedDB 持久化） ----------
  await page.goto(BASE + '/#/words', { waitUntil: 'networkidle' })
  await page.waitForSelector('.words-table', { timeout: 5000 })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('.words-table', { timeout: 5000 })
  const afterReload = await page.locator('.page-head .small').innerText()
  console.log('  刷新后词库统计:', afterReload)
  if (!afterReload.includes('个词条')) throw new Error('刷新后词库没有加载')

  console.log('\nE2E 完成。页面错误数:', errors.length)
  if (errors.length) {
    console.log(errors.join('\n'))
  }
  if (logs.length) console.log('警告:\n' + logs.slice(0, 10).join('\n'))
  await browser.close()
  process.exit(errors.length ? 2 : 0)
} catch (e) {
  console.error('\nE2E 失败:', e.message)
  try {
    await shot(page, 'FAILED')
    console.log('错误收集:', errors)
    console.log('页面文本:', (await page.locator('body').innerText()).slice(0, 800).replace(/\n+/g, ' | '))
  } catch {}
  await browser.close()
  process.exit(1)
}
