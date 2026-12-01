<template>
  <UHeader
    title=""
    :ui="{
      root: headerRootClass,
      container: 'mx-0 !px-2 !max-w-none'
    }"
    :toggle="false"
  >
    <template #left>
      <div
        v-if="!isMac()"
        class="flex items-center gap-2"
        @pointerdown.capture="captureMenuTarget"
      >
        <!-- First in the row, ahead of the collapsed menu, so its centre (px-2 +
             half of 36px = 26px) never moves; the Spaces strip is sized to that
             centre rather than the header reserving a cell for the strip -->
        <HubLogoButton />
        <!-- Narrow widths (or forced via the Minimal Top Menu setting): collapse
             the menu bar into a single multi-level dropdown -->
        <UDropdownMenu
          :items="mobileMenuItems"
          size="sm"
          :modal="false"
          :open="openMenu === COLLAPSED_MENU"
          :content="menuContent"
          :ui="{ content: 'w-56' }"
          :class="minimalTopMenu ? '' : 'lg:hidden'"
          @update:open="setMenuOpen(COLLAPSED_MENU, $event)"
        >
          <UButton
            :ref="(el) => setMenuTrigger(COLLAPSED_MENU, el)"
            icon="i-lucide-menu"
            variant="ghost"
            color="neutral"
            size="sm"
            aria-label="Menu"
            :class="openMenu === COLLAPSED_MENU ? menuTriggerClass : ''"
          />
          <template #content-top="{ sub }">
            <TabJoinSeam
              v-if="!sub"
              :join="openMenu === COLLAPSED_MENU ? menuJoin : null"
            />
          </template>
        </UDropdownMenu>
        <div
          class="items-center"
          :class="minimalTopMenu ? 'hidden' : 'hidden lg:flex'"
        >
          <template
            v-for="menu in menuBar"
            :key="menu.label"
          >
            <UDropdownMenu
              v-if="menu.items"
              :items="menu.items"
              size="sm"
              :modal="false"
              :open="openMenu === menu.label"
              :content="menuContent"
              :ui="{ content: 'w-56' }"
              @update:open="setMenuOpen(menu.label, $event)"
            >
              <UButton
                :ref="(el) => setMenuTrigger(menu.label, el)"
                :label="menu.label"
                variant="ghost"
                color="neutral"
                size="sm"
                :class="openMenu === menu.label ? menuTriggerClass : ''"
                :ui="{ label: 'font-light text-xs' }"
              >
                <!-- Inverted neutral reads under any theme or token set -->
                <template
                  v-if="menu.count"
                  #trailing
                >
                  <UBadge
                    :label="String(menu.count)"
                    color="neutral"
                    variant="solid"
                    size="sm"
                    class="min-w-4 justify-center rounded-full px-1 py-0 leading-4"
                  />
                </template>
              </UButton>
              <template #content-top="{ sub }">
                <TabJoinSeam
                  v-if="!sub"
                  :join="openMenu === menu.label ? menuJoin : null"
                />
              </template>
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
      <!-- macOS uses the native menu bar, so only the logo sits here, first at
           26px like Windows and Linux, with the traffic lights to its right
           (trafficLightPosition, WindowManager.ts). The pad clears the lights:
           a fixed 4.75rem past the logo's 2.75rem, or the overlay's own inset
           if Chromium reports one further right. -->
      <span
        v-else
        class="flex items-center"
      >
        <HubLogoButton />
        <span
          aria-hidden="true"
          class="w-[max(4.75rem,calc(env(titlebar-area-x,0px)_-_2.75rem))] shrink-0"
        />
      </span>
    </template>

    <template
      v-if="inSpace"
      #default
    >
      <ProjectPicker />
    </template>

    <template #right>
      <section class="flex items-center gap-2 justify-end w-full">
        <UTooltip
          v-if="inSpace && layoutStore.editorModeAllowed"
          :text="workspaceMode === 'editor' ? 'Switch to Chat Mode' : 'Switch to Editor Mode'"
        >
          <UButton
            :icon="
              workspaceMode === 'editor' ? 'i-lucide-layout-panel-left' : 'i-lucide-messages-square'
            "
            :label="workspaceMode === 'editor' ? 'Editor' : 'Chat'"
            :variant="workspaceMode === 'editor' ? 'soft' : 'ghost'"
            :color="workspaceMode === 'editor' ? 'primary' : 'neutral'"
            size="sm"
            aria-label="Toggle workspace mode"
            @click="layoutStore.toggleWorkspaceMode()"
          />
        </UTooltip>
        <UDropdownMenu
          v-if="inSpace"
          :items="presetItems"
          size="sm"
          :modal="false"
          :content="{ align: 'center' }"
          :ui="{ content: 'w-48' }"
        >
          <UButton
            :label="layoutStore.activePreset"
            :icon="
              presetIcons[layoutStore.activePreset as LayoutPresetName] ?? 'i-lucide-layout-grid'
            "
            variant="soft"
            color="neutral"
            size="sm"
            trailing-icon="i-lucide-chevron-down"
          />
        </UDropdownMenu>
        <UDropdownMenu
          :items="colorModeItems"
          size="sm"
          :modal="false"
          :content="{ align: 'end' }"
        >
          <UButton
            :icon="colorModeIcon"
            variant="ghost"
            color="neutral"
            size="sm"
            aria-label="Color mode"
          />
        </UDropdownMenu>
        <UTooltip text="Settings (Ctrl+,)">
          <UButton
            icon="i-lucide-settings"
            :variant="isSettingsOpen() ? 'soft' : 'ghost'"
            size="sm"
            @click="toggleSettings()"
          />
        </UTooltip>
        <!-- <UButton
          icon="i-lucide-git-branch"
          :variant="isPanelOpen('git') ? 'soft' : 'ghost'"
          size="sm"
          title="Version Control"
          @click="toggleDockviewPanel('git')"
        />
        <UButton
          icon="i-lucide-terminal"
          variant="ghost"
          size="sm"
          title="Toggle terminal (Ctrl+`)"
          @click="toggleDockviewPanel('terminal')"
        >
          <template
            v-if="terminalStore.runningAgentCount > 0"
            #trailing
          >
            <UBadge
              :label="String(terminalStore.runningAgentCount)"
              color="primary"
              variant="solid"
              size="sm"
            />
          </template>
        </UButton> -->
      </section>
    </template>
  </UHeader>

  <UModal
    v-model:open="showOpenSource"
    title="Open Source"
    description="Kleron is built on these open source packages."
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
            <p class="type-item-title">{{ pkg.name }}</p>
            <p class="text-xs text-muted mt-0.5">{{ pkg.description }}</p>
          </div>
          <UBadge
            :label="pkg.license"
            color="neutral"
            variant="soft"
            size="sm"
            class="shrink-0"
          />
        </li>
      </ul>
    </template>
    <template #footer>
      <UButton
        label="Close"
        color="neutral"
        variant="soft"
        @click="showOpenSource = false"
      />
    </template>
  </UModal>

  <UModal
    v-model:open="showSavePresetModal"
    title="Save Layout Preset"
    :ui="{ footer: 'justify-end' }"
  >
    <template #body>
      <UFormField label="Preset name">
        <UInput
          v-model="savePresetName"
          placeholder="e.g. My Layout"
          autofocus
          class="w-full"
          @keydown.enter="confirmSavePreset"
        />
      </UFormField>
    </template>
    <template #footer>
      <UButton
        label="Cancel"
        color="neutral"
        variant="ghost"
        @click="showSavePresetModal = false"
      />
      <UButton
        label="Save"
        color="primary"
        :disabled="!savePresetName.trim()"
        @click="confirmSavePreset"
      />
    </template>
  </UModal>

  <UModal
    v-model:open="showAbout"
    title="About Kleron"
    :ui="{ footer: 'justify-center' }"
  >
    <template #body>
      <div class="flex flex-col items-center gap-3 py-2 text-center">
        <span class="font-mono text-lg font-medium text-primary">
          <Logo
            width="172"
            height="172"
          />
        </span>
        <span class="font-mono text-3xl font-bold">Kleron</span>
        <p class="text-sm text-muted">Human-centric Agentic IDE</p>
        <UBadge
          :label="`v${appVersion}`"
          color="primary"
          variant="soft"
          size="md"
        />
        <p class="text-xs text-muted mt-2">Built with ❤️ by Thought Reactor</p>
      </div>
    </template>
    <template #footer>
      <UButton
        label="Close"
        color="neutral"
        variant="soft"
        @click="showAbout = false"
      />
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { isMac } from '@shared/platform'
import Logo from './layout/Logo.vue'
import HubLogoButton from './hub/HubLogoButton.vue'
import HubGlyph from './hub/HubGlyph.vue'
import { useSpaceRegistry, useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { localSpaces } from '@shared/spaces'
import { isSpacesMenuAction, type SpacesMenuItemKind } from '@shared/spacesMenu'
import ProjectPicker from './ProjectPicker.vue'
import TabJoinSeam from './layout/TabJoinSeam.vue'
import { TAB_JOIN_GAP, useTabJoin } from '@renderer/composables/useTabJoin'

import type { DropdownMenuItem } from '@nuxt/ui'
import { computed, markRaw, ref, shallowRef, watch, onMounted, onUnmounted } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { useCodeStore } from '@renderer/stores/code'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'
import { useLayoutStore, presetsForMode } from '@renderer/stores/layout'
import { storeToRefs } from 'pinia'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import type { LayoutPresetName } from '@renderer/stores/layout'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useSettingsStore } from '@renderer/stores/settings'
import type { ColorModePreference } from '@shared/settings/schema'
import { stepUiScale } from '@shared/settings/defaults'
import { useDialog } from '@renderer/composables/useDialog'
import { useProseFiles } from '@renderer/composables/useProseFiles'
import { basename } from 'path-browserify'
import {
  menuSchema,
  isPaletteCommandAction,
  type MenuActionId,
  type MenuOwnedActionId,
  type MenuSchemaLeaf
} from '@shared/menuSchema'
import type { EditCommand } from '@shared/contextMenu'
import {
  captureEditTarget,
  restoreEditTarget,
  isEditableTarget,
  type EditTarget
} from '@renderer/utils/editTarget'
import { notifyClaimRefused } from '@renderer/utils/notifyClaimRefused'
import { notifyError } from '@renderer/utils/notifyError'
import { useCommandRegistry } from '@renderer/composables/useCommandRegistry'
import { bindingToKbds, useShortcuts } from '@renderer/composables/useShortcuts'
import {
  EDITOR_EDIT_COMMANDS,
  EDITOR_NAV_COMMANDS
} from '@renderer/composables/commands/useEditorCommands'
import {
  saveWorkspaceAs,
  openWorkspaceFromDialog,
  openWorkspaceAt,
  workspacesEnabled
} from '@renderer/composables/commands/useWorkspaceCommands'

