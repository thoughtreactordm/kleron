import { createRouter, createWebHistory } from 'vue-router'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/welcome', component: () => import('@renderer/views/Welcome.vue') },
    { path: '/settings', component: () => import('@renderer/views/Settings.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/welcome' }
  ]
})

export default router
