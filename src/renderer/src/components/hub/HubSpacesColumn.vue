<template>
  <!-- The Hub's Spaces column, full width (spec-hub H3–H6). Folded, it is the
       Spaces strip: App.vue swaps one for the other in the same slot. Every row
       is a registry entry (WS35-1), keyed by space id. -->
  <nav
    aria-label="Spaces"
    class="flex w-75 flex-col gap-4 px-1 py-3"
  >
    <header class="flex items-center gap-2 px-2">
      <h2 class="flex-1 text-sm font-semibold text-highlighted">Spaces</h2>
      <UFieldGroup size="xs">
        <UButton
          label="New"
          icon="i-lucide-plus"
          color="neutral"
          variant="subtle"
          @click="openFolder"
        />
        <UDropdownMenu
          :items="newItems"
          :content="{ align: 'end' }"
          size="sm"
        >
          <UButton
            icon="i-lucide-chevron-down"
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
      <!-- Active: open spaces as cards (H5). Like the strip's tiles, hovering
           or focusing one hangs its peek off it as a tab and sheet (H7), and a
           click goes to it. -->
      <section
        v-if="active.length"
        class="flex flex-col gap-1.5"
      >
        <p class="type-section-label text-muted">Active</p>
        <UContextMenu
          v-for="row in active"
          :key="row.entry.id"
          :items="menuItems(row)"
          :content="{ onCloseAutoFocus: keepEditFocus }"
        >
          <div class="group relative">
            <SpacePeekPopover
              :space="row.space"
              :current="row.entry.id === liveId"
              :here="false"
              hint="Click the card to switch"
              :disabled="renamingId === row.entry.id"
              @open="open(row)"
              @toggle-pin="strip.togglePin(row.entry.id)"
              @suspend="strip.suspend(row.entry.id)"
              @close="strip.close(row.entry.id)"
            >
              <template #default="{ triggerRef, tabClass, open: peeking }">
                <!-- A div while renaming: an input can't sit inside a button.
                     While its peek is open the card is a tab, whose ring
                     stands in for its border. -->
                <UButton
                  :ref="triggerRef"
                  :as="renamingId === row.entry.id ? 'div' : 'button'"
                  color="neutral"
                  variant="ghost"
                  class="w-full flex-col items-stretch gap-1 rounded-xl border bg-default px-3 py-2.5 pe-9 text-start transition-colors hover:bg-elevated/60"
                  :class="[
                    peeking
                      ? 'border-transparent'
                      : row.space.attention.length
                        ? 'border-warning/40'
                        : 'border-default',
                    tabClass
                  ]"
                  :aria-current="row.entry.id === liveId ? 'true' : undefined"
                  @click="open(row)"
                >
                  <!-- 1: mark, name, status -->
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
                      <span class="truncate text-sm font-semibold text-highlighted">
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
                      name="i-lucide-pin"
                      class="size-3.5 shrink-0 text-muted"
                      aria-label="Pinned"
                    />
                    <span
                      class="size-2 shrink-0 rounded-full"
                      :class="dotClass(row.space)"
                      aria-hidden="true"
                    />
                  </span>
                  <!-- 2: where it runs, which branch, and whether Familiars run here on their own -->
                  <span class="flex min-w-0 items-center gap-1.5 text-xs text-muted">
                    <UIcon
                      :name="locationIcon(row.space.location)"
                      class="size-3.5 shrink-0"
                    />
                    <span class="shrink-0">{{ row.space.location }}</span>
                    <template v-if="row.space.branch">
                      <UIcon
                        name="i-lucide-git-branch"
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
                          name="i-lucide-paw-print"
                          class="size-3.5"
                        />
                        <span>{{ FAMILIARS_SKIP[row.space.familiarsSkip].label }}</span>
                      </span>
                    </UTooltip>
                  </span>
                  <!-- 3: what's running, or what it needs from you -->
                  <span
                    class="flex min-w-0 items-center gap-1.5 text-xs"
                    :class="row.space.attention.length ? 'text-warning' : 'text-toned'"
                  >
                    <UIcon
                      v-if="row.space.attention.length"
                      name="i-lucide-circle-alert"
                      class="size-3.5 shrink-0"
                    />
                    <span class="truncate">{{ activity(row.space) }}</span>
                  </span>
                </UButton>
              </template>
            </SpacePeekPopover>
            <UDropdownMenu
              :items="menuItems(row)"
              :content="{ align: 'end', onCloseAutoFocus: keepEditFocus }"
              size="sm"
            >
              <UButton
                icon="i-lucide-ellipsis"
                :aria-label="`Actions for ${row.entry.name}`"
                color="neutral"
                variant="ghost"
                size="xs"
                class="absolute end-1.5 bottom-1.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
              />
            </UDropdownMenu>
          </div>
        </UContextMenu>
      </section>

      <!-- Pinned but not open: their order is the strip's slot order (H19). -->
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

      <!-- Inactive: everything else in the registry (H4: no cap). -->
      <section class="flex flex-col gap-1.5">
        <div class="flex items-center gap-2">
          <p class="type-section-label flex-1 text-muted">Inactive</p>
          <span class="type-micro text-dimmed">{{ inactive.length }}</span>
        </div>
        <UInput
          v-if="inactive.length"
          v-model="filter"
          icon="i-lucide-search"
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
            icon="i-lucide-folder-open"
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
  </nav>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ButtonProps, ContextMenuItem, DropdownMenuItem } from '@nuxt/ui'