const appStore = useAppStore()
const chatStore = useChatStore()
const codeStore = useCodeStore()
const commandPalette = useCommandPaletteStore()
const { commands, registerAction } = useCommandRegistry()
const layoutStore = useLayoutStore()
const { workspaceMode } = storeToRefs(layoutStore)
const onboardingStore = useOnboardingStore()
const settingsNavigation = useSettingsNavigationStore()
const settingsStore = useSettingsStore()
const minimalTopMenu = computed(() => settingsStore.get('general.minimalTopMenu'))

const COLOR_MODE_OPTIONS: { value: ColorModePreference; label: string; icon: string }[] = [
  { value: 'system', label: 'System', icon: 'i-lucide-monitor' },
  { value: 'light', label: 'Light', icon: 'i-lucide-sun' },
  { value: 'dark', label: 'Dark', icon: 'i-lucide-moon' }
]

const colorModeIcon = computed(() => {
  const current = COLOR_MODE_OPTIONS.find(
    (o) => o.value === settingsStore.get('appearance.colorMode')
  )
  return current?.icon ?? 'i-lucide-moon'
})

const colorModeItems = computed<DropdownMenuItem[][]>(() => {
  const current = settingsStore.get('appearance.colorMode')
  return [
    COLOR_MODE_OPTIONS.map((option) => ({
      label: option.label,
      icon: current === option.value ? 'i-lucide-check' : option.icon,
      onSelect: () => void settingsStore.set('appearance.colorMode', option.value)
    }))
  ]
})
const { openFolder } = useDialog()
const { saveDoc: saveProseDoc, saveAllDirty: saveAllDirtyProse } = useProseFiles()
// File > Open Recent: the space registry's newest ten of each kind (WS35-1).
const spaceRegistry = useSpaceRegistry()
const recentProjects = computed(() =>
  localSpaces(spaceRegistry.entries.value, 'project').slice(0, 10)
)
const recentWorkspaces = computed(() =>
  localSpaces(spaceRegistry.entries.value, 'workspace').slice(0, 10)
)
const showAbout = ref(false)
const showOpenSource = ref(false)
const appVersion = __APP_VERSION__
// macOS keeps the corner for the logo (H20): the lights sit after it, so the
// header isn't inset past them; its left slot pads after them instead.
const headerRootClass = computed(
  () =>
    `titlebar-drag ${isMac() ? '' : 'titlebar-inset'} spaced:bg-canvas spaced:backdrop-blur-none spaced:border-b-0`
)

