import { createRouter, createWebHistory } from 'vue-router'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/welcome', component: () => import('@renderer/views/Welcome.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/welcome' }
  ]
})

export default router
