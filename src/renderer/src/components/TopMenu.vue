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
              :ui="{ content: 'w-56' }"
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

    <template v-if="showModes" #default>
      <UNavigationMenu :items="modes" size="sm" variant="link" />
    </template>
    <template #right>
      <section class="flex items-center gap-2 justify-end w-full">
        <UButton
          v-if="route.path === '/settings'"
          icon="i-lucide-arrow-left"
          variant="ghost"
          size="sm"
          title="Back to project"
          @click="router.back()"
        />
        <UButton
          v-else
          icon="i-lucide-settings"
          variant="ghost"
          size="sm"
          title="Settings (Ctrl+,)"
          @click="router.push('/settings')"
        />
        <UButton
          icon="i-lucide-terminal"
          variant="ghost"
          size="sm"
          title="Toggle terminal (Ctrl+`)"
          @click="appStore.toggleTerminalPanel()"
        />
      </section>
    </template>

    <template v-if="showModes" #body>
      <UNavigationMenu :items="modes" size="sm" variant="link" orientation="vertical" />
    </template>
  </UHeader>
</template>

<script setup lang="ts">
import type { DropdownMenuItem, NavigationMenuItem } from '@nuxt/ui'
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAppStore } from '@renderer/stores/app'
import { useDialog } from '@renderer/composables/useDialog'

const appStore = useAppStore()
const route = useRoute()
const router = useRouter()
const { openFolder } = useDialog()

async function handleOpenFolder(): Promise<void> {
  const project = await openFolder()
  if (!project) return
  appStore.openProject(project)
  router.push('/')
}

async function handleNewProject(): Promise<void> {
  await handleOpenFolder()
}

const showModes = computed(() => route.path !== '/welcome' && route.path !== '/settings')

interface MenuBarItem {
  label: string
  items?: DropdownMenuItem[][]
}

const menuBar = computed<MenuBarItem[]>(() => [
  {
    label: 'File',
    items: [
      [
        { label: 'New', kbds: ['ctrl', 'shift', 'n'], onSelect: () => handleNewProject() },
        { label: 'Open', kbds: ['ctrl', 'o'], onSelect: () => handleOpenFolder() }
      ],
      [
        { label: 'Save', disabled: true },
        { label: 'Save As', disabled: true }
      ]
    ]
  },
  {
    label: 'Edit',
    items: [
      [
        { label: 'Undo', disabled: true },
        { label: 'Redo', disabled: true }
      ],
      [
        { label: 'Cut', disabled: true },
        { label: 'Copy', disabled: true },
        { label: 'Paste', disabled: true }
      ]
    ]
  },
  {
    label: 'View',
    items: [
      [
        {
          label: 'File Explorer',
          kbds: ['ctrl', 'shift', 'e'],
          icon: appStore.isFileExplorerOpen ? 'i-lucide-check' : undefined,
          onSelect: () => appStore.toggleFileExplorer()
        },
        {
          label: 'Terminal Panel',
          kbds: ['ctrl', '`'],
          icon: appStore.isTerminalPanelOpen ? 'i-lucide-check' : undefined,
          onSelect: () => appStore.toggleTerminalPanel()
        }
      ],
      [{ label: 'Settings', kbds: ['ctrl', ','], onSelect: () => router.push('/settings') }]
    ]
  },
  {
    label: 'Go',
    items: [
      [
        { label: 'Back', disabled: true },
        { label: 'Forward', disabled: true }
      ],
      [{ label: 'Go to File...', disabled: true }]
    ]
  }
])

const modes: NavigationMenuItem[] = [
  { label: 'SPEC', to: '/', icon: 'i-lucide-file-text' },
  { label: 'CHAT', to: '/chat', icon: 'i-lucide-message-square' },
  { label: 'CODE', to: '/code', icon: 'i-lucide-code-2' }
]

defineShortcuts({
  'ctrl_,': () => (route.path === '/settings' ? router.back() : router.push('/settings'))
})
</script>