import SpaceMark from './SpaceMark.vue'
import SpacePeekPopover from './SpacePeekPopover.vue'
import SpaceRow, { type SpaceRowData } from './HubSpaceRow.vue'
import { useAppStore } from '@renderer/stores/app'
import { useDialog } from '@renderer/composables/useDialog'
import {
  openWorkspaceFromDialog,
  workspacesEnabled
} from '@renderer/composables/useWorkspaceCommands'
import {
  orderStrip,
  spaceStatus,
  useSpacesStrip,
  type StripSpace
} from '@renderer/composables/useSpacesStrip'
import { fileManagerName } from '@renderer/composables/useExplorerFileOps'
import { dropPin, movePin, pinnedIds, type FamiliarsSkip } from '@shared/spaces'
import { notifyError } from '@renderer/utils/notifyError'
import { notifyClaimRefused } from '@renderer/utils/notifyClaimRefused'
import { timeAgo } from '@renderer/utils/timeAgo'

const emit = defineEmits<{ enter: [id: string] }>()

const strip = useSpacesStrip()
const registry = strip.registry
const appStore = useAppStore()
const dialog = useDialog()

/** The space behind the Hub: the last one shown. */
const liveId = registry.liveId

// --- rows --------------------------------------------------------------------

// The same spaces as the strip, each with its registry entry.
const rows = computed<SpaceRowData[]>(() => {
  const entries = new Map(registry.entries.value.map((e) => [e.id, e]))
  return strip.spaces.value.flatMap((space) => {
    const entry = entries.get(space.id)
    const when = space.suspended ? 'Suspended' : timeAgo(space.lastOpened)
    return entry ? [{ entry, space, when }] : []
  })
})

// Live spaces are cards (H5), pinned ones first as in the strip. A suspended
// space isn't live: it is listed with the rest (H24), only the strip keeps it.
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

// --- opening -------------------------------------------------------------------

async function open(row: SpaceRowData): Promise<void> {
  if (renamingId.value === row.entry.id) return
  // A live space is entered like a strip tile: shown warm, or rebuilt under the veil (H22).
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
    if (liveId.value && appStore.currentProject?.path === project.path) emit('enter', liveId.value)
  } catch (err) {
    notifyError({ title: `Couldn't open ${project.name}`, error: err })
  }
}

const newItems = computed<DropdownMenuItem[]>(() => [
  { label: 'New project', icon: 'i-lucide-folder-plus', onSelect: () => void openFolder() },
  { label: 'Open folder…', icon: 'i-lucide-folder-open', onSelect: () => void openFolder() },
  ...(workspacesEnabled()
    ? [
        {
          label: 'Open workspace…',
          icon: 'i-lucide-columns-2',
          onSelect: () => void openWorkspaceFromDialog()
        }
      ]
    : [])
])

const emptyActions = computed<ButtonProps[]>(() => [
  {
    label: 'Open folder',
    icon: 'i-lucide-folder-open',
    size: 'xs',
    color: 'neutral',
    variant: 'subtle',
    onClick: () => void openFolder()
  },
  ...(workspacesEnabled()
    ? [
        {
          label: 'Open workspace',
          icon: 'i-lucide-columns-2',
          size: 'xs' as const,
          color: 'neutral' as const,
          variant: 'ghost' as const,
          onClick: () => void openWorkspaceFromDialog()
        }
      ]
    : [])
])

// --- per-space actions -------------------------------------------------------