const openSourcePackages = [
  {
    name: 'Electron',
    description: 'Cross-platform desktop app framework using Chromium and Node.js',
    license: 'MIT'
  },
  {
    name: 'Vite / electron-vite',
    description: 'Next-generation frontend tooling and Electron build integration',
    license: 'MIT'
  },
  {
    name: 'Vue 3',
    description: 'Progressive JavaScript framework for building user interfaces',
    license: 'MIT'
  },
  {
    name: '@nuxt/ui',
    description: 'UI component library powered by Tailwind CSS',
    license: 'MIT'
  },
  {
    name: 'Tailwind CSS',
    description: 'Utility-first CSS framework for rapid UI development',
    license: 'MIT'
  },
  {
    name: 'CodeMirror',
    description: 'Extensible code editor component for the web',
    license: 'MIT'
  },
  { name: 'xterm.js', description: 'A terminal emulator component for the web', license: 'MIT' }
]

let unsubscribeMenuAction: (() => void) | null = null

/** App-UI zoom = the `appearance.uiScale` setting, stepped along UI_SCALE_STEPS. */
async function stepAppZoom(direction: 'in' | 'out'): Promise<void> {
  const current = settingsStore.get('appearance.uiScale') as number
  await settingsStore.set('appearance.uiScale', stepUiScale(current, direction))
}

