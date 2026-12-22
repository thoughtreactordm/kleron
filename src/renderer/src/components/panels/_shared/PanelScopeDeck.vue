<template>
  <UPopover
    v-model:open="open"
    :modal="false"
    :content="{
      align: cta ? 'center' : 'start',
      side: 'bottom',
      sideOffset: cta ? 4 : TAB_JOIN_GAP
    }"
    :ui="{ content: contentClass }"
  >
    <UButton
      v-if="cta"
      ref="trigger"
      :icon="icon"
      :label="label"
      color="primary"
      :variant="ctaVariant"
      data-scope-deck-trigger
    />
    <UButton
      v-else
      ref="trigger"
      size="xs"
      variant="ghost"
      color="neutral"
      :icon="label ? undefined : icon"
      :trailing-icon="label ? 'i-tabler-chevron-down' : undefined"
      :aria-label="ariaLabel"
      class="min-w-0 font-medium"
      :class="[triggerClass, label ? 'max-w-64' : 'self-center']"
      data-scope-deck-trigger
    >
      <template
        v-if="label"
        #leading
      >
        <UIcon
          :name="icon"
          class="size-3.5 shrink-0 text-muted"
        />
      </template>
      <span
        v-if="label"
        class="truncate"
        >{{ label }}</span
      >
    </UButton>

    <template #content>
      <TabJoinSeam
        v-if="!cta"
        :join="join"
      />
      <!-- Capture phase so a quick-pick digit is swallowed before the input sees it. -->
      <div
        class="overflow-hidden rounded-[inherit]"
        v-bind="rowAuxOpen"
        @keydown.capture="onQuickPick"
      >
        <UCommandPalette
          v-model:search-term="searchTerm"
          :groups="groups"
          :placeholder="placeholder"
          :loading="loading || refreshing"
          preserve-group-order
          :ui="{
            root: 'min-h-0',
            input: '[&>input]:text-sm',
            viewport: `max-h-96 ${listClass}`,
            item: 'py-1.5',
            footer: 'px-2 py-1.5'
          }"
        >
          <template #item-leading="{ item: raw }">
            <!-- Lets a middle-click find its row (Q5); the palette renders no item attrs. -->
            <span
              v-if="deckItem(raw).aux"
              hidden
              :data-deck-item-id="deckItem(raw).id"
            />
            <span
              v-if="hasNumbers && !searching"
              class="flex w-5 shrink-0 justify-center"
            >
              <UKbd
                v-if="deckItem(raw).number"
                :value="String(deckItem(raw).number)"
                size="sm"
              />
            </span>
            <UIcon
              v-if="deckItem(raw).icon"
              :name="deckItem(raw).icon!"
              class="size-4 shrink-0 text-muted"
            />
          </template>

          <template #item-trailing="{ item: raw }">
            <span
              v-if="deckItem(raw).stamp !== undefined"
              class="type-micro text-dimmed shrink-0"
            >
              {{ timeAgo(deckItem(raw).stamp!) }}
            </span>
          </template>

          <template #empty>
            <div class="flex flex-col items-center justify-center py-8 gap-1 text-muted">
              <UIcon
                name="i-tabler-search-off"
                class="size-5"
              />
              <span class="text-sm">{{ searching ? emptyText : idleText }}</span>
            </div>
          </template>

          <template #footer>
            <div class="flex items-center gap-3 px-1 type-micro text-dimmed leading-none">
              <span
                v-if="hasNumbers"
                class="flex items-center gap-1"
              >
                <UKbd value="1" />–<UKbd value="9" />
                <span>quick pick</span>
              </span>
              <span class="flex items-center gap-1">
                <UKbd value="arrowup" />
                <UKbd value="arrowdown" />
                <span>navigate</span>
              </span>
              <span class="flex items-center gap-1">
                <UKbd value="enter" />
                <span>open</span>
              </span>
              <span
                v-if="shortcut"
                class="flex items-center gap-1 ml-auto"
              >
                <UKbd :value="shortcut" />
                <span>deck</span>
              </span>
            </div>
          </template>
        </UCommandPalette>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts" generic="T">
