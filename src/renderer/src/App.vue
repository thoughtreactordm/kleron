<template>
  <UApp>
    <TopMenu />

    <UMain :ui="{ base: 'h-[calc(100vh-var(--ui-header-height))]' }">
      <RouterView />
    </UMain>
  </UApp>
</template>

<script setup lang="ts">
import TopMenu from './components/TopMenu.vue'
</script>
