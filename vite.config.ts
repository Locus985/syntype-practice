import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

/** 开发模式下把网站挂在 /syntype/ 下，访问根路径自动跳转过去（打包仍用相对路径，保证双击 dist/index.html 可开） */
function syntypeBaseRedirect(): Plugin {
  return {
    name: 'syntype-base-redirect',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const raw = req.url || '/'
        const pathOnly = raw.split('?')[0]
        if (pathOnly === '/' || pathOnly === '/index.html') {
          const q = raw.includes('?') ? '?' + raw.slice(raw.indexOf('?') + 1) : ''
          res.statusCode = 302
          res.setHeader('Location', '/syntype/' + q)
          res.end()
          return
        }
        if (pathOnly === '/syntype') {
          res.statusCode = 302
          res.setHeader('Location', '/syntype/')
          res.end()
          return
        }
        next()
      })
    },
  }
}

export default defineConfig(({ command }) => ({
  base: command === 'serve' ? '/syntype/' : './',
  plugins: [vue(), syntypeBaseRedirect()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    host: '127.0.0.1',
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
} as any))