/**
 * A panel's Scope Deck: the Kanban deck's popover switcher, for the panels that
 * open things (Editor, Wiki, Artifacts, Media). With an empty query it shows
 * the panel's recent groups (numbered 1–9 for quick pick) and its "new"
 * actions; typing searches everything the panel can open. Each panel supplies
 * its own entries — the same `RecentGroup` rows its empty state draws — and
 * handles `open`. A panel lists `items` only while the deck is open (bind
 * `v-model:open`), since a listing can stat the whole project.
 *
 * Header triggers join the sheet like a tab; `cta` is the empty state's
 * primary button. Either way a command or shortcut opens it through
 * `requestScopeDeck(deckId)`.
 */
import { computed, ref, watch, type ComponentPublicInstance } from 'vue'
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import type { RecentEntry, RecentGroup } from '@renderer/composables/useRecentDiskFiles'
import { onScopeDeckRequest, type ScopeDeckAction } from '@renderer/composables/useScopeDeck'
import { usePaletteGroups } from '@renderer/composables/usePaletteGroups'
import { TAB_JOIN_GAP, useTabJoin } from '@renderer/composables/useTabJoin'
import { fuzzyMatchTerms } from '@renderer/utils/fuzzyScore'
import { timeAgo } from '@renderer/utils/timeAgo'
import TabJoinSeam from '@renderer/components/layout/TabJoinSeam.vue'
import { delegatedAuxOpen, type OpenIntent } from '@renderer/utils/auxOpen'

interface DeckItem extends CommandPaletteItem {
  id: string
  icon?: string
  number?: number
  stamp?: string | number
  action: () => void
  /** Middle-click on an entry row (Q5); actions have none. */
  aux?: (intent: OpenIntent) => void
}

/** Search results past this many stop helping; refine the query instead. */
const MAX_RESULTS = 50

const props = withDefaults(
  defineProps<{
    /** Request key, unique per panel instance (see `requestScopeDeck`). */
    deckId: string
    icon: string
    /** Trigger text; a header trigger without one is icon-only. */
    label?: string
    ariaLabel?: string
    placeholder: string
    /** Empty-query sections, newest first. */
    recentGroups: RecentGroup<T>[]
    /** Everything searchable; without it search covers the recents. */
    items?: RecentEntry<T>[]
    /** The panel is still listing `items`. */
    loading?: boolean
    /** Heading over search results, e.g. "Files". */
    searchLabel?: string
    actions?: ScopeDeckAction[]
    /** Shortcut hint drawn in the footer. */
    shortcut?: string
    emptyText?: string
    idleText?: string
    /** Render as the empty state's primary button rather than a header trigger. */
    cta?: boolean
    /** `outline` beside another primary button. */
    ctaVariant?: 'solid' | 'outline'
  }>(),
  {
    label: undefined,
    ariaLabel: undefined,
    items: undefined,
    loading: false,
    searchLabel: 'Results',
    actions: () => [],
    shortcut: undefined,
    emptyText: 'Nothing matches',
    idleText: 'Nothing here yet — type to search',
    cta: false,
    ctaVariant: 'solid'
  }
)

/**
 * `intent` is set for a middle-click (Q5): a plain one opens like a pick,
 * reusing a panel; with Shift the panel should open the entry in a new panel.
 */
const emit = defineEmits<{ open: [value: T, intent?: OpenIntent] }>()

const open = defineModel<boolean>('open', { default: false })
const searchTerm = ref('')
const searching = computed(() => searchTerm.value.trim().length > 0)
const trigger = ref<ComponentPublicInstance | null>(null)

const ariaLabel = computed(() => props.ariaLabel ?? props.label ?? 'Scope Deck')

const { join, sheetCornerClass, triggerClass } = useTabJoin(
  () => open.value && !props.cta,
  () => (trigger.value?.$el as HTMLElement | null) ?? null,
  () => 'bottom'
)

const contentClass = computed(
  () => `relative w-[min(26rem,calc(100vw-2rem))] p-0 ${props.cta ? '' : sheetCornerClass.value}`
)

watch(open, (isOpen) => {
  if (isOpen) searchTerm.value = ''
})

onScopeDeckRequest(
  () => props.deckId,
  () => {
    open.value = true
  }
)

