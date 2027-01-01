import { chromium } from 'playwright-core'
import { resolve } from 'node:path'
const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5173'
const OUT = resolve(process.cwd(), 'e2e/shots')
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' })
const page = await ctx.newPage()
const errs = []
page.on('pageerror', (e) => errs.push(e.message))
await page.goto(BASE + '/#/', { waitUntil: 'networkidle' })
await page.waitForSelector('text=练习范围')
await page.waitForTimeout(400)
await page.screenshot({ path: resolve(OUT, 'm1-home.png'), fullPage: true })
await page.goto(BASE + '/#/practice?mode=selftest&plan=smart', { waitUntil: 'networkidle' })
await page.waitForSelector('.q-card .answer-input')
await page.waitForTimeout(400)
await page.locator('.answer-input').fill('wrongword')
await page.keyboard.press('Enter')
await page.waitForSelector('.feedback-zone')
await page.waitForTimeout(500)
await page.screenshot({ path: resolve(OUT, 'm2-feedback.png'), fullPage: true })
await page.goto(BASE + '/#/words', { waitUntil: 'networkidle' })
await page.waitForSelector('.words-table')
await page.waitForTimeout(400)
await page.screenshot({ path: resolve(OUT, 'm3-words.png'), fullPage: false })
// 横向溢出检查
const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
console.log('mobile overflow check:', overflow, 'errors:', errs)
await browser.close()