onMounted(() => {
  unsubscribeMenuAction = window.api.onMenuAction((action) => {
    if (isSpacesMenuAction(action)) spacesStrip.runMenuAction(action)
    else runMenuAction(action as MenuActionId)
  })
})

onUnmounted(() => {
  unsubscribeMenuAction?.()
})

async function handleOpenFolder(): Promise<void> {
  try {
    const project = await openFolder()
    if (!project) return
    const opened = await appStore.openProject(project)
    if (!opened.ok) notifyClaimRefused(project.name, opened.holder)
  } catch (error) {
    notifyError({ title: "Couldn't open the folder", error })
  }
}

async function handleOpenRecent(path: string): Promise<void> {
  const name = basename(path)
  try {
    const opened = await appStore.openProject({ path, name })
    if (!opened.ok) notifyClaimRefused(name, opened.holder)
  } catch (error) {
    notifyError({ title: `Couldn't open ${name}`, error })
  }
}

async function handleOpenRecentWorkspace(path: string): Promise<void> {
  try {
    await openWorkspaceAt(path)
  } catch (error) {
    notifyError({ title: `Couldn't open the workspace ${basename(path)}`, error })
  }
}

function toggleDockviewPanel(panelId: string): void {
  layoutStore.togglePanel(panelId)
}

function isPanelOpen(panelId: string): boolean {
  return layoutStore.isPanelOpen(panelId)
}

// Settings opens differently per app state: in a space, it's a Dockview panel in
// the grid; in the Hub the grid is hidden (or there is none), so it's the
// right-side slideover.
function toggleSettings(): void {
  if (inSpace.value) {
    if (!isPanelOpen('settings') && !onboardingStore.requireMode()) return
    toggleDockviewPanel('settings')
  } else {
    settingsNavigation.toggle()
  }
}

