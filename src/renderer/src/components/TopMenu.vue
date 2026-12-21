<template>
  <UHeader
    title=""
    :ui="{
      root: headerRootClass,
      container: 'mx-0 !pl-0 !pr-2 !max-w-none h-full',
      left: 'h-full'
    }"
    :toggle="false"
  >
    <template #left>
      <div
        v-if="!isMac()"
        class="flex h-full items-center"
        @pointerdown.capture="captureMenuTarget"
      >
        <!-- First in the row: owns a fixed w-16 (64px) cell centred straight over
             the Spaces strip with even corner breathing room (10px top / 10px rail margin) -->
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
            icon="i-tabler-menu-2"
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
            <UPopover
              v-if="menu.label === 'Spaces'"
              :open="openMenu === 'Spaces'"
              :modal="false"
              :content="menuContent"
              :ui="{ content: 'w-80 p-0 overflow-hidden' }"
              @update:open="setMenuOpen('Spaces', $event)"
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
              <template #content>
                <TabJoinSeam :join="openMenu === 'Spaces' ? menuJoin : null" />
                <UCommandPalette
                  v-model:search-term="spacesSearch"
                  :groups="spacesPaletteGroups"
                  placeholder="Search spaces & actions…"
                  preserve-group-order
                  :fuse="{
                    fuseOptions: {
                      ignoreLocation: true,
                      threshold: 0.25,
                      keys: ['label', 'description', 'suffix']
                    },
                    resultLimit: 80,
                    matchAllWhenSearchEmpty: true
                  }"
                  :ui="{
                    root: 'max-h-80',
                    input: '[&>input]:text-xs',
                    viewport: 'max-h-64',
                    item: 'py-1.5'
                  }"
                  @update:model-value="onSpacesPaletteSelect"
                >
                  <template #empty>
                    <div class="py-5 text-center text-xs text-muted">No matching spaces</div>
                  </template>
                </UCommandPalette>
              </template>
            </UPopover>
            <UDropdownMenu
              v-else-if="menu.items"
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
      <!-- macOS uses the native menu bar, so only the logo sits here, centred in
           w-13 (26px) with the traffic lights to its right (x=52px in
           WindowManager.ts). The pad clears the lights: 4.25rem past the logo's
           3.25rem cell (7.5rem total), or the overlay's own inset if wider. -->
      <span
        v-else
        class="flex h-full items-center"
      >
        <HubLogoButton :align-to-strip="false" />
        <span
          aria-hidden="true"
          class="w-[max(4.25rem,calc(env(titlebar-area-x,0px)_-_3.25rem))] shrink-0"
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
            :icon="workspaceMode === 'editor' ? 'i-tabler-layout-sidebar' : 'i-tabler-messages'"
            :label="workspaceMode === 'editor' ? 'Editor' : 'Chat'"
            :variant="workspaceMode === 'editor' ? 'soft' : 'ghost'"
            :color="workspaceMode === 'editor' ? 'primary' : 'neutral'"
            size="sm"
            :aria-label="`${workspaceMode === 'editor' ? 'Editor' : 'Chat'} — toggle workspace mode`"
            @click="layoutStore.toggleWorkspaceMode()"
          />
        </UTooltip>
        <UPopover
          v-if="inSpace"
          v-model:open="presetOpen"
          :modal="false"
          :content="{ align: 'center', sideOffset: 4 }"
          :ui="{ content: 'w-64 p-0 overflow-hidden' }"
        >
          <UButton
            :label="layoutStore.activePreset"
            :icon="
              presetIcons[layoutStore.activePreset as LayoutPresetName] ?? 'i-tabler-layout-grid'
            "
            variant="soft"
            color="neutral"
            size="sm"
            trailing-icon="i-tabler-chevron-down"
          />
          <template #content>
            <UCommandPalette
              v-model:search-term="presetSearch"
              :groups="presetPaletteGroups"
              placeholder="Search layout presets…"
              preserve-group-order
              :fuse="{
                fuseOptions: {
                  ignoreLocation: true,
                  threshold: 0.25,
                  keys: ['label', 'description']
                },
                resultLimit: 50,
                matchAllWhenSearchEmpty: true
              }"
              :ui="{
                root: 'max-h-72',
                input: '[&>input]:text-xs',
                viewport: 'max-h-52',
                item: 'py-1.5',
                footer: 'p-1.5'
              }"
              @update:model-value="onPresetPaletteSelect"
            >
              <template #item-trailing="{ item }">
                <div class="flex items-center gap-1 shrink-0">
                  <UIcon
                    v-if="item.active"
                    name="i-tabler-check"
                    class="size-3.5 text-primary"
                  />
                  <UButton
                    v-if="item.custom"
                    icon="i-tabler-trash"
                    size="xs"
                    variant="ghost"
                    color="error"
                    :aria-label="`Delete ${item.label}`"
                    @click.stop="deletePresetFromMenu(String(item.presetName))"
                  />
                </div>
              </template>
              <template #empty>
                <div class="py-5 text-center text-xs text-muted">No matching presets</div>
              </template>
              <template #footer>
                <UButton
                  label="Save current layout…"
                  icon="i-tabler-plus"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  block
                  :ui="{ base: 'justify-start' }"
                  @click="
                    () => {
                      presetOpen = false
                      promptSavePreset()
                    }
                  "
                />
              </template>
            </UCommandPalette>
          </template>
        </UPopover>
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
        <IconButton
          :label="settingsButtonLabel"
          icon="i-tabler-settings"
          :variant="isSettingsOpen() ? 'soft' : 'ghost'"
          size="sm"
          @click="toggleSettings()"
        />
        <!-- <UButton
          icon="i-tabler-git-branch"
          :variant="isPanelOpen('git') ? 'soft' : 'ghost'"
          size="sm"
          title="Version Control"
          @click="toggleDockviewPanel('git')"
        />
        <UButton
          icon="i-tabler-terminal-2"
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
        <span class="font-brand text-3xl font-bold">Kleron</span>
        <p class="text-sm text-muted">A development engine for you and your agents</p>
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

  <CommandPickerModal
    v-model:open="recentModalOpen"
    title="Open Recent"
    description="Search recent workspaces and projects"
    placeholder="Search recent workspaces & projects…"
    :groups="recentPaletteGroups"
    empty-text="No matching recent projects"
    @select="onRecentPicked"
  />

  <CommandPickerModal
    v-model:open="spacesModalOpen"
    title="Spaces"
    description="Switch spaces or run space actions"
    placeholder="Search spaces & actions…"
    :groups="spacesPaletteGroups"
    empty-text="No matching spaces"
    @select="onSpacesPaletteSelect"
  />
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import CommandPickerModal from '@renderer/components/shared/CommandPickerModal.vue'
import { timeAgo } from '@renderer/utils/timeAgo'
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

