<template>
  <!-- The Hub's unified Left Strip at full width. Folded, App.vue swaps it for the icon rail in the
       same slot. Floats directly over HubBackdrop (no flush-left slab) with padded scroller edges
       so fx-card rings, focus rings, and TabJoinSeam popovers align cleanly. -->
  <nav
    aria-label="Spaces"
    class="flex w-75 flex-col gap-2.5 px-1 py-3 select-none"
    data-hub-spaces-column
  >
    <!-- Universal fuzzy search across spaces, missions, chats, and familiars -->
    <div class="px-2">
      <UInput
        v-model="sidebarQuery"
        aria-label="Search spaces, chats, familiars"
        icon="i-tabler-search"
        placeholder="Search spaces, chats, familiars…"
        size="sm"
        class="w-full"
        data-hub-sidebar-search
        :ui="{ trailing: 'pointer-events-auto' }"
        @keydown.escape="clearSidebarQuery"
      >
        <template
          v-if="sidebarQuery"
          #trailing
        >
          <UButton
            icon="i-tabler-x"
            size="2xs"
            variant="ghost"
            color="neutral"
            aria-label="Clear search"
            data-hub-sidebar-search-clear
            @click="sidebarQuery = ''"
          />
        </template>
      </UInput>
    </div>

    <!-- Compact 2-up Quick Actions + conditional Needs you queue trigger -->
    <div
      class="flex flex-col gap-1.5 px-2"
      data-hub-quick-actions
    >
      <div class="grid grid-cols-2 gap-1.5">
        <UButton
          variant="subtle"
          color="neutral"
          size="xs"
          icon="i-tabler-edit"
          label="New chat"
          block
          data-hub-action="new-chat"
          :class="isNewChatActive && 'bg-elevated/80 text-highlighted ring-primary/40'"
          @click="onNewChat"
        />
        <UButton
          variant="subtle"
          color="neutral"
          size="xs"
          icon="i-tabler-plus"
          label="New project"
          block
          data-hub-action="new-project"
          :class="newProject.isOpen.value && 'bg-elevated/80 text-highlighted ring-primary/40'"
          @click="onNewProject"
        />
      </div>
      <UButton
        v-if="needsYou.length > 0"
        variant="soft"
        color="warning"
        size="xs"
        icon="i-tabler-inbox"
        block
        data-hub-action="needs-you"
        class="justify-start"
        :class="sideChat.target.value?.kind === 'queue' && 'ring-1 ring-warning/50'"
        @click="sideChat.openQueue()"
      >
        <span class="min-w-0 flex-1 truncate text-start">Needs you</span>
        <template #trailing>
          <span
            class="ms-auto font-mono text-xs tabular-nums"
            data-hub-needs-you-count
            >{{ needsYou.length }}</span
          >
        </template>
      </UButton>
    </div>

    <div
      ref="sidebarScrollRef"
      class="flex min-h-0 flex-1 flex-col overflow-y-auto px-2"
      :class="
        scrollEdgeFadeMask(sidebarFade.canScrollUp.value, sidebarFade.canScrollDown.value, {
          top: 'compact',
          bottom: 'compact'
        })
      "
      @scroll="sidebarFade.update"
    >
      <div
        ref="sidebarScrollContentRef"
        class="flex flex-col gap-4 py-1"
      >
        <!-- 1. Spaces: tactile fx-card rows for live spaces (matching Kleron's TabJoinSeam peek sheet),
           and a unified floating surface for pinned + collapsible inactive spaces. -->
        <section
          v-if="!isSearching || spacesHasMatches"
          aria-label="Spaces"
          class="flex flex-col gap-2"
          data-hub-spaces-section
        >
          <div class="flex items-center justify-between gap-2 px-1">
            <p class="type-section-label text-muted">Spaces</p>
            <IconButton
              icon="i-tabler-folder-plus"
              label="Open existing folder…"
              color="neutral"
              variant="ghost"
              size="xs"
              square
              data-hub-open-folder
              @click="openFolder"
            />
          </div>

          <!-- Live spaces: tactile fx-cards with contextual sub-line only when active/waiting/ready.
             The outer ring holds in resting and peeking states so the card's top edge and inset
             Sheen rim stay pixel-aligned with the TabJoinSeam bridge and SpacePeekPopover. -->
          <div
            v-if="filteredActive.length"
            class="flex flex-col gap-2"
            data-hub-live-spaces
          >
            <UContextMenu
              v-for="row in filteredActive"
              :key="row.entry.id"
              :items="menuItems(row)"
              :content="{ onCloseAutoFocus: keepEditFocus }"
              @update:open="onCardMenu(row.entry.id, $event)"
            >
              <div class="group relative">
                <SpacePeekPopover
                  :space="row.space"
                  :current="row.entry.id === liveId"
                  :here="false"
                  hint="Click to open side chat · double-click to enter"
                  :disabled="
                    renamingId === row.entry.id || menuId === row.entry.id || !strip.atHub.value
                  "
                  @open="open(row)"
                  @toggle-pin="strip.togglePin(row.entry.id)"
                  @suspend="strip.suspend(row.entry.id)"
                  @close="strip.close(row.entry.id)"
                >
                  <template #default="{ triggerRef, tabClass, open: peeking, dismiss }">
                    <!-- A div while renaming, since an input can't sit inside a button. -->
                    <UButton
                      :ref="triggerRef"
                      :as="renamingId === row.entry.id ? 'div' : 'button'"
                      color="neutral"
                      variant="ghost"
                      class="fx-card w-full flex-col items-stretch gap-1 rounded-xl ring bg-default px-3 py-2.5 pe-14 text-start transition-[color,background-color,border-color,border-radius,box-shadow] hover:bg-[color-mix(in_oklab,var(--ui-bg-elevated)_35%,var(--ui-bg))]"
                      :class="[
                        peeking
                          ? ''
                          : isSideChatSpace(row.entry.id)
                            ? 'ring-primary/50'
                            : row.space.attention.length
                              ? 'ring-warning/40'
                              : 'ring-default hover:ring-accented',
                        tabClass
                      ]"
                      :aria-current="row.entry.id === liveId ? 'true' : undefined"
                      :data-live-space-card="row.entry.id"
                      @click="onLiveCardClick(row, dismiss)"
                      @dblclick="onLiveCardDblClick(row, dismiss)"
                    >
                      <span class="flex items-center gap-2">
                        <UChip
                          size="xs"
                          inset
                          :show="Boolean(chipColor(row.space))"
                          :color="chipColor(row.space)"
                        >
                          <SpaceMark
                            :space="row.space"
                            size="sm"
                            class="text-xs text-toned"
                          />
                        </UChip>
                        <UInput
                          v-if="renamingId === row.entry.id"
                          v-model="renameDraft"
                          size="xs"
                          autofocus
                          class="min-w-0 flex-1"
                          aria-label="Space name"
                          @click.stop
                          @keydown.stop
                          @keydown.enter="commitRename"
                          @keydown.escape="cancelRename"
                          @blur="commitRename"
                        />
                        <span
                          v-else
                          class="min-w-0 flex-1 truncate type-item-title text-highlighted"
                        >
                          {{ row.entry.name }}
                        </span>
                        <UIcon
                          v-if="row.entry.pinned && renamingId !== row.entry.id"
                          name="i-tabler-pin"
                          class="size-3 shrink-0 text-muted"
                          aria-label="Pinned"
                        />
                      </span>
                      <span
                        v-if="renamingId !== row.entry.id && subline(row.space)"
                        class="block truncate text-xs"
                        :class="subline(row.space)!.textClass"
                        :data-space-subline="row.entry.id"
                        :data-space-subline-tone="subline(row.space)!.tone"
                      >
                        {{ subline(row.space)!.text }}
                      </span>
                    </UButton>
                  </template>
                </SpacePeekPopover>

                <!-- Transparent inset trailing actions inside the card (never overlaps TabJoinSeam) -->
                <div
                  v-if="renamingId !== row.entry.id"
                  class="pointer-events-none absolute top-1/2 end-1.5 flex -translate-y-1/2 items-center gap-0.5 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 has-[[data-state=open]]:pointer-events-auto has-[[data-state=open]]:opacity-100"
                >
                  <UTooltip :text="`Enter ${row.entry.name}`">
                    <UButton
                      icon="i-tabler-arrow-up-right"
                      :aria-label="`Enter ${row.entry.name}`"
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      square
                      :data-live-space-enter="row.entry.id"
                      @click.stop="open(row)"
                    />
                  </UTooltip>
                  <UDropdownMenu
                    :items="menuItems(row)"
                    :content="{ align: 'end', onCloseAutoFocus: keepEditFocus }"
                    size="sm"
                    @update:open="onCardMenu(row.entry.id, $event)"
                  >
                    <UButton
                      icon="i-tabler-dots"
                      :aria-label="`Actions for ${row.entry.name}`"
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      square
                    />
                  </UDropdownMenu>
                </div>
              </div>
            </UContextMenu>
          </div>

          <!-- Pinned & Inactive spaces in one fx-card surface matching live space cards -->
          <div
            v-if="filteredPinned.length || filteredInactive.length"
            class="fx-card flex flex-col gap-1.5 rounded-xl bg-default p-1.5 ring ring-default"
            data-hub-spaces-list-card
          >
            <!-- Pinned but not live: their order is the strip's slot order. -->
            <div
              v-if="filteredPinned.length"
              class="flex flex-col gap-0.5"
              data-hub-pinned-spaces
            >
              <p class="type-section-label px-2 pt-0.5 text-dimmed">Pinned</p>
              <div
                class="flex flex-col"
                role="list"
              >
                <UContextMenu
                  v-for="row in filteredPinned"
                  :key="row.entry.id"
                  :items="menuItems(row)"
                  :content="{ onCloseAutoFocus: keepEditFocus }"
                >
                  <div
                    role="listitem"
                    class="group relative rounded-lg"
                    :class="[
                      dropTargetId === row.entry.id && 'ring-1 ring-primary',
                      renamingId !== row.entry.id && 'cursor-grab active:cursor-grabbing'
                    ]"
                    :draggable="renamingId !== row.entry.id"
                    @dragstart="onDragStart($event, row.entry.id)"
                    @dragover="onDragOver($event, row.entry.id)"
                    @dragleave="dropTargetId = null"
                    @drop="onDrop($event, row.entry.id)"
                    @dragend="endDrag"
                  >
                    <SpaceRow
                      v-model:draft="renameDraft"
                      :row="row"
                      :renaming="renamingId === row.entry.id"
                      :items="menuItems(row)"
                      :keep-focus="keepEditFocus"
                      @open="open(row)"
                      @commit="commitRename"
                      @cancel="cancelRename"
                    />
                  </div>
                </UContextMenu>
              </div>
            </div>

            <!-- Collapsible Inactive subsection (auto-expands when universal search matches) -->
            <div
              v-if="filteredInactive.length"
              class="flex flex-col gap-0.5"
              data-hub-inactive-spaces
            >
              <UCollapsible :open="inactiveExpanded">
                <button
                  type="button"
                  :aria-expanded="inactiveExpanded"
                  data-hub-inactive-toggle
                  class="flex w-full cursor-pointer items-center justify-between gap-2 rounded pl-2 pr-1.5 py-0.5 text-start text-muted transition-colors hover:text-default focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary"
                  @click="toggleInactive"
                >
                  <span class="type-section-label">Inactive · {{ filteredInactive.length }}</span>
                  <span class="flex size-5 shrink-0 items-center justify-center">
                    <UIcon
                      name="i-tabler-chevron-down"
                      class="size-3.5 shrink-0 text-dimmed transition-transform duration-150 motion-reduce:transition-none"
                      :class="!inactiveExpanded && '-rotate-90'"
                      aria-hidden="true"
                    />
                  </span>
                </button>

                <template #content>
                  <div class="flex flex-col">
                    <UContextMenu
                      v-for="row in filteredInactive"
                      :key="row.entry.id"
                      :items="menuItems(row)"
                      :content="{ onCloseAutoFocus: keepEditFocus }"
                    >
                      <div class="group relative">
                        <SpaceRow
                          v-model:draft="renameDraft"
                          :row="row"
                          :renaming="renamingId === row.entry.id"
                          :items="menuItems(row)"
                          :keep-focus="keepEditFocus"
                          @open="open(row)"
                          @commit="commitRename"
                          @cancel="cancelRename"
                        />
                      </div>
                    </UContextMenu>
                  </div>
                </template>
              </UCollapsible>
            </div>
          </div>

          <UEmpty
            v-if="!isSearching && !rows.length"
            icon="i-tabler-folder-open"
            title="No spaces yet"
            description="Open a folder to make it a space. It stays here until you remove it."
            variant="naked"
            size="sm"
            :actions="emptyActions"
          />
        </section>

        <!-- 2. Missions & Chats -->
        <HubThreadsSection
          ref="threadsRef"
          :query="sidebarQuery"
        />

        <!-- 3. Familiars -->
        <HubFamiliarsSection
          ref="familiarsRef"
          :query="sidebarQuery"
        />

        <!-- Universal empty search state -->
        <p
          v-if="noSearchMatches"
          class="fx-card rounded-xl bg-default px-3 py-4 text-center text-xs text-muted ring ring-default"
          data-hub-sidebar-empty-search
        >
          No matches for “{{ trimmedQuery }}”
        </p>
      </div>
    </div>

    <!-- 4. Hub Vault quick entry + Usage footer -->
    <div class="mx-2 flex shrink-0 flex-col gap-1.5">
      <UButton
        color="neutral"
        variant="ghost"
        data-hub-vault-trigger
        class="fx-card w-full justify-between gap-2 rounded-xl ring bg-default px-2.5 py-1.5 text-start text-xs text-muted transition-[color,background-color,border-color,border-radius,box-shadow] hover:bg-[color-mix(in_oklab,var(--ui-bg-elevated)_35%,var(--ui-bg))] hover:text-highlighted"
        :class="vaultOpen ? 'ring-primary/50 text-highlighted' : 'ring-default hover:ring-accented'"
        @click="toggleVault"
      >
        <span class="flex min-w-0 items-center gap-2">
          <UIcon
            name="i-tabler-archive"
            class="size-3.5 shrink-0"
          />
          <span class="truncate font-medium">Hub Vault</span>
        </span>
        <span
          v-if="hubVault.totalCount.value > 0"
          class="type-micro tabular-nums text-dimmed"
        >
          {{ hubVault.totalCount.value }}
        </span>
      </UButton>

      <UsageStrip v-if="showUsageInStrip" />
    </div>
  </nav>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ButtonProps, ContextMenuItem } from '@nuxt/ui'