function isSettingsOpen(): boolean {
  return inSpace.value ? isPanelOpen('settings') : settingsNavigation.isOpen
}

/** Focus + selection from just before a top menu opened; Edit actions run against it. */
const menuTarget = shallowRef<EditTarget | null>(null)

function captureMenuTarget(): void {
  // Switching menus while one is open would capture the open menu's own item.
  if (document.activeElement?.closest('[role="menu"]')) return
  menuTarget.value = captureEditTarget()
}

// Reka hands focus back to the menu button on close. Return it to where the
// user was instead, unless the chosen action already moved it somewhere.
function onCloseAutoFocus(event: Event): void {
  event.preventDefault()
  const target = menuTarget.value
  const lost = !document.activeElement || document.activeElement === document.body
  if (target && lost) restoreEditTarget(target)
}

// ── Open menu joins its sheet ──────────────────────────────────────────────
// As with the panel "+" (PanelTabAdd), the open menu button becomes a tab and
// its sheet hangs flush off it. One menu is open at a time, so the bar and the
// collapsed menu share a single join keyed by the open menu.
const COLLAPSED_MENU = '\0collapsed'
const openMenu = ref<string | null>(null)
const menuTriggers = new Map<string, HTMLElement>()

function setMenuTrigger(key: string, el: unknown): void {
  const node = (el as { $el?: unknown } | null)?.$el
  if (node instanceof HTMLElement) menuTriggers.set(key, node)
  else menuTriggers.delete(key)
}

function setMenuOpen(key: string, value: boolean): void {
  if (value) openMenu.value = key
  else if (openMenu.value === key) openMenu.value = null
}

const {
  join: menuJoin,
  sheetCornerClass: menuCornerClass,
  triggerClass: menuTriggerClass
} = useTabJoin(
  () => openMenu.value,
  () => (openMenu.value ? menuTriggers.get(openMenu.value) : null)
)

const menuContent = computed(() => ({
  align: 'start' as const,
  sideOffset: TAB_JOIN_GAP,
  onCloseAutoFocus,
  // The root sheet only; sub-menus take `ui.content`. `relative` places the
  // seam, and the flare sits outside the sheet, so it must not clip.
  class: `relative overflow-visible ${menuCornerClass.value}`
}))

function isEditDisabled(command: EditCommand): boolean {
  const target = menuTarget.value
  if (!target) return true
  if (isEditableTarget(target)) return false
  return command !== 'copy' || !target.range || target.range.collapsed
}

function runEditCommand(command: EditCommand): void {
  if (menuTarget.value) restoreEditTarget(menuTarget.value)
  window.api.contextMenuEdit(command).catch((error: unknown) => {
    notifyError({ title: `Couldn't run ${command}`, error })
  })
}

async function newChat(): Promise<void> {
  try {
    const id = await chatStore.createConversation()
    await layoutStore.openConversationPanel(id)
  } catch (error) {
    notifyError({ title: "Couldn't start a new chat", error })
  }
}

async function saveFiles(all: boolean): Promise<void> {
  try {
    if (all) await Promise.all([codeStore.saveAllDirty(), saveAllDirtyProse()])
    else {
      await codeStore.saveActiveTab()
      await saveProseDoc()
    }
  } catch (error) {
    notifyError({
      title: all ? "Couldn't save every file" : "Couldn't save the file",
      error,
      actions: [{ label: 'Retry', icon: 'i-lucide-rotate-ccw', onClick: () => saveFiles(all) }]
    })
  }
}

