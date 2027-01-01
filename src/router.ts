import { createRouter, createWebHashHistory } from 'vue-router'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'home', component: () => import('@/views/HomeView.vue'), meta: { title: '首页' } },
    { path: '/practice', name: 'practice', component: () => import('@/views/PracticeView.vue'), meta: { title: '练习' } },
    { path: '/round', name: 'round', component: () => import('@/views/RoundView.vue'), meta: { title: '一轮学习' } },
    { path: '/reports', name: 'reports', component: () => import('@/views/ReportsView.vue'), meta: { title: '学习报告' } },
    { path: '/words', name: 'words', component: () => import('@/views/WordsView.vue'), meta: { title: '词库' } },
    { path: '/notebook', name: 'notebook', component: () => import('@/views/NotebookView.vue'), meta: { title: '错词本' } },
    { path: '/settings', name: 'settings', component: () => import('@/views/SettingsView.vue'), meta: { title: '设置' } },
    { path: '/guide', name: 'guide', component: () => import('@/views/GuideView.vue'), meta: { title: '使用说明' } },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior() {
    return { top: 0 }
  },
})

router.afterEach((to) => {
  const t = (to.meta.title as string) || ''
  document.title = t ? `${t} · SynType 同义替换训练` : 'SynType · 同义替换训练'
})

export default router
