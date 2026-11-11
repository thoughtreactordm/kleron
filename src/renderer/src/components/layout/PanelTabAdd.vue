<template>
  <DockviewProviders>
    <div
      v-if="!isChatGroup"
      class="flex items-center justify-center h-full px-0.5"
    >
      <UPopover
        v-model:open="open"
        :modal="false"
        :content="{ align: 'start', side: isEdgeGroup ? 'top' : 'bottom', sideOffset: 0 }"
        :ui="{ content: contentClass }"
      >
        <UTooltip text="Add panel">
          <UButton
            ref="trigger"
            icon="i-lucide-plus"
            size="xs"
            variant="ghost"
            color="secondary"
            square
            class="px-2"
            :class="buttonClass"
          />
        </UTooltip>

        <template #content>
          <template v-if="join">
            <!-- Erases the popover's ring where it meets the open button, so the
                 two read as one tab-and-sheet shape. -->
            <span
              aria-hidden="true"
              class="pointer-events-none absolute h-px bg-default"
              :class="join.side === 'top' ? '-bottom-px' : '-top-px'"
              :style="{ left: `${join.left}px`, width: `${join.width}px` }"
            />
            <!-- The panel tabs' concave flare (PanelHost §9.4) on the button's
                 trailing corner. It sits in the popover, which stacks above the
                 button, so it paints over the sheet's ring the way a tab flare
                 paints over the strip line. Its first column covers the
                 button's side ring. -->
            <span
              aria-hidden="true"
              class="pointer-events-none absolute size-(--flare) border-r border-default bg-default [corner-shape:scoop]"
              :class="
                join.side === 'top'
                  ? 'top-full border-b rounded-br-[100%]'
                  : 'bottom-full border-t rounded-tr-[100%]'
              "
              :style="{
                left: `${join.left + join.width}px`,
                '--flare': `calc(${join.radius} + min(${join.radius}, 1px))`
              }"
            />
          </template>
          <!-- Capture phase so a quick-pick digit is swallowed before the input sees it. -->
          <div
            ref="sheet"
            class="overflow-hidden rounded-[inherit]"
            @keydown.capture="onQuickPick"
          >
            <UCommandPalette
              v-model:search-term="searchTerm"
              :groups="groups"
              placeholder="Search panels…"
              preserve-group-order
              :fuse="{
                fuseOptions: {
                  ignoreLocation: true,
                  threshold: 0.2,
                  keys: ['label', 'suffix', 'keywords']
                },
                resultLimit: 40,
                matchAllWhenSearchEmpty: true
              }"
              :ui="{
                root: 'min-h-0',
                input: '[&>input]:text-sm',
                viewport: 'max-h-96',
                item: 'py-1.5',
                footer: 'px-2 py-1.5'
              }"
            >
              <template #item-leading="{ item: raw }">
                <span
                  v-if="!searching"
                  class="flex w-5 shrink-0 justify-center"
                >
                  <UKbd
                    v-if="pickerItem(raw).number"
                    :value="String(pickerItem(raw).number)"
                    size="sm"
                  />
                </span>
                <UIcon
                  :name="pickerItem(raw).icon"
                  class="size-4 shrink-0 text-muted"
                />
              </template>

              <template #item-trailing="{ item: raw }">
                <span class="flex items-center gap-1.5 shrink-0">
                  <UIcon
                    v-if="pickerItem(raw).move"
                    name="i-lucide-move-down-left"
                    class="size-3.5 text-dimmed"
                  />
                  <UBadge
                    v-if="pickerItem(raw).openState !== 'closed'"
                    :label="pickerItem(raw).openState === 'here' ? 'Open · here' : 'Open'"
                    :color="pickerItem(raw).openState === 'here' ? 'primary' : 'neutral'"
                    variant="subtle"
                    size="sm"
                  />
                  <span
                    v-if="pickerItem(raw).shortcutKbds.length"
                    class="flex items-center gap-0.5 text-dimmed"
                  >
                    <UKbd
                      v-for="key in pickerItem(raw).shortcutKbds"
                      :key="key"
                      :value="key"
                      variant="subtle"
                      size="sm"
                    />
                  </span>
                </span>
              </template>

              <template #empty>
                <div class="flex flex-col items-center justify-center py-8 gap-1 text-muted">
                  <UIcon
                    name="i-lucide-search-x"
                    class="size-5"
                  />
                  <span class="text-sm">No panels match</span>
                </div>
              </template>

              <template #footer>
                <div class="flex items-center gap-3 px-1 text-[11px] text-dimmed leading-none">
                  <span class="flex items-center gap-1">
                    <UKbd value="1" />–<UKbd value="9" />
                    <span>quick pick</span>
                  </span>
                  <span v-if="hiddenMovable > 0">search for all open panels</span>
                  <span class="flex items-center gap-1">
                    <UKbd value="arrowup" />
                    <UKbd value="arrowdown" />
                    <span>navigate</span>
                  </span>
                  <span class="flex items-center gap-1">
                    <UKbd value="enter" />
                    <span>open</span>
                  </span>
                </div>
              </template>
            </UCommandPalette>
          </div>
        </template>
      </UPopover>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import { useLayoutStore } from '@renderer/stores/layout'