// Single map of all action handlers — used by both in-app clicks and native menu IPC
const actionHandlers: Record<MenuOwnedActionId, () => void> = {
  'file:open': () => handleOpenFolder(),
  'file:openRecent': () => {}, // handled inline via dynamic submenu rendering
  'file:save': () => void saveFiles(false),
  'file:saveAll': () => void saveFiles(true),
  'file:saveWorkspaceAs': () => void saveWorkspaceAs(),
  'file:openWorkspace': () => void openWorkspaceFromDialog(),
  'file:close': () => appStore.closeProject(),
  'edit:undo': () => runEditCommand('undo'),
  'edit:redo': () => runEditCommand('redo'),
  'edit:cut': () => runEditCommand('cut'),
  'edit:copy': () => runEditCommand('copy'),
  'edit:paste': () => runEditCommand('paste'),
  'edit:selectAll': () => runEditCommand('selectAll'),
  'edit:find': () => codeStore.runEditorCommand(EDITOR_EDIT_COMMANDS['edit:find']),
  'edit:replace': () => codeStore.runEditorCommand(EDITOR_EDIT_COMMANDS['edit:replace']),
  'view:commandPalette': () => commandPalette.open('command'),
  'view:explorer': () => toggleDockviewPanel('explorer'),
  'view:agents': () => toggleDockviewPanel('agents'),
  'view:terminal': () => toggleDockviewPanel('terminal'),
  'view:chat': () => void layoutStore.launchConversation(),
  'view:prose': () => toggleDockviewPanel('prose'),
  'view:git': () => toggleDockviewPanel('git'),
  'view:history': () => toggleDockviewPanel('history'),
  'view:editor': () => toggleDockviewPanel('editor'),
  'view:preview': () => toggleDockviewPanel('preview'),
  'view:insights': () => toggleDockviewPanel('insights'),
  'view:wellbeing': () => toggleDockviewPanel('wellbeing'),
  'view:settings': () => toggleSettings(),
  'view:zoomIn': () => void stepAppZoom('in'),
  'view:zoomOut': () => void stepAppZoom('out'),
  'view:zoomReset': () => void settingsStore.set('appearance.uiScale', 1),
  'go:file': () => commandPalette.open('file'),
  'go:definition': () => codeStore.runEditorCommand(EDITOR_NAV_COMMANDS['go:definition']),
  'go:references': () => codeStore.runEditorCommand(EDITOR_NAV_COMMANDS['go:references']),
  'go:symbol': () => codeStore.runEditorCommand(EDITOR_NAV_COMMANDS['go:symbol']),
  'go:line': () => codeStore.runEditorCommand(EDITOR_NAV_COMMANDS['go:line']),
  'panel:nextTab': () => layoutStore.cycleTab(1),
  'panel:previousTab': () => layoutStore.cycleTab(-1),
  'panel:nextGroup': () => layoutStore.cycleGroup(1),
  'panel:previousGroup': () => layoutStore.cycleGroup(-1),
  'agent:newChat': () => void newChat(),
  'help:about': () => {
    showAbout.value = true
  },
  'help:openSource': () => {
    showOpenSource.value = true
  }
}

// Palette entries seeded from the schema run the same handlers. Editor ids are
// skipped: useEditorCommands registers frame-deferred versions so the palette's
// close doesn't steal the focus those commands take.
for (const [id, handler] of Object.entries(actionHandlers)) {
  if (!(id in EDITOR_NAV_COMMANDS) && !(id in EDITOR_EDIT_COMMANDS)) registerAction(id, handler)
}

function runMenuAction(action: MenuActionId): void {
  if (isPaletteCommandAction(action)) {
    commands.value.find((c) => c.id === action)?.action()
    return
  }
  actionHandlers[action]?.()
}

/** View toggles backed by a Dockview panel, for their checked icon. */
const PANEL_TOGGLE_ACTIONS: Record<string, string> = {
  'view:explorer': 'explorer',
  'view:agents': 'agents',
  'view:terminal': 'terminal',
  'view:chat': 'chat',
  'view:prose': 'prose',
  'view:git': 'git',
  'view:history': 'history',
  'view:editor': 'editor',
  'view:preview': 'preview',
  'view:insights': 'insights',
  'view:wellbeing': 'wellbeing',
  'view:settings': 'settings'
}