function menuItems(row: SpaceRowData): ContextMenuItem[][] {
  const { entry } = row
  const live = row.space.live
  const order = pinnedIds(registry.entries.value)
  const slot = order.indexOf(entry.id)
  const pinItems: ContextMenuItem[] = entry.pinned
    ? [
        {
          label: 'Unpin',
          icon: 'i-lucide-pin-off',
          onSelect: () => void registry.setPinned(entry.id, false)
        },
        ...(slot > 0
          ? [
              {
                label: 'Move up',
                icon: 'i-lucide-arrow-up',
                onSelect: () => reorder(movePin(registry.entries.value, entry.id, order[slot - 1]))
              }
            ]
          : []),
        ...(slot < order.length - 1
          ? [
              {
                label: 'Move down',
                icon: 'i-lucide-arrow-down',
                onSelect: () =>
                  reorder(movePin(registry.entries.value, entry.id, order[slot + 2] ?? null))
              }
            ]
          : [])
      ]
    : [
        {
          label: 'Pin',
          icon: 'i-lucide-pin',
          onSelect: () => void registry.setPinned(entry.id, true)
        }
      ]
  return [
    [
      {
        label: live ? 'Go to space' : row.space.suspended ? 'Resume' : 'Open',
        icon: 'i-lucide-arrow-right',
        onSelect: () => void open(row)
      }
    ],
    // H24: Suspend keeps the strip tile, Close drops it here. Each reports its own failures.
    ...(live
      ? [
          [
            {
              label: 'Suspend',
              description: 'Stops it and keeps its tile in the strip.',
              icon: 'i-lucide-pause',
              onSelect: () => void strip.suspend(entry.id)
            },
            {
              label: 'Close',
              description: 'Stops it.',
              icon: 'i-lucide-power',
              onSelect: () => void strip.close(entry.id)
            }
          ]
        ]
      : row.space.suspended
        ? [
            [
              {
                label: 'Close',
                description: 'Drops its tile from the strip.',
                icon: 'i-lucide-power',
                onSelect: () => void strip.close(entry.id)
              }
            ]
          ]
        : []),
    // On every row, so a space can be switched off before it next opens.
    [familiarsItem(row)],
    [...pinItems, { label: 'Rename…', icon: 'i-lucide-pencil', onSelect: () => startRename(row) }],
    [
      {
        label: `Reveal in ${fileManagerName()}`,
        icon: 'i-lucide-folder-search',
        onSelect: () => void registry.reveal(entry.id)
      }
    ],
    // The open space would come straight back on its next open, so it can't be removed.
    ...(live
      ? []
      : [
          [
            {
              label: 'Remove from Spaces',
              description: 'Its files are untouched.',
              icon: 'i-lucide-list-x',
              onSelect: () => void registry.remove(entry.id)
            }
          ]
        ])
  ]
}

/** What the card says when Familiars' automatic runs skip the space, and why. */
const FAMILIARS_SKIP: Record<FamiliarsSkip, { label: string; why: string }> = {
  off: { label: 'Off', why: "Switched off, so Familiars don't run here on their own" },
  'no-git': { label: 'No git', why: "Not a git repo, so Familiars don't run here on their own" }
}

/**
 * The switch for Familiars' automatic runs: schedule slots and Agent To Do
 * pickups. Sending one here yourself still works. No git greys it out; git
 * is checked for live spaces (and remembered), so a closed one may not know yet.
 */
function familiarsItem(row: SpaceRowData): ContextMenuItem {
  const { entry } = row
  const noGit = row.space.familiarsSkip === 'no-git'
  return {
    type: 'checkbox',
    label: 'Familiars work here',
    icon: 'i-lucide-paw-print',
    description: noGit
      ? "Not a git repo: there's no worktree to work in."
      : 'Scheduled runs and Agent To Do cards.',
    disabled: noGit,
    checked: !noGit && !entry.familiarsOff,
    onUpdateChecked: (on: boolean) => void registry.setFamiliarsOff(entry.id, !on)
  }
}

function reorder(ids: string[]): void {
  void registry.reorderPins(ids)
}

// --- rename --------------------------------------------------------------------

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

/** Keep focus in the rename input when the menu that started it closes. */
function keepEditFocus(e: Event): void {
  if (renamingId.value) e.preventDefault()
}

// --- drag to reorder pins ----------------------------------------------------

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

// --- card look -----------------------------------------------------------

function dotClass(space: StripSpace): string {
  const status = spaceStatus(space)
  if (status === 'needs-you') return 'bg-warning'
  if (status === 'running') return 'bg-success'
  return 'ring ring-inset ring-accented'
}

function locationIcon(location: string): string {
  if (location.startsWith('SSH')) return 'i-lucide-server'
  if (location === 'Devcontainer') return 'i-lucide-container'
  return 'i-lucide-laptop'
}

function activity(space: StripSpace): string {
  const first = space.attention[0]
  if (first) {
    const more = space.attention.length - 1
    return more ? `${first.label} (+${more})` : first.label
  }
  const agent = space.agents[0]
  if (agent) return `${agent.name} · ${agent.step}`
  if (space.devServers.length) return `Dev server ${space.devServers.join(', ')}`
  return 'Nothing running'
}
</script>
