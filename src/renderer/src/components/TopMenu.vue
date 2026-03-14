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

    <template v-if="hasProject && route.path !== '/settings'" #default>
      <UNavigationMenu :items="modes" size="sm" variant="link" />
    </template>
    <template #right>
      <!-- pr-[138px] reserves space for the Windows native window controls overlay (~3×46px) -->
      <section class="flex items-center gap-2 justify-end w-full pr-[138px]">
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
import { computed, ref, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAppStore } from '@renderer/stores/app'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useDialog } from '@renderer/composables/useDialog'
import { basename } from 'path-browserify'
import type { RecentProject } from '@renderer/types'
import { menuSchema, type MenuActionId, type MenuSchemaLeaf } from '@shared/menuSchema'

const appStore = useAppStore()
const reviewStore = useReviewStore()
const terminalStore = useTerminalStore()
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
  'view:terminal': () => appStore.toggleTerminalPanel(),
  'view:settings': () => (route.path === '/settings' ? router.back() : router.push('/settings')),
  'go:back': () => {},
  'go:forward': () => {},
  'go:file': () => {}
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

defineShortcuts({
  'ctrl_,': () => (route.path === '/settings' ? router.back() : router.push('/settings'))
})
</script>