import type { CommandPaletteGroup, CommandPaletteItem, DropdownMenuItem } from '@nuxt/ui'
import { computed, markRaw, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useIpcListener } from '@renderer/composables/useIpcListener'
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
import { pathBasename } from '@shared/platform'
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
import { COMMAND_SHORTCUT_MAP } from '@shared/commands'
import { formatShortcut } from '@shared/shortcuts'
import { isTextInputTarget, matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'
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
  { value: 'system', label: 'System', icon: 'i-tabler-device-desktop' },
  { value: 'light', label: 'Light', icon: 'i-tabler-sun' },
  { value: 'dark', label: 'Dark', icon: 'i-tabler-moon' }
]

const colorModeIcon = computed(() => {
  const current = COLOR_MODE_OPTIONS.find(
    (o) => o.value === settingsStore.get('appearance.colorMode')
  )
  return current?.icon ?? 'i-tabler-moon'
})

const colorModeItems = computed<DropdownMenuItem[][]>(() => {
  const current = settingsStore.get('appearance.colorMode')
  return [
    COLOR_MODE_OPTIONS.map((option) => ({
      label: option.label,
      icon: current === option.value ? 'i-tabler-check' : option.icon,
      onSelect: () => void settingsStore.set('appearance.colorMode', option.value)
    }))
  ]
})
const { openFolder } = useDialog()
const { saveDoc: saveProseDoc, saveAllDirty: saveAllDirtyProse } = useProseFiles()
// File > Open Recent: all local workspaces & projects from the space registry,
// searchable in a CommandPickerModal instead of an overflowing submenu.
const spaceRegistry = useSpaceRegistry()
const recentProjects = computed(() => localSpaces(spaceRegistry.entries.value, 'project'))
const recentWorkspaces = computed(() => localSpaces(spaceRegistry.entries.value, 'workspace'))

function shortenRecentPath(p: string): string {
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts.length <= 3 ? p : `…/${parts.slice(-3).join('/')}`
}

interface RecentPickerItem extends CommandPaletteItem {
  path: string
  kind: 'workspace' | 'project'
}

