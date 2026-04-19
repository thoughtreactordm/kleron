import { createRouter, createWebHistory } from 'vue-router'
import { useAppStore } from '@renderer/stores/app'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/welcome', component: () => import('@renderer/views/Welcome.vue') },
    { path: '/settings', component: () => import('@renderer/views/Settings.vue') },
    { path: '/version-control', component: () => import('@renderer/views/VersionControl.vue') },
    { path: '/', component: () => import('@renderer/views/Spec.vue') },
    { path: '/chat', component: () => import('@renderer/views/Chat.vue') },
    { path: '/build', component: () => import('@renderer/views/Build.vue') },
    { path: '/code', component: () => import('@renderer/views/CodeView.vue') },
    { path: '/review', component: () => import('@renderer/views/ReviewView.vue') },
    {
      path: '/spike/panels',
      component: () => import('@renderer/components/layout/SpikeHost.vue')
    },
    { path: '/:pathMatch(.*)*', redirect: '/welcome' }
  ]
})

const PROJECT_ROUTES = ['/', '/chat', '/build', '/code', '/review', '/version-control']

router.beforeEach((to) => {
  const store = useAppStore()
  const needsProject = PROJECT_ROUTES.includes(to.path)
  if (needsProject && !store.currentProject) {
    return '/welcome'
  }
  return true
})

export default router
