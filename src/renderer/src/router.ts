import { createRouter, createWebHistory } from 'vue-router'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      component: () => import('@renderer/views/Spec.vue')
    },
    {
      path: '/chat',
      component: () => import('@renderer/views/Chat.vue')
    },
    {
      path: '/code',
      component: () => import('@renderer/views/Code.vue')
    }
  ]
})

export default router
