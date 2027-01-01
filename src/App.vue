<script setup lang="ts">
import { onMounted } from 'vue'
import { appState, initApp, updateSettings, pushToast } from '@/stores/app'

onMounted(() => {
  void initApp()
})

const navItems = [
  { to: '/', label: '首页' },
  { to: '/words', label: '词库' },
  { to: '/notebook', label: '错词本' },
  { to: '/reports', label: '学习报告' },
  { to: '/settings', label: '设置' },
]

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'
  void updateSettings({ theme: current === 'dark' ? 'light' : 'dark' })
}
</script>

<template>
  <div class="app-shell">
    <header class="app-header">
      <div class="header-inner">
        <router-link to="/" class="brand" aria-label="SynType 首页">
          <span class="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="30" height="30">
              <rect width="32" height="32" rx="9" fill="var(--primary)" />
              <path d="M9 12.5h12l-3.2-3.2" fill="none" stroke="var(--on-primary)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
              <path d="M23 19.5H11l3.2 3.2" fill="none" stroke="var(--on-primary)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </span>
          <span class="brand-text">
            <span class="brand-name">SynType</span>
            <span class="brand-sub">同义替换训练</span>
          </span>
        </router-link>

        <nav class="nav" aria-label="主导航">
          <router-link
            v-for="item in navItems"
            :key="item.to"
            :to="item.to"
            class="nav-link"
            :class="{ 'nav-link-active': $route.path === item.to || (item.to !== '/' && $route.path.startsWith(item.to)) }"
          >
            {{ item.label }}
          </router-link>
        </nav>

        <div class="header-right">
          <button class="icon-btn" :title="'切换浅色 / 深色（当前：' + appState.settings.theme + '）'" @click="toggleTheme">
            <svg v-if="appState.settings.theme !== 'dark'" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
            </svg>
            <svg v-else viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
            </svg>
          </button>
        </div>
      </div>
    </header>

    <div v-if="!appState.ready" class="boot-screen">
      <div class="boot-spinner"></div>
      <p>正在读取本地词库…</p>
    </div>
    <div v-else-if="appState.initError" class="boot-screen">
      <p class="boot-error">{{ appState.initError }}</p>
      <p class="muted small">请关闭其它 SynType 标签页后刷新重试；若浏览器处于无痕模式，本地数据库可能不可用。</p>
    </div>
    <router-view v-else />

    <footer class="app-footer">
      <p>SynType · 本地优先的同义替换训练工具 · 数据只保存在这台设备的浏览器里</p>
      <p class="tiny">界面与交互参考开源项目 TypeWords 的设计思路，SynType 为独立项目，并非 TypeWords 官方产品。</p>
    </footer>

    <div class="toast-wrap" aria-live="polite">
      <div v-for="t in appState.toasts" :key="t.id" class="toast" :class="t.kind">{{ t.text }}</div>
    </div>
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}
.app-header {
  position: sticky;
  top: 0;
  z-index: 50;
  background: color-mix(in srgb, var(--bg) 82%, transparent);
  backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--border);
}
.header-inner {
  max-width: 1080px;
  margin: 0 auto;
  height: 60px;
  padding: 0 20px;
  display: flex;
  align-items: center;
  gap: 22px;
}
.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--text);
  flex: none;
}
.brand-mark {
  display: inline-flex;
}
.brand-text {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
}
.brand-name {
  font-size: 18px;
  font-weight: 800;
  letter-spacing: -0.02em;
}
.brand-sub {
  font-size: 11px;
  color: var(--text-3);
  letter-spacing: 0.04em;
}
.nav {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}
.nav::-webkit-scrollbar {
  display: none;
}
.nav-link {
  padding: 6px 14px;
  border-radius: 999px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-2);
  white-space: nowrap;
  transition: background 0.15s ease, color 0.15s ease;
}
.nav-link:hover {
  color: var(--text);
  background: var(--surface-3);
}
.nav-link-active {
  color: var(--primary);
  background: var(--primary-soft);
}
.header-right {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
.boot-screen {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 80px 20px;
  color: var(--text-2);
  text-align: center;
}
.boot-spinner {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 3px solid var(--border);
  border-top-color: var(--primary);
  animation: spin 0.8s linear infinite;
}
.boot-error {
  color: var(--danger);
  font-weight: 600;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.app-footer {
  margin-top: auto;
  padding: 26px 20px 30px;
  text-align: center;
  color: var(--text-3);
  font-size: 12.5px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
@media (max-width: 720px) {
  .header-inner {
    padding: 0 12px;
    gap: 10px;
  }
  .brand-sub {
    display: none;
  }
  .nav-link {
    padding: 6px 10px;
    font-size: 13.5px;
  }
}
</style>