const recentModalOpen = ref(false)
const recentPaletteGroups = computed<CommandPaletteGroup<RecentPickerItem>[]>(() => {
  const offeredWorkspaces = workspacesEnabled() ? recentWorkspaces.value : []
  const toDesc = (path: string, lastOpened?: string | number): string => {
    const parts = [shortenRecentPath(path)]
    const ago = lastOpened ? timeAgo(lastOpened) : ''
    if (ago) parts.push(ago)
    return parts.join(' · ')
  }
  const groups: CommandPaletteGroup<RecentPickerItem>[] = []
  if (offeredWorkspaces.length > 0) {
    groups.push({
      id: 'workspaces',
      label: 'Workspaces',
      items: offeredWorkspaces.map((w) => ({
        label: w.name,
        description: toDesc(w.path, w.lastOpened),
        icon: 'i-tabler-columns-2',
        path: w.path,
        kind: 'workspace' as const
      }))
    })
  }
  if (recentProjects.value.length > 0) {
    groups.push({
      id: 'projects',
      label: 'Projects',
      items: recentProjects.value.map((r) => ({
        label: r.name,
        description: toDesc(r.path, r.lastOpened),
        icon: 'i-tabler-folder',
        path: r.path,
        kind: 'project' as const
      }))
    })
  }
  return groups
})