import HubFamiliarsSection from './HubFamiliarsSection.vue'
import HubThreadsSection from './HubThreadsSection.vue'
import SpaceMark from './SpaceMark.vue'
import SpacePeekPopover from './SpacePeekPopover.vue'
import SpaceRow, { type SpaceRowData } from './HubSpaceRow.vue'
import UsageStrip from './UsageStrip.vue'
import IconButton from '@renderer/components/shared/IconButton.vue'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { useMissionsStore } from '@renderer/stores/missions'
import { useSettingsStore } from '@renderer/stores/settings'
import { useDialog } from '@renderer/composables/useDialog'
import { useNeedsYou } from '@renderer/composables/useNeedsYou'
import {
  openWorkspaceFromDialog,
  workspacesEnabled
} from '@renderer/composables/commands/useWorkspaceCommands'
import {
  orderStrip,
  spaceContextualSubline,
  spaceStatus,
  useSpacesStrip,
  type SpaceContextualSubline,
  type StripSpace
} from '@renderer/composables/useSpacesStrip'
import { useHubNewProject } from '@renderer/composables/useHubNewProject'
import { useHubVault } from '@renderer/composables/useHubVault'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { useSpaceMenu } from '@renderer/composables/useSpaceMenu'
import { scrollEdgeFadeMask, useScrollEdgeFade } from '@renderer/composables/useScrollFade'
import { dropPin, pinnedIds } from '@shared/spaces'
import { sameLocalPath } from '@shared/platform'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { fuzzyScore } from '@renderer/utils/fuzzyScore'
import { notifyError } from '@renderer/utils/notifyError'
import { notifyClaimRefused } from '@renderer/utils/notifyClaimRefused'
import { timeAgo } from '@renderer/utils/timeAgo'