import {
  usePanelCatalog,
  type CatalogContainerApi,
  type MovableEntry,
  type PanelCatalogEntry,
  type PanelCatalogKind,
  type PanelOpenState
} from '@renderer/composables/usePanelCatalog'
import { bindingToKbds } from '@renderer/composables/useShortcuts'
import DockviewProviders from '../panels/DockviewProviders.vue'

interface ContainerApi extends CatalogContainerApi {
  groups?: Array<{
    id: string
    api: { location?: { type: string }; isCollapsed(): boolean; expand(): void }
  }>
}

interface PanelPickerItem extends CommandPaletteItem {
  id: string
  icon: string
  number?: number
  openState: PanelOpenState
  shortcutKbds: string[]
  keywords: string
  /** A D13 "Move here" row — an existing instance, not a catalog entry. */
  move?: boolean
}

const props = defineProps<{
  params: {
    containerApi: ContainerApi
    group: { id: string }
  }
}>()

const layout = useLayoutStore()

// The chat-zone group suppresses its add-panel button — query the layout role,
// not the bare `'chat'` id.
const isChatGroup = computed(() => layout.isChatZoneGroup(props.params.group.id))

const thisGroup = (): NonNullable<ContainerApi['groups']>[number] | undefined =>
  props.params?.containerApi?.groups?.find((g) => g.id === props.params.group.id)

const isEdgeGroup = computed(() => thisGroup()?.api?.location?.type === 'edge')

const { entries, movable, refresh } = usePanelCatalog(
  () => props.params?.containerApi,
  () => props.params.group.id
)

const open = ref(false)
const searchTerm = ref('')
const searching = computed(() => searchTerm.value.trim().length > 0)

// Keyboard entry (panel.addToGroup): the layout store bumps a nonce carrying the
// target group id; only that group's "+" opens. A collapsed auto-hide edge is
// expanded first so the popover anchors on a visible button.
watch(
  () => layout.panelPickerRequest,
  async (req) => {
    if (req.groupId !== props.params.group.id || isChatGroup.value) return
    const group = thisGroup()
    if (group?.api.isCollapsed()) {
      group.api.expand()
      await nextTick()
    }
    open.value = true
  }
)

// ── Open button joins the popover ──────────────────────────────────────────
// While open, the button becomes a tab and the popover hangs flush off it
// (sideOffset 0), lifting the sheet over the strip line. `join` records where
// the button sits along the popover's edge so the ring between them can be
// erased; collision handling can flip the side or shift the sheet, so it is
// measured rather than assumed.
const trigger = ref<{ $el: HTMLElement } | null>(null)
const sheet = ref<HTMLElement | null>(null)
const join = ref<{
  side: 'top' | 'bottom'
  left: number
  width: number
  /** The tabs' `--kleron-tab-radius`; the portaled popover can't inherit it. */
  radius: string
} | null>(null)

/** The button's square corner is only flush when it sits at the sheet's start. */
const flushStart = computed(() => !!join.value && Math.abs(join.value.left) < 1)

const contentClass = computed(() => {
  const corner = !flushStart.value
    ? ''
    : join.value?.side === 'top'
      ? 'rounded-bl-none'
      : 'rounded-tl-none'
  return `relative w-[min(22rem,calc(100vw-2rem))] p-0 ${corner}`
})

