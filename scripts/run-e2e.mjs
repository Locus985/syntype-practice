/**
 * 一键运行浏览器端到端测试，不用自己提前开开发服务器：
 * 1. 临时启动 vite preview（默认 5173 端口，可用 E2E_PORT 改）；
 * 2. 依次执行端到端脚本（默认跑全部四个，也可以命令行指定，如 node scripts/run-e2e.mjs e2e-round.mjs）；
 * 3. 无论成功失败，退出前都把临时预览服务彻底关掉，不留常驻后台进程。
 *
 * 注意：preview 服务的是 dist 里的打包产物，改了源码请先 npm run build。
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = process.cwd()
const PORT = Number(process.env.E2E_PORT || 5173)
const BASE = process.env.E2E_BASE || `http://127.0.0.1:${PORT}`
const ALL = ['e2e.mjs', 'e2e-round.mjs', 'e2e-params.mjs', 'e2e-resume.mjs', 'e2e-modes.mjs', 'e2e-mobile.mjs']
const wanted = process.argv.slice(2).map((s) => (s.endsWith('.mjs') ? s : `${s}.mjs`))
const scripts = wanted.length ? wanted : ALL

const distIndex = resolve(ROOT, 'dist/index.html')
if (!existsSync(distIndex)) {
  console.error('找不到 dist/index.html，请先运行 npm run build 再跑端到端测试')
  process.exit(1)
}

const viteBin = resolve(ROOT, 'node_modules/vite/bin/vite.js')
const preview = spawn(
  process.execPath,
  [viteBin, 'preview', '--port', String(PORT), '--host', '127.0.0.1', '--strictPort'],
  { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
)
let previewLog = ''
preview.stdout.on('data', (d) => {
  previewLog += d.toString()
})
preview.stderr.on('data', (d) => {
  previewLog += d.toString()
})

async function waitServer(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(BASE + '/')
      if (res.ok) return true
    } catch {
      // 还没起来，继续等
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  return false
}

function stopPreview() {
  if (preview.exitCode !== null || preview.signalCode) return
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(preview.pid), '/T', '/F'], { stdio: 'ignore' })
    } else {
      preview.kill('SIGTERM')
    }
  } catch {
    // 忽略关闭时的异常
  }
}
process.on('exit', stopPreview)
process.on('SIGINT', () => {
  stopPreview()
  process.exit(130)
})

let failed = 0
try {
  const ok = await waitServer()
  if (!ok) {
    console.error('临时预览服务启动失败：\n' + previewLog)
    failed = 1
  } else {
    console.log(`[e2e] 临时预览服务已就绪：${BASE}（全部测完后自动关闭）`)
    for (const s of scripts) {
      console.log(`\n========== 运行 ${s} ==========`)
      const r = spawnSync(process.execPath, [resolve(ROOT, 'scripts', s)], {
        cwd: ROOT,
        env: { ...process.env, E2E_BASE: BASE },
        stdio: 'inherit',
      })
      if (r.status !== 0) {
        console.error(`[e2e] ${s} 失败（退出码 ${r.status}）`)
        failed += 1
      }
    }
  }
} finally {
  stopPreview()
}

console.log(failed === 0 ? '\n[e2e] 全部通过，临时预览服务已关闭。' : `\n[e2e] 有 ${failed} 个脚本失败。`)
process.exit(failed ? 1 : 0)
