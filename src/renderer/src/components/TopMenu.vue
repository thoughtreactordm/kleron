<template>
  <UHeader :ui="{ root: 'titlebar-drag', container: 'mx-0 !px-2 !max-w-none' }" toggle-side="left">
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

    <template v-if="hasProject" #default>
      <UNavigationMenu :items="modes" size="sm" variant="link" />
    </template>
    <template #right>
      <!-- pr-[138px] reserves space for the Windows native window controls overlay (~3×46px) -->
      <section class="flex items-center gap-2 justify-end w-full pr-[138px]">
        <UButton
          icon="i-lucide-settings"
          :variant="route.path === '/settings' ? 'soft' : 'ghost'"
          size="sm"
          title="Settings (Ctrl+,)"
          @click="route.path === '/settings' ? router.back() : router.push('/settings')"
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
        >
          <template v-if="terminalStore.runningAgentCount > 0" #trailing>
            <UBadge
              :label="String(terminalStore.runningAgentCount)"
              color="primary"
              variant="solid"
              size="sm"
            />
          </template>
        </UButton>
      </section>
    </template>

    <template v-if="hasProject" #body>
      <UNavigationMenu :items="modes" size="sm" variant="link" orientation="vertical" />
    </template>
  </UHeader>

  <UModal
    v-model:open="showOpenSource"
    title="Open Source"
    description="allUrBase is built on these open source packages."
    :ui="{ footer: 'justify-center' }"
  >
    <template #body>
      <ul class="divide-y divide-default">
        <li
          v-for="pkg in openSourcePackages"
          :key="pkg.name"
          class="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
        >
          <div>
            <p class="text-sm font-medium">{{ pkg.name }}</p>
            <p class="text-xs text-muted mt-0.5">{{ pkg.description }}</p>
          </div>
          <UBadge :label="pkg.license" color="neutral" variant="soft" size="sm" class="shrink-0" />
        </li>
      </ul>
    </template>
    <template #footer>
      <UButton label="Close" color="neutral" variant="soft" @click="showOpenSource = false" />
    </template>
  </UModal>

  <UModal v-model:open="showAbout" title="About allUrBase" :ui="{ footer: 'justify-center' }">
    <template #body>
      <div class="flex flex-col items-center gap-3 py-2 text-center">
        <span class="font-mono text-3xl font-bold">aUB</span>
        <p class="text-sm text-muted">allUrBase</p>
        <UBadge :label="`v${appVersion}`" color="primary" variant="soft" size="md" />
        <p class="text-xs text-muted mt-2">Built with love by Michael DeLally</p>
      </div>
    </template>
    <template #footer>
      <UButton label="Close" color="neutral" variant="soft" @click="showAbout = false" />
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { DropdownMenuItem, NavigationMenuItem } from '@nuxt/ui'
import { computed, ref, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useDialog } from '@renderer/composables/useDialog'
import { basename } from 'path-browserify'
import type { RecentProject } from '@renderer/types'
import { menuSchema, type MenuActionId, type MenuSchemaLeaf } from '@shared/menuSchema'
import { useShortcuts } from '@renderer/composables/useShortcuts'

const appStore = useAppStore()
const settingsStore = useSettingsStore()
const reviewStore = useReviewStore()
const terminalStore = useTerminalStore()
const route = useRoute()
const router = useRouter()
const { openFolder } = useDialog()
const recentProjects = ref<RecentProject[]>([])
const showAbout = ref(false)
const showOpenSource = ref(false)
const appVersion = __APP_VERSION__

const openSourcePackages = [
  { name: 'Electron', description: 'Cross-platform desktop app framework using Chromium and Node.js', license: 'MIT' },
  { name: 'Vue 3', description: 'Progressive JavaScript framework for building user interfaces', license: 'MIT' },
  { name: '@nuxt/ui', description: 'Headless UI component library powered by Tailwind CSS', license: 'MIT' },
  { name: 'Tailwind CSS', description: 'Utility-first CSS framework for rapid UI development', license: 'MIT' },
  { name: 'Vite / electron-vite', description: 'Next-generation frontend tooling and Electron build integration', license: 'MIT' },
  { name: 'Monaco Editor', description: 'The code editor that powers VS Code, embedded in the browser', license: 'MIT' },
  { name: 'xterm.js', description: 'A terminal emulator component for the web', license: 'MIT' },
  { name: 'Pinia', description: 'Type-safe, extensible state management for Vue', license: 'MIT' },
  { name: 'Vue Router', description: 'Official client-side router for Vue.js single-page applications', license: 'MIT' },
  { name: 'TypeScript', description: 'Typed superset of JavaScript that compiles to plain JavaScript', license: 'Apache-2.0' }
]