function select(value: T, intent?: OpenIntent): void {
  open.value = false
  if (intent) emit('open', value, intent)
  else emit('open', value)
}

const deckItem = (item: CommandPaletteItem): DeckItem => item as DeckItem

function toItem(entry: RecentEntry<T>, idPrefix: string, number?: number): DeckItem {
  const run = (): void => select(entry.value)
  return {
    id: `${idPrefix}:${entry.key}`,
    label: entry.label,
    suffix: entry.detail,
    icon: entry.icon,
    number,
    stamp: entry.stamp,
    action: run,
    onSelect: run,
    aux: (intent) => select(entry.value, intent)
  }
}

const actionItems = computed<DeckItem[]>(() =>
  props.actions.map((a) => {
    const run = (): void => {
      open.value = false
      a.onSelect()
    }
    return { id: `action:${a.id}`, label: a.label, icon: a.icon, action: run, onSelect: run }
  })
)

/** Recent rows with quick-pick numbers 1–9 in visual top-to-bottom order. */
const recentSections = computed(() => {
  let next = 1
  return props.recentGroups.map((group, gi) => ({
    id: `recent-${gi}`,
    label: group.label,
    items: group.entries.map((e) => toItem(e, `recent-${gi}`, next <= 9 ? next++ : undefined))
  }))
})

function searchItems(query: string): DeckItem[] {
  const pool = props.items ?? props.recentGroups.flatMap((g) => g.entries)
  const unique = [...new Map(pool.map((e) => [e.key, e])).values()]
  return unique
    .map((entry, idx) => ({
      entry,
      idx,
      score: fuzzyMatchTerms(query, [
        entry.label,
        entry.detail ? `${entry.detail}/${entry.label}` : undefined
      ])
    }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, MAX_RESULTS)
    .map((s) => toItem(s.entry, 'search'))
}

function buildGroups(): CommandPaletteGroup[] {
  const query = searchTerm.value.trim()
  const result: CommandPaletteGroup[] = []
  if (query) {
    const found = searchItems(query)
    if (found.length > 0) {
      result.push({ id: 'search', label: props.searchLabel, ignoreFilter: true, items: found })
    }
    const actions = actionItems.value.filter((a) => fuzzyMatchTerms(query, [a.label]) > 0)
    if (actions.length > 0) {
      result.push({ id: 'actions', label: 'Actions', ignoreFilter: true, items: actions })
    }
    return result
  }
  for (const section of recentSections.value) {
    if (section.items.length > 0) result.push({ ...section, ignoreFilter: true })
  }
  if (actionItems.value.length > 0) {
    result.push({ id: 'actions', label: 'Actions', ignoreFilter: true, items: actionItems.value })
  }
  return result
}

// The panels re-list while agents write, so the open deck shows a snapshot.
const { groups, refreshing, listClass } = usePaletteGroups({
  open: () => open.value,
  view: [() => searchTerm.value],
  holdUntil: [() => props.loading, () => props.items ?? props.recentGroups],
  build: buildGroups,
  ignore: ['stamp']
})

const numberedItems = computed(() =>
  groups.value
    .flatMap((group) => (group.items ?? []).map(deckItem))
    .filter((item) => item.number !== undefined)
)
const hasNumbers = computed(() => numberedItems.value.length > 0)

const rowAuxOpen = delegatedAuxOpen(
  (el) => {
    const id = el
      .closest<HTMLElement>('[data-slot="item"]')
      ?.querySelector<HTMLElement>('[data-deck-item-id]')?.dataset.deckItemId
    if (!id) return null
    for (const group of groups.value) {
      const hit = group.items?.map(deckItem).find((i) => i.id === id)
      if (hit?.aux) return hit
    }
    return null
  },
  (item, intent) => item.aux?.(intent)
)

/** Bare 1–9 on an empty query picks that entry; the digit never reaches the input. */
function onQuickPick(e: KeyboardEvent): void {
  if (searchTerm.value || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
  if (!/^[1-9]$/.test(e.key)) return
  const entry = numberedItems.value.find((candidate) => candidate.number === Number(e.key))
  if (!entry) return
  e.preventDefault()
  e.stopPropagation()
  entry.action()
}
</script>