const emit = defineEmits<{ enter: [id: string] }>()

const sidebarScrollRef = ref<HTMLElement | null>(null)
const sidebarScrollContentRef = ref<HTMLElement | null>(null)
const sidebarFade = useScrollEdgeFade(sidebarScrollRef, sidebarScrollContentRef)

const strip = useSpacesStrip()
const newProject = useHubNewProject()
const sideChat = useHubSideChat()
const hubVault = useHubVault()
void hubVault.ensureLoaded()
const vaultOpen = computed(() => sideChat.target.value?.kind === 'vault')
function toggleVault(): void {
  if (vaultOpen.value) sideChat.close()
  else sideChat.openVault()
}
const needsYou = useNeedsYou()
const registry = strip.registry
const spaceMenu = useSpaceMenu()
const appStore = useAppStore()
const chatStore = useChatStore()
const missionsStore = useMissionsStore()
const settingsStore = useSettingsStore()
const dialog = useDialog()
const showUsageInStrip = computed(() => settingsStore.get('hub.showUsageInStrip') as boolean)

const sidebarQuery = ref('')
const trimmedQuery = computed(() => sidebarQuery.value.trim())
const isSearching = computed(() => trimmedQuery.value.length > 0)

function clearSidebarQuery(e: KeyboardEvent): void {
  if (!sidebarQuery.value) return
  e.preventDefault()
  e.stopPropagation()
  sidebarQuery.value = ''
}

