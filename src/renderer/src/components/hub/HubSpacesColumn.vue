<template>
  <!-- The Hub's Spaces column at full width. Folded, App.vue swaps it for the Spaces strip in the
       same slot. Every row is a registry entry, keyed by space id. -->
  <nav
    aria-label="Spaces"
    class="flex w-75 flex-col gap-4 px-1 py-3"
  >
    <header class="flex items-center gap-2 px-2">
      <h2 class="flex-1 type-panel-title text-highlighted">Spaces</h2>
      <UFieldGroup size="xs">
        <UButton
          label="New"
          icon="i-tabler-plus"
          color="neutral"
          variant="subtle"
          @click="openNewProject"
        />
        <UDropdownMenu
          :items="newItems"
          :content="{ align: 'end' }"
          size="sm"
        >
          <UButton
            icon="i-tabler-chevron-down"
            aria-label="More ways to add a space"
            color="neutral"
            variant="subtle"
          />
        </UDropdownMenu>
      </UFieldGroup>
    </header>

    <!-- Padded inside the scroller, which clips sideways too, so a card's
         ring and the focus rings aren't cut off at its edges. -->
    <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2">
      <!-- Hovering or focusing a card hangs its peek off it as a tab and sheet, the sheet a gap
           clear of the card (the column has no edge of its own), and a click goes to it. -->
      <section
        v-if="active.length"
        class="flex flex-col gap-2"
      >
        <p class="type-section-label text-muted">Active</p>
        <UContextMenu
          v-for="row in active"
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
                <!-- A div while renaming, since an input can't sit inside a button. The outer ring
                     holds in resting and peeking states so the card's top edge and inset Sheen rim
                     stay pixel-aligned with the tab bridge and popover sheet. Hover uses an opaque
                     color-mix so the Hub backdrop never bleeds through before the peek joins. -->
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
                    <SpaceMark
                      :space="row.space"
                      size="sm"
                      class="text-xs text-toned"
                    />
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
                    <!-- Last rides with the name, so the pin and the dot keep
                     the same trailing slots on every card. -->
                    <span
                      v-else
                      class="flex min-w-0 flex-1 items-center gap-2"
                    >
                      <span class="truncate type-item-title text-highlighted">
                        {{ row.entry.name }}
                      </span>
                      <span
                        v-if="row.entry.id === liveId"
                        class="type-micro shrink-0 tracking-wider text-primary uppercase"
                        >Last</span
                      >
                    </span>
                    <UIcon
                      v-if="row.entry.pinned"
                      name="i-tabler-pin"
                      class="size-3.5 shrink-0 text-muted"
                      aria-label="Pinned"
                    />
                    <span
                      class="size-2 shrink-0 rounded-full"
                      :class="dotClass(row.space)"
                      aria-hidden="true"
                    />
                  </span>
                  <span class="flex min-w-0 items-center gap-1.5 text-xs text-muted">
                    <UIcon
                      :name="locationIcon(row.space.location)"
                      class="size-3.5 shrink-0"
                    />
                    <span class="shrink-0">{{ row.space.location }}</span>
                    <template v-if="row.space.branch">
                      <UIcon
                        name="i-tabler-git-branch"
                        class="ms-1 size-3.5 shrink-0"
                      />
                      <span class="truncate font-mono">{{ row.space.branch }}</span>
                    </template>
                    <UTooltip
                      v-if="row.space.familiarsSkip"
                      :text="FAMILIARS_SKIP[row.space.familiarsSkip].why"
                    >
                      <span class="ms-auto flex shrink-0 items-center gap-1 text-dimmed">
                        <UIcon
                          name="i-tabler-paw"
                          class="size-3.5"
                        />
                        <span>{{ FAMILIARS_SKIP[row.space.familiarsSkip].label }}</span>
                      </span>
                    </UTooltip>
                  </span>
                  <span
                    v-if="subline(row.space)"
                    class="flex min-w-0 items-center gap-1.5 text-xs"
                    :class="subline(row.space)!.textClass"
                    :data-space-subline="row.entry.id"
                    :data-space-subline-tone="subline(row.space)!.tone"
                  >
                    <UIcon
                      v-if="subline(row.space)!.tone === 'warning'"
                      name="i-tabler-alert-circle"
                      class="size-3.5 shrink-0"
                    />
                    <UIcon
                      v-else-if="subline(row.space)!.tone === 'success'"
                      name="i-tabler-circle-check"
                      class="size-3.5 shrink-0"
                    />
                    <span class="truncate">{{ subline(row.space)!.text }}</span>
                  </span>
                </UButton>
              </template>
            </SpacePeekPopover>
            <div class="absolute end-1.5 bottom-1.5 flex items-center gap-0.5">
              <UTooltip :text="`Enter ${row.entry.name}`">
                <UButton
                  icon="i-tabler-arrow-up-right"
                  :aria-label="`Enter ${row.entry.name}`"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  class="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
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
                  class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                />
              </UDropdownMenu>
            </div>
          </div>
        </UContextMenu>
      </section>

      <!-- Pinned but not open: their order is the strip's slot order. -->
      <section
        v-if="pinned.length"
        class="flex flex-col gap-1.5"
      >
        <p class="type-section-label text-muted">Pinned</p>
        <div
          class="flex flex-col"
          role="list"
        >
          <UContextMenu
            v-for="row in pinned"
            :key="row.entry.id"
            :items="menuItems(row)"
            :content="{ onCloseAutoFocus: keepEditFocus }"
          >
            <div
              role="listitem"
              class="group relative rounded-md"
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
      </section>

      <!-- Inactive: everything else in the registry, with no cap. -->
      <section class="flex flex-col gap-1.5">
        <div class="flex items-center gap-2">
          <p class="type-section-label flex-1 text-muted">Inactive</p>
          <span class="type-micro text-dimmed">{{ inactive.length }}</span>
        </div>
        <UInput
          v-if="inactive.length"
          v-model="filter"
          aria-label="Filter spaces"
          icon="i-tabler-search"
          placeholder="Filter"
          size="xs"
          variant="soft"
          class="mb-0.5"
        />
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
          <p
            v-if="filter && !filteredInactive.length"
            class="px-2.5 py-1.5 text-xs text-dimmed"
          >
            No matches
          </p>
          <UEmpty
            v-if="!inactive.length"
            icon="i-tabler-folder-open"
            :title="rows.length ? 'No other spaces' : 'No spaces yet'"
            :description="
              rows.length
                ? 'Open another folder to add it here.'
                : 'Open a folder to make it a space. It stays here until you remove it.'
            "
            variant="naked"
            size="sm"
            :actions="emptyActions"
          />
        </div>
      </section>
    </div>

    <!-- The squad's tiles, as at the foot of the folded strip: the column
         unfolding mustn't take your Familiars away. -->
    <FamiliarTiles
      horizontal
      class="mx-2"
    >
      <div
        class="fx-divider-h mb-1.5 border-t border-default"
        aria-hidden="true"
      />
      <p class="type-section-label text-muted">Familiars</p>
    </FamiliarTiles>

    <UsageStrip
      v-if="showUsageInStrip"
      class="mx-2"
    />
  </nav>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ButtonProps, ContextMenuItem, DropdownMenuItem } from '@nuxt/ui'