function onRecentPicked(item: CommandPaletteItem): void {
  const picked = item as RecentPickerItem
  if (!picked.path) return
  if (picked.kind === 'workspace') void handleOpenRecentWorkspace(picked.path)
  else void handleOpenRecent(picked.path)
}
const showAbout = ref(false)
const showOpenSource = ref(false)
const appVersion = __APP_VERSION__
// macOS keeps the corner for the logo (H20): the lights sit after it, so the
// header isn't inset past them; its left slot pads after them instead.
// The shell chrome (header, Spaces strip, bottom bar) sits on the canvas in
// both modes, like Dockview's rails and tab bars; flush adds hairlines between
// chrome and grid where spaced uses the gap. The Hub is floating cards in
// both modes, so it never takes the hairline. PanelHost keeps padding-top: 0
// in both modes, so the header container stays vertically centred without
// extra spaced top padding.
const headerRootClass = computed(
  () =>
    `titlebar-drag ${isMac() ? '' : 'titlebar-inset'} bg-canvas backdrop-blur-none ${inSpace.value ? 'spaced:border-b-0' : 'border-b-0'}`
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

/** App-UI zoom = the `appearance.uiScale` setting, stepped along UI_SCALE_STEPS. */
async function stepAppZoom(direction: 'in' | 'out'): Promise<void> {
  const current = settingsStore.get('appearance.uiScale') as number
  await settingsStore.set('appearance.uiScale', stepUiScale(current, direction))
}

useIpcListener(window.api.onMenuAction, (action) => {
  if (isSpacesMenuAction(action)) spacesStrip.runMenuAction(action)
  else runMenuAction(action as MenuActionId)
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
  const name = pathBasename(path)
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
    notifyError({ title: `Couldn't open the workspace ${pathBasename(path)}`, error })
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
      actions: [{ label: 'Retry', icon: 'i-tabler-rotate', onClick: () => saveFiles(all) }]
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
    const offeredWorkspaces = workspacesEnabled() ? recentWorkspaces.value : []
    const hasAny = offeredWorkspaces.length > 0 || recentProjects.value.length > 0
    return {
      label: item.label,
      icon: 'i-tabler-history',
      disabled: !hasAny,
      onSelect: () => {
        recentModalOpen.value = true
      }
    }
  }

  // Checked-icon state for toggle actions (in-app only, backed by dockview)
  let icon: string | undefined
  const panelId = PANEL_TOGGLE_ACTIONS[item.action]
  if (panelId) icon = isPanelOpen(panelId) ? 'i-tabler-check' : undefined

  const shortcutAction = COMMAND_SHORTCUT_MAP[item.action]
  const resolvedBinding = shortcutAction ? resolve(shortcutAction) : ''
  const kbds = shortcutAction
    ? resolvedBinding
      ? bindingToKbds(resolvedBinding)
      : undefined
    : item.kbds
      ? bindingToKbds(item.kbds.join('_'))
      : undefined

  return {
    label: item.label,
    kbds,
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
  back: 'i-tabler-arrow-back-up',
  strip: 'i-tabler-layout-sidebar',
  current: 'i-tabler-check',
  'needs-you': 'i-tabler-alert-circle',
  running: 'i-tabler-circle-play',
  idle: 'i-tabler-circle',
  pinned: 'i-tabler-pin',
  suspended: 'i-tabler-circle-pause',
  suspend: 'i-tabler-player-pause',
  close: 'i-tabler-power'
}

const spacesSearch = ref('')
const spacesModalOpen = ref(false)
watch(openMenu, (menu) => {
  if (menu !== 'Spaces') spacesSearch.value = ''
})

interface SpacesPaletteItem extends CommandPaletteItem {
  runAction: () => void
}

const spacesPaletteGroups = computed<CommandPaletteGroup[]>(() => {
  const { sections } = spacesStrip.menu.value
  return sections
    .filter((s) => s.items.length > 0)
    .map((section, idx) => ({
      id: section.label ? `spaces-${section.label}` : `spaces-${idx}`,
      label: section.label,
      items: section.items.map((item): SpacesPaletteItem => ({
        label: item.label,
        suffix: item.suffix,
        description: item.kind === 'needs-you' ? 'Needs attention' : undefined,
        icon: SPACES_ITEM_ICONS[item.kind],
        kbds: item.shortcut ? bindingToKbds(item.shortcut) : undefined,
        ui: item.kind === 'needs-you' ? { itemLeadingIcon: 'text-warning' } : undefined,
        runAction: () => spacesStrip.runMenuAction(item.action)
      }))
    }))
})

function onSpacesPaletteSelect(item: unknown): void {
  const picked = item as SpacesPaletteItem | undefined
  if (!picked?.runAction) return
  picked.runAction()
  setMenuOpen('Spaces', false)
  spacesModalOpen.value = false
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
// Spaces opens its searchable picker modal instead of an overflowing submenu.
const mobileMenuItems = computed<DropdownMenuItem[][]>(() => [
  menuBar.value.map((menu) =>
    menu.label === 'Spaces'
      ? {
          label: menu.count ? `${menu.label} (${menu.count})` : menu.label,
          icon: 'i-tabler-stack-2',
          onSelect: () => {
            spacesModalOpen.value = true
          }
        }
      : {
          label: menu.count ? `${menu.label} (${menu.count})` : menu.label,
          children: menu.items
        }
  )
])

/** A space's grid is on screen: a project is open and the Hub isn't over it. */
const inSpace = computed(() => !!appStore.currentProject && !spacesStrip.atHub.value)

const presetIcons: Record<LayoutPresetName, string> = {
  Orchestration: 'i-tabler-network',
  Minimal: 'i-tabler-arrows-minimize',
  Writing: 'i-tabler-pencil',
  Designer: 'i-tabler-palette',
  Agentic: 'i-tabler-robot'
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

const presetOpen = ref(false)
const presetSearch = ref('')
watch(presetOpen, (isOpen) => {
  if (!isOpen) presetSearch.value = ''
})

interface PresetPaletteItem extends CommandPaletteItem {
  presetName: string
  custom: boolean
  active: boolean
}

const presetPaletteGroups = computed<CommandPaletteGroup[]>(() => {
  const builtIn: PresetPaletteItem[] = presetsForMode(workspaceMode.value).map((name) => ({
    label: name,
    description: 'Built-in layout',
    icon: presetIcons[name],
    presetName: name,
    custom: false,
    active: layoutStore.activePreset === name
  }))

  const custom: PresetPaletteItem[] = layoutStore.customPresetNames.map((name) => ({
    label: name,
    description: 'Custom saved layout',
    icon: 'i-tabler-layout-grid',
    presetName: name,
    custom: true,
    active: layoutStore.activePreset === name
  }))

  const groups: CommandPaletteGroup[] = [{ id: 'builtin', label: 'Built-in', items: builtIn }]
  if (custom.length > 0) {
    groups.push({ id: 'custom', label: 'Saved layouts', items: custom })
  }
  return groups
})

function onPresetPaletteSelect(item: unknown): void {
  const picked = item as PresetPaletteItem | undefined
  if (!picked?.presetName) return
  if (picked.custom) layoutStore.applyCustomPreset(picked.presetName)
  else layoutStore.applyPreset(picked.presetName as LayoutPresetName)
  presetOpen.value = false
}

function deletePresetFromMenu(name: string): void {
  layoutStore.deleteCustomPreset(name)
}

const { resolve } = useShortcuts()

const settingsButtonLabel = computed(() => {
  const hint = formatShortcut(resolve('settings.toggle'))
  return hint ? `Settings (${hint})` : 'Settings'
})

function onSettingsShortcutKeydown(e: KeyboardEvent): void {
  if (e.defaultPrevented) return
  if (!e.ctrlKey && !e.metaKey && !e.altKey && isTextInputTarget(e.target)) return
  const key = resolve('settings.toggle')
  if (!key || key.includes(' ') || !matchesNuxtShortcut(e, key)) return
  e.preventDefault()
  toggleSettings()
}

onMounted(() => document.addEventListener('keydown', onSettingsShortcutKeydown))
onUnmounted(() => document.removeEventListener('keydown', onSettingsShortcutKeydown))
</script>