function schemaLeafToDropdownItem(item: MenuSchemaLeaf): DropdownMenuItem {
  // Dynamic item: expand into a submenu of recent workspaces + projects. When
  // any workspace exists both groups get a label header; the projects-only case
  // stays a flat, unlabeled list (the long-standing behavior).
  if (item.dynamic === 'recentProjects') {
    // Recent workspaces are hidden while multi-folder workspaces are off (WS24-10).
    const offeredWorkspaces = workspacesEnabled() ? recentWorkspaces.value : []
    const workspaceItems: DropdownMenuItem[] = offeredWorkspaces.map((w) => ({
      label: w.name,
      icon: 'i-lucide-columns-2',
      ui: { itemLeadingIcon: 'text-primary' } as DropdownMenuItem['ui'],
      onSelect: () => handleOpenRecentWorkspace(w.path)
    }))
    const projectItems: DropdownMenuItem[] = recentProjects.value.map((r) => ({
      label: r.name,
      icon: 'i-lucide-folder',
      onSelect: () => handleOpenRecent(r.path)
    }))
    if (workspaceItems.length === 0 && projectItems.length === 0) {
      return { label: item.label, icon: 'i-lucide-history', disabled: true }
    }
    const children: DropdownMenuItem[][] =
      workspaceItems.length > 0
        ? [
            [{ label: 'Workspaces', type: 'label' as const }, ...workspaceItems],
            [{ label: 'Projects', type: 'label' as const }, ...projectItems]
          ].filter((section) => section.length > 1)
        : [projectItems]
    return { label: item.label, icon: 'i-lucide-history', children }
  }

  // Checked-icon state for toggle actions (in-app only, backed by dockview)
  let icon: string | undefined
  const panelId = PANEL_TOGGLE_ACTIONS[item.action]
  if (panelId) icon = isPanelOpen(panelId) ? 'i-lucide-check' : undefined

  return {
    label: item.label,
    kbds: item.kbds,
    icon,
    disabled:
      item.disabled ||
      (item.disabledWhen === 'noProject' ? !appStore.currentProject : false) ||
      (item.role ? isEditDisabled(item.role) : false),
    onSelect: () => runMenuAction(item.action)
  }
}

/** Hide View toggles for panels that are turned off (WS24-2), and in the Hub what acts on a space. */
function isLeafOffered(leaf: MenuSchemaLeaf): boolean {
  return layoutStore.isCommandOffered(leaf.action) && (inSpace.value || isHubLeaf(leaf))
}

/**
 * In the Hub, the menus offer only what works there: nothing that needs the
 * project (`noProject` items), panel toggles and tab/group cycling (the grid
 * is hidden behind it) or editor commands. Settings opens as the slideover.
 */
function isHubLeaf(leaf: MenuSchemaLeaf): boolean {
  const action: string = leaf.action
  if (leaf.disabledWhen === 'noProject') return false
  if (action in EDITOR_NAV_COMMANDS || action in EDITOR_EDIT_COMMANDS) return false
  if (action.startsWith('panel:')) return false
  return action === 'view:settings' || !(action in PANEL_TOGGLE_ACTIONS)
}

interface MenuBarItem {
  label: string
  items?: DropdownMenuItem[][]
  /** Number badge on the trigger (Spaces: other spaces that need you). */
  count?: number
}

// The Spaces menu (spec-hub, Spaces menu). Not in menuSchema: its items are
// the registry's spaces, so the strip builds one model for both this menu and
// the macOS native one (sent to main below).
const spacesStrip = useSpacesStrip()

const SPACES_ITEM_ICONS: Record<SpacesMenuItemKind, DropdownMenuItem['icon']> = {
  hub: markRaw(HubGlyph),
  back: 'i-lucide-undo-2',
  strip: 'i-lucide-panel-left',
  current: 'i-lucide-check',
  'needs-you': 'i-lucide-circle-alert',
  running: 'i-lucide-circle-play',
  idle: 'i-lucide-circle',
  pinned: 'i-lucide-pin',
  suspended: 'i-lucide-circle-pause',
  suspend: 'i-lucide-pause',
  close: 'i-lucide-power'
}

const spacesMenu = computed<MenuBarItem>(() => {
  const { count, sections } = spacesStrip.menu.value
  return {
    label: 'Spaces',
    count: count || undefined,
    items: sections.map((section) => [
      ...(section.label ? [{ label: section.label, type: 'label' as const }] : []),
      ...section.items.map((item): DropdownMenuItem => ({
        label: item.label,
        icon: SPACES_ITEM_ICONS[item.kind],
        color: item.kind === 'needs-you' ? 'warning' : undefined,
        suffix: item.suffix,
        kbds: item.shortcut ? bindingToKbds(item.shortcut) : undefined,
        onSelect: () => spacesStrip.runMenuAction(item.action)
      }))
    ])
  }
})

