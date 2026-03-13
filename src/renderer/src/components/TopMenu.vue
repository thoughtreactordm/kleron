<template>
  <UHeader :ui="{ container: 'mx-0 !px-2 !max-w-none' }" toggle-side="left">
    <template #left>
      <div class="flex items-center gap-2">
        <span class="font-mono text-lg font-medium">aUB</span>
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

    <template v-if="hasProject && route.path !== '/settings'" #default>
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
        <template v-else>
          <UButton
            icon="i-lucide-settings"
            variant="ghost"
            size="sm"
            title="Settings (Ctrl+,)"
            @click="router.push('/settings')"
          />
          <UButton
            icon="i-lucide-git-branch"
            :variant="route.path === '/version-control' ? 'soft' : 'ghost'"
            size="sm"
            title="Version Control"
            @click="router.push('/version-control')"
          />
          <UButton
            icon="i-lucide-terminal"
            variant="ghost"
            size="sm"
            title="Toggle terminal (Ctrl+`)"
            @click="appStore.toggleTerminalPanel()"
          />
        </template>
      </section>
    </template>

    <template v-if="hasProject && route.path !== '/settings'" #body>
      <UNavigationMenu :items="modes" size="sm" variant="link" orientation="vertical" />
    </template>
  </UHeader>
</template>

<script setup lang="ts">
import type { DropdownMenuItem, NavigationMenuItem } from '@nuxt/ui'
import { computed, ref, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAppStore } from '@renderer/stores/app'
import { useDialog } from '@renderer/composables/useDialog'
import { basename } from 'path-browserify'
import type { RecentProject } from '@renderer/types'

const appStore = useAppStore()
const route = useRoute()
const router = useRouter()
const { openFolder } = useDialog()
const recentProjects = ref<RecentProject[]>([])

async function refreshRecentProjects(): Promise<void> {
  const raw = await window.api.storeGet('recentProjects')
  const list = Array.isArray(raw) ? raw : []
  recentProjects.value = list
    .filter(
      (r): r is RecentProject => r && typeof r.path === 'string' && typeof r.name === 'string'
    )
    .slice(0, 10)
}

onMounted(refreshRecentProjects)
watch(() => appStore.currentProject, refreshRecentProjects)

async function handleOpenFolder(): Promise<void> {
  const project = await openFolder()
  if (!project) return
  await appStore.openProject(project)
  router.push('/')
}

async function handleNewProject(): Promise<void> {
  await handleOpenFolder()
}

async function handleCloseProject(): Promise<void> {
  await appStore.closeProject()
  router.push('/welcome')
}

async function handleOpenRecent(path: string): Promise<void> {
  const name = basename(path)
  await appStore.openProject({ path, name })
  router.push('/')
}

interface MenuBarItem {
  label: string
  items?: DropdownMenuItem[][]
}

const menuBar = computed<MenuBarItem[]>(() => {
  const openRecentItem: DropdownMenuItem =
    recentProjects.value.length > 0
      ? {
          label: 'Open Recent…',
          icon: 'i-lucide-history',
          children: [
            recentProjects.value.map((r) => ({
              label: r.name,
              icon: 'i-lucide-folder',
              onSelect: () => handleOpenRecent(r.path)
            }))
          ]
        }
      : {
          label: 'No recent projects',
          icon: 'i-lucide-history',
          disabled: true
        }

  return [
    {
      label: 'File',
      items: [
        [
          { label: 'New', kbds: ['ctrl', 'shift', 'n'], onSelect: () => handleNewProject() },
          { label: 'Open', kbds: ['ctrl', 'o'], onSelect: () => handleOpenFolder() },
          openRecentItem
        ],
        [
          { label: 'Save', disabled: true },
          { label: 'Save As', disabled: true }
        ],
        [
          {
            label: 'Close Project',
            disabled: !appStore.currentProject,
            onSelect: () => handleCloseProject()
          }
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
  ]
})

const hasProject = computed(() => !!appStore.currentProject)

const modes = computed<NavigationMenuItem[]>(() => [
  {
    label: 'SPEC',
    to: '/',
    icon: 'i-lucide-file-text'
  },
  {
    label: 'CHAT',
    to: '/chat',
    icon: 'i-lucide-message-square'
  },
  {
    label: 'CODE',
    to: '/code',
    icon: 'i-lucide-code-2'
  }
])

defineShortcuts({
  'ctrl_,': () => (route.path === '/settings' ? router.back() : router.push('/settings'))
})
</script>