async function refreshRecentProjects(): Promise<void> {
  const raw = await window.api.storeGet('recentProjects')
  const list = Array.isArray(raw) ? raw : []
  recentProjects.value = list
    .filter(
      (r): r is RecentProject => r && typeof r.path === 'string' && typeof r.name === 'string'
    )
    .slice(0, 10)
}

let unsubscribeMenuAction: (() => void) | null = null

onMounted(() => {
  refreshRecentProjects()
  unsubscribeMenuAction = window.api.onMenuAction((action) => {
    actionHandlers[action as MenuActionId]?.()
  })
})

onUnmounted(() => {
  unsubscribeMenuAction?.()
})

watch(() => appStore.currentProject, refreshRecentProjects)

async function handleOpenFolder(): Promise<void> {
  const project = await openFolder()
  if (!project) return
  await appStore.openProject(project)
  router.push('/')
}

async function handleOpenRecent(path: string): Promise<void> {
  const name = basename(path)
  await appStore.openProject({ path, name })
  router.push('/')
}

// Single map of all action handlers — used by both in-app clicks and native menu IPC
const actionHandlers: Record<MenuActionId, () => void> = {
  'file:new': () => handleOpenFolder(),
  'file:open': () => handleOpenFolder(),
  'file:openRecent': () => {}, // handled inline via dynamic submenu rendering
  'file:save': () => {},
  'file:saveAs': () => {},
  'file:close': async () => {
    await appStore.closeProject()
    router.push('/welcome')
  },
  'edit:undo': () => {},
  'edit:redo': () => {},
  'edit:cut': () => {},
  'edit:copy': () => {},
  'edit:paste': () => {},
  'view:explorer': () => appStore.toggleFileExplorer(),
  'view:timeline': () => {
    appStore.toggleTimelinePanel()
    settingsStore.set('timeline.panelOpen', appStore.isTimelinePanelOpen)
  },
  'view:terminal': () => appStore.toggleTerminalPanel(),
  'view:settings': () => (route.path === '/settings' ? router.back() : router.push('/settings')),
  'go:back': () => {},
  'go:forward': () => {},
  'go:file': () => {},
  'help:about': () => {
    showAbout.value = true
  },
  'help:openSource': () => {
    showOpenSource.value = true
  }
}

function schemaLeafToDropdownItem(item: MenuSchemaLeaf): DropdownMenuItem {
  // Dynamic item: expand into a submenu of recent projects
  if (item.dynamic === 'recentProjects') {
    return recentProjects.value.length > 0
      ? {
          label: item.label,
          icon: 'i-lucide-history',
          children: [
            recentProjects.value.map((r) => ({
              label: r.name,
              icon: 'i-lucide-folder',
              onSelect: () => handleOpenRecent(r.path)
            }))
          ]
        }
      : { label: item.label, icon: 'i-lucide-history', disabled: true }
  }

  // Checked-icon state for toggle actions (in-app only)
  let icon: string | undefined
  if (item.action === 'view:explorer')
    icon = appStore.isFileExplorerOpen ? 'i-lucide-check' : undefined
  if (item.action === 'view:timeline')
    icon = appStore.isTimelinePanelOpen ? 'i-lucide-check' : undefined
  if (item.action === 'view:terminal')
    icon = appStore.isTerminalPanelOpen ? 'i-lucide-check' : undefined

  return {
    label: item.label,
    kbds: item.kbds,
    icon,
    disabled:
      item.disabled || (item.disabledWhen === 'noProject' ? !appStore.currentProject : false),
    onSelect: () => actionHandlers[item.action]()
  }
}

interface MenuBarItem {
  label: string
  items?: DropdownMenuItem[][]
}

const menuBar = computed<MenuBarItem[]>(() =>
  menuSchema.map((group) => ({
    label: group.label,
    items: group.sections.map((section) => section.map(schemaLeafToDropdownItem))
  }))
)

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
    label: 'BUILD',
    to: '/build',
    icon: 'i-lucide-blocks'
  },
  {
    label: 'CODE',
    to: '/code',
    icon: 'i-lucide-code-2'
  },
  {
    label: 'REVIEW',
    to: '/review',
    icon: 'i-lucide-view',
    badge:
      reviewStore.unreviewedCount > 0
        ? {
            label: String(reviewStore.unreviewedCount),
            color: 'primary' as const,
            variant: 'solid' as const,
            size: 'sm' as const
          }
        : undefined
  }
])

const { resolve } = useShortcuts()

defineShortcuts(
  computed(() => {
    const key = resolve('settings.toggle')
    if (!key) return {}
    return { [key]: () => (route.path === '/settings' ? router.back() : router.push('/settings')) }
  })
)
</script>