const isNewChatActive = computed(
  () => !newProject.isOpen.value && !chatStore.hubConversationId && !missionsStore.missionDraftMode
)

function onNewChat(): void {
  newProject.close()
  missionsStore.cancelMissionDraftMode()
  chatStore.setSidebarOpen(false)
  chatStore.startNewChat()
}

function onNewProject(): void {
  newProject.open()
}

/** The space behind the Hub: the last one shown. */
const liveId = registry.liveId

// The same spaces as the strip, each with its registry entry.
const rows = computed<SpaceRowData[]>(() => {
  const entries = new Map(registry.entries.value.map((e) => [e.id, e]))
  return strip.spaces.value.flatMap((space) => {
    const entry = entries.get(space.id)
    const when = space.suspended ? 'Suspended' : timeAgo(space.lastOpened)
    return entry ? [{ entry, space, when }] : []
  })
})

// Live spaces come first, pinned ones in strip order. A suspended space isn't live: it is listed
// with the rest, and only the folded strip keeps it.
const active = computed(() => {
  const byId = new Map(rows.value.map((r) => [r.entry.id, r]))
  const { pinned, others } = orderStrip(rows.value.map((r) => r.space))
  return [...pinned, ...others].filter((s) => s.live).map((s) => byId.get(s.id)!)
})