import FamiliarTiles from './FamiliarTiles.vue'
import SpaceMark from './SpaceMark.vue'
import SpacePeekPopover from './SpacePeekPopover.vue'
import SpaceRow, { type SpaceRowData } from './HubSpaceRow.vue'
import UsageStrip from './UsageStrip.vue'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { useDialog } from '@renderer/composables/useDialog'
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
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { useSpaceMenu } from '@renderer/composables/useSpaceMenu'
import { dropPin, pinnedIds, type FamiliarsSkip } from '@shared/spaces'
import { sameLocalPath } from '@shared/platform'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { notifyError } from '@renderer/utils/notifyError'
import { notifyClaimRefused } from '@renderer/utils/notifyClaimRefused'
import { timeAgo } from '@renderer/utils/timeAgo'

const emit = defineEmits<{ enter: [id: string] }>()

const strip = useSpacesStrip()
const newProject = useHubNewProject()
const sideChat = useHubSideChat()
const registry = strip.registry
const spaceMenu = useSpaceMenu()
const appStore = useAppStore()
const settingsStore = useSettingsStore()
const dialog = useDialog()
const showUsageInStrip = computed(() => settingsStore.get('hub.showUsageInStrip') as boolean)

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

// Live spaces are cards, pinned ones first as in the strip. A suspended space isn't live: it is
// listed with the rest, and only the strip keeps it.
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

const filter = ref('')
const filteredInactive = computed(() => {
  const q = filter.value.trim().toLowerCase()
  return q ? inactive.value.filter((r) => r.entry.name.toLowerCase().includes(q)) : inactive.value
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

const newItems = computed<DropdownMenuItem[]>(() => [
  { label: 'New project', icon: 'i-tabler-folder-plus', onSelect: () => openNewProject() },
  {
    label: 'Open existing folder…',
    icon: 'i-tabler-folder-open',
    onSelect: () => void openFolder()
  },
  ...(workspacesEnabled()
    ? [
        {
          label: 'Open workspace…',
          icon: 'i-tabler-columns-2',
          onSelect: () => void openWorkspaceFromDialog()
        }
      ]
    : [])
])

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

const FAMILIARS_SKIP: Record<FamiliarsSkip, { label: string; why: string }> = {
  off: { label: 'Off', why: "Switched off, so Familiars don't run here on their own" },
  'no-git': { label: 'No git', why: "Not a git repo, so Familiars don't run here on their own" }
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

function dotClass(space: StripSpace): string {
  const status = spaceStatus(space)
  if (status === 'needs-you') return 'bg-warning'
  if (status === 'running') return 'bg-success'
  return 'ring ring-inset ring-accented'
}

function locationIcon(location: string): string {
  if (location.startsWith('SSH')) return 'i-tabler-server'
  if (location === 'Devcontainer') return 'i-tabler-container'
  return 'i-tabler-device-laptop'
}

function subline(space: StripSpace): SpaceContextualSubline | null {
  return spaceContextualSubline(space)
}
</script>
