<template>
  <UHeader :ui="{ container: 'mx-0 !px-2 !max-w-none' }" toggle-side="left">
    <template #left>
      <div class="flex items-center gap-2">
        <span class="font-mono text-lg font-medium">allUrBase</span>
        <div class="flex items-center">
          <template v-for="menu in menuBar" :key="menu.label">
            <UDropdownMenu
              v-if="menu.items"
              :items="menu.items"
              size="sm"
              :modal="false"
              :content="{ align: 'start' }"
            >
              <UButton
                :label="menu.label"
                variant="ghost"
                color="neutral"
                size="sm"
                :ui="{ label: 'font-light text-xs' }"
              />
            </UDropdownMenu>
            <UButton
              v-else
              :label="menu.label"
              variant="ghost"
              color="neutral"
              size="sm"
              :ui="{ label: 'font-light text-xs' }"
            />
          </template>
        </div>
      </div>
    </template>

    <template #default>
      <UNavigationMenu :items="modes" size="sm" variant="link" />
    </template>
    <template #right>
      <section class="flex items-center gap-2 justify-end w-full">
        <UButton icon="i-lucide-terminal" variant="ghost" size="sm" />
      </section>
    </template>

    <template #body>
      <UNavigationMenu :items="modes" size="sm" variant="link" orientation="vertical" />
    </template>
  </UHeader>
</template>

<script setup lang="ts">
import type { DropdownMenuItem, NavigationMenuItem } from '@nuxt/ui'
import { ref } from 'vue'

interface MenuBarItem {
  label: string
  items?: DropdownMenuItem[][]
}

const menuBar = ref<MenuBarItem[]>([
  {
    label: 'File',
    items: [
      [{ label: 'New' }, { label: 'Open' }],
      [{ label: 'Save' }, { label: 'Save As' }]
    ]
  },
  { label: 'Edit' },
  { label: 'View' },
  { label: 'Go' }
])

const modes = ref<NavigationMenuItem[]>([
  { label: 'SPEC', to: '/', icon: 'i-lucide-file-text' },
  { label: 'CHAT', to: '/chat', icon: 'i-lucide-message-square' },
  { label: 'CODE', to: '/code', icon: 'i-lucide-code-2' }
])
</script>