const pinned = computed(() => {
  const order = pinnedIds(registry.entries.value)
  return rows.value
    .filter((r) => r.entry.pinned && !r.space.live)
    .sort((a, b) => order.indexOf(a.entry.id) - order.indexOf(b.entry.id))
})

const inactive = computed(() => rows.value.filter((r) => !r.space.live && !r.entry.pinned))

function matchesLiveSpace(row: SpaceRowData, q: string): boolean {
  if (!q) return true
  if (fuzzyScore(q, row.entry.name) > 0) return true
  if (row.space.branch && fuzzyScore(q, row.space.branch) > 0) return true
  const sub = subline(row.space)?.text
  return sub ? fuzzyScore(q, sub) > 0 : false
}

const filteredActive = computed(() => {
  const q = trimmedQuery.value
  return q ? active.value.filter((r) => matchesLiveSpace(r, q)) : active.value
})

const filteredPinned = computed(() => {
  const q = trimmedQuery.value
  return q ? pinned.value.filter((r) => fuzzyScore(q, r.entry.name) > 0) : pinned.value
})

const filteredInactive = computed(() => {
  const q = trimmedQuery.value
  return q ? inactive.value.filter((r) => fuzzyScore(q, r.entry.name) > 0) : inactive.value
})

const spacesHasMatches = computed(
  () =>
    filteredActive.value.length > 0 ||
    filteredPinned.value.length > 0 ||
    filteredInactive.value.length > 0
)

const inactiveToggle = ref<boolean | null>(null)
const inactiveExpanded = computed(
  () =>
    isSearching.value ||
    (inactiveToggle.value ?? (active.value.length === 0 && pinned.value.length === 0))
)

function toggleInactive(): void {
  inactiveToggle.value = !inactiveExpanded.value
}

const threadsRef = ref<InstanceType<typeof HubThreadsSection> | null>(null)
const familiarsRef = ref<InstanceType<typeof HubFamiliarsSection> | null>(null)

const noSearchMatches = computed(() => {
  if (!isSearching.value) return false
  const threadsMatch = threadsRef.value?.hasMatches ?? false
  const familiarsMatch = familiarsRef.value?.hasMatches ?? false
  return !spacesHasMatches.value && !threadsMatch && !familiarsMatch
})

function isSideChatSpace(id: string): boolean {
  return sideChat.target.value?.kind === 'space' && sideChat.target.value.spaceId === id
}

