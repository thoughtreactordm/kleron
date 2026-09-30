import { createRouter, createWebHashHistory } from 'vue-router'

// Hash history: production loads index.html from disk, so a path-based route
// (file:///welcome) would be looked up as a file on reload and fail, leaving a
// grey window. With the route in the hash, a reload always loads index.html.
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/welcome', component: () => import('@renderer/views/Welcome.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/welcome' }
  ]
})

export default router