// macOS: main builds the native Spaces menu (after Go) from the same model,
// rebuilt whenever it changes; picks come back over `menu:execute`.
if (isMac()) {
  // Compared as JSON: the model is rebuilt on any strip change (a branch, an
  // icon), most of which leave the menu as it was.
  watch(
    () => JSON.stringify(spacesStrip.menu.value),
    (model) => window.api.setSpacesMenu(JSON.parse(model)),
    { immediate: true }
  )
}

const menuBar = computed<MenuBarItem[]>(() => {
  const groups: MenuBarItem[] = menuSchema
    .map((group) => ({
      label: group.label,
      items: group.sections
        .map((section) => section.filter(isLeafOffered).map(schemaLeafToDropdownItem))
        .filter((section) => section.length > 0)
    }))
    // A menu left empty (Go, in the Hub) drops out of the bar
    .filter((group) => group.items.length > 0)
  // Spaces leads, beside the logo, in the slot macOS gives the app menu: it's
  // app-level (across projects), where File and the rest act on the open one
  groups.unshift(spacesMenu.value)
  return groups
})

// Narrow widths collapse the menu bar into one dropdown: each top-level group
// (File, Edit, View…) becomes a parent item whose children are that group's items.
const mobileMenuItems = computed<DropdownMenuItem[][]>(() => [
  menuBar.value.map((menu) => ({
    label: menu.count ? `${menu.label} (${menu.count})` : menu.label,
    children: menu.items
  }))
])

/** A space's grid is on screen: a project is open and the Hub isn't over it. */
const inSpace = computed(() => !!appStore.currentProject && !spacesStrip.atHub.value)

const presetIcons: Record<LayoutPresetName, string> = {
  Orchestration: 'i-lucide-network',
  Minimal: 'i-lucide-minimize-2',
  Writing: 'i-lucide-pen-line',
  Designer: 'i-lucide-palette',
  Agentic: 'i-lucide-bot'
}

const savePresetName = ref('')
const showSavePresetModal = ref(false)

function promptSavePreset(): void {
  savePresetName.value = ''
  showSavePresetModal.value = true
}

async function confirmSavePreset(): Promise<void> {
  const name = savePresetName.value.trim()
  if (!name) return
  try {
    await layoutStore.saveCustomPreset(name)
    showSavePresetModal.value = false
  } catch (error) {
    notifyError({ title: `Couldn't save the ${name} layout`, error })
  }
}

const presetItems = computed<DropdownMenuItem[][]>(() => {
  const builtIn: DropdownMenuItem[] = presetsForMode(workspaceMode.value).map((name) => ({
    label: name,
    icon: layoutStore.activePreset === name ? 'i-lucide-check' : presetIcons[name],
    onSelect: () => layoutStore.applyPreset(name)
  }))

  const customNames = layoutStore.customPresetNames
  const custom: DropdownMenuItem[] = customNames.map((name) => ({
    label: name,
    icon: layoutStore.activePreset === name ? 'i-lucide-check' : 'i-lucide-layout-grid',
    onSelect: () => layoutStore.applyCustomPreset(name)
  }))

  const actions: DropdownMenuItem[] = [
    {
      label: 'Save current layout…',
      icon: 'i-lucide-plus',
      onSelect: promptSavePreset
    },
    ...customNames.map((name) => ({
      label: `Delete "${name}"`,
      icon: 'i-lucide-trash-2',
      color: 'error' as const,
      onSelect: () => layoutStore.deleteCustomPreset(name)
    }))
  ]

  if (custom.length > 0) {
    return [builtIn, custom, actions]
  }
  return [builtIn, actions]
})

const { resolve } = useShortcuts()

defineShortcuts(
  computed(() => {
    const shortcuts: Record<string, () => void> = {}
    const key = resolve('settings.toggle')
    if (key) shortcuts[key] = () => toggleSettings()
    return shortcuts
  })
)
</script>