function onLiveCardClick(row: SpaceRowData, dismiss: () => void): void {
  if (renamingId.value === row.entry.id) return
  dismiss()
  sideChat.openSpace(row.entry.id, row.space.agents[0]?.conversationId ?? null)
}

function onLiveCardDblClick(row: SpaceRowData, dismiss: () => void): Promise<void> {
  dismiss()
  return open(row)
}

async function open(row: SpaceRowData): Promise<void> {
  if (renamingId.value === row.entry.id) return
  // A live space is entered like a strip tile: shown warm, or rebuilt under the veil.
  if (row.space.live) return emit('enter', row.entry.id)
  if (await registry.open(row.entry)) emit('enter', row.entry.id)
}

async function openFolder(): Promise<void> {
  const project = await dialog.openFolder()
  if (!project) return
  try {
    const opened = await appStore.openProject(project)
    if (!opened.ok) {
      notifyClaimRefused(project.name, opened.holder)
      return
    }
    // Not the open project when onboarding stopped the open to ask for a mode
    // first, or the user cancelled at the unsaved-editors prompt.
    if (
      shownSpaceId.value &&
      appStore.currentProject &&
      sameLocalPath(appStore.currentProject.path, project.path)
    ) {
      emit('enter', shownSpaceId.value)
    }
  } catch (err) {
    notifyError({ title: `Couldn't open ${project.name}`, error: err })
  }
}

function openNewProject(): void {
  newProject.open()
}

const emptyActions = computed<ButtonProps[]>(() => [
  {
    label: 'New project',
    icon: 'i-tabler-folder-plus',
    size: 'xs',
    color: 'primary',
    variant: 'soft',
    onClick: () => openNewProject()
  },
  {
    label: 'Open existing folder…',
    icon: 'i-tabler-folder-open',
    size: 'xs',
    color: 'neutral',
    variant: 'subtle',
    onClick: () => void openFolder()
  },
  ...(workspacesEnabled()
    ? [
        {
          label: 'Open workspace',
          icon: 'i-tabler-columns-2',
          size: 'xs' as const,
          color: 'neutral' as const,
          variant: 'ghost' as const,
          onClick: () => void openWorkspaceFromDialog()
        }
      ]
    : [])
])

const menuId = ref<string | null>(null)
function onCardMenu(id: string, open: boolean): void {
  if (open) menuId.value = id
  else if (menuId.value === id) menuId.value = null
}

function menuItems(row: SpaceRowData): ContextMenuItem[][] {
  return spaceMenu.items(row.space, {
    open: () => void open(row),
    rename: () => startRename(row)
  })
}

function reorder(ids: string[]): void {
  void registry.reorderPins(ids)
}

const renamingId = ref<string | null>(null)
const renameDraft = ref('')

function startRename(row: SpaceRowData): void {
  renamingId.value = row.entry.id
  renameDraft.value = row.entry.name
}

function cancelRename(): void {
  renamingId.value = null
}

function commitRename(): void {
  const id = renamingId.value
  if (!id) return
  renamingId.value = null
  const name = renameDraft.value.trim()
  const current = registry.entries.value.find((e) => e.id === id)?.name
  if (name && name !== current) void registry.rename(id, name)
}

function keepEditFocus(e: Event): void {
  if (renamingId.value) e.preventDefault()
}

const PIN_MIME = 'application/x-kleron-space-pin'
const dragId = ref<string | null>(null)
const dropTargetId = ref<string | null>(null)

function onDragStart(e: DragEvent, id: string): void {
  dragId.value = id
  e.dataTransfer?.setData(PIN_MIME, id)
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
}

function onDragOver(e: DragEvent, id: string): void {
  if (!dragId.value || dragId.value === id) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  dropTargetId.value = id
}

function onDrop(e: DragEvent, targetId: string): void {
  e.preventDefault()
  const id = dragId.value
  endDrag()
  if (id && id !== targetId) reorder(dropPin(registry.entries.value, id, targetId))
}

function endDrag(): void {
  dragId.value = null
  dropTargetId.value = null
}

function chipColor(space: StripSpace): 'warning' | 'success' | undefined {
  const status = spaceStatus(space)
  if (status === 'needs-you') return 'warning'
  if (status === 'running' || space.readyToReview) return 'success'
  return undefined
}

function subline(space: StripSpace): SpaceContextualSubline | null {
  return spaceContextualSubline(space)
}
</script>