const buttonClass = computed(() => {
  if (!open.value) return ''
  const side = join.value?.side ?? (isEdgeGroup.value ? 'top' : 'bottom')
  return [
    'bg-default! text-highlighted ring ring-default',
    side === 'top' ? 'rounded-t-none' : 'rounded-b-none'
  ]
})

function measureJoin(): void {
  const button = trigger.value?.$el
  const content = sheet.value?.closest<HTMLElement>('[data-side]')
  // The wrapper is only translated; the content scales in, so its rect lies
  // mid-animation.
  const wrapper = content?.parentElement
  if (!open.value || !button || !content || !wrapper) return
  const b = button.getBoundingClientRect()
  const w = wrapper.getBoundingClientRect()
  join.value = {
    side: content.dataset.side === 'top' ? 'top' : 'bottom',
    left: b.left - w.left,
    width: b.width,
    radius: getComputedStyle(button).getPropertyValue('--kleron-tab-radius').trim() || '0px'
  }
}

watch(open, async (isOpen) => {
  join.value = null
  if (!isOpen) return
  searchTerm.value = ''
  refresh()
  // Floating UI places the wrapper asynchronously after mount; until then it
  // parks it off-screen, so wait two frames before reading its rect.
  await nextTick()
  requestAnimationFrame(() => requestAnimationFrame(measureJoin))
})

const GROUPS: Array<{ kind: PanelCatalogKind; label: string }> = [
  { kind: 'editor', label: 'Editors' },
  { kind: 'panel', label: 'Panels' },
  { kind: 'widget', label: 'Widgets' }
]

/** Slot items come back as the base palette item type. */
const pickerItem = (item: CommandPaletteItem): PanelPickerItem => item as PanelPickerItem

/** D13 — rows shown with an empty query; search reaches every eligible panel. */
const MOVE_HERE_LIMIT = 5

function pick(entry: PanelCatalogEntry | MovableEntry): void {
  open.value = false
  entry.spawn()
}

const hiddenMovable = computed(() =>
  searching.value ? 0 : Math.max(0, movable.value.length - MOVE_HERE_LIMIT)
)

const moveHereGroup = computed<CommandPaletteGroup>(() => ({
  id: 'move',
  label: 'Move here',
  items: (searching.value
    ? movable.value
    : movable.value.slice(0, MOVE_HERE_LIMIT)
  ).map<PanelPickerItem>((entry) => ({
    id: entry.id,
    label: entry.label,
    icon: entry.icon,
    suffix: entry.source,
    keywords: 'Move here',
    openState: 'closed',
    shortcutKbds: [],
    move: true,
    onSelect: () => pick(entry)
  }))
}))

const groups = computed<CommandPaletteGroup[]>(() => {
  const catalog = GROUPS.map<CommandPaletteGroup>(({ kind, label }) => ({
    id: kind,
    label,
    items: entries.value
      .filter((entry) => entry.kind === kind)
      .map<PanelPickerItem>((entry) => ({
        id: entry.id,
        label: entry.label,
        icon: entry.icon,
        // While searching, the suffix names the category (D9); the category is
        // also indexed so "widget" lists every widget.
        suffix: searching.value ? label : undefined,
        keywords: [...entry.keywords, label].join(' '),
        number: entry.number,
        openState: entry.openState,
        shortcutKbds: entry.shortcut ? bindingToKbds(entry.shortcut) : [],
        onSelect: () => pick(entry)
      }))
  }))
  // D13 — between Editors and Panels; unnumbered, so 1–9 never shift.
  catalog.splice(1, 0, moveHereGroup.value)
  return catalog.filter((group) => !!group.items?.length)
})

/** D6 — a bare 1–9 on an empty query picks that entry; the digit never reaches the input. */
function onQuickPick(e: KeyboardEvent): void {
  if (searchTerm.value || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
  if (!/^[1-9]$/.test(e.key)) return
  const entry = entries.value.find((candidate) => candidate.number === Number(e.key))
  if (!entry) return
  e.preventDefault()
  e.stopPropagation()
  pick(entry)
}
</script>
