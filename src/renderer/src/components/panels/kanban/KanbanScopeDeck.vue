<template>
  <UPopover
    v-model:open="open"
    :modal="false"
    :content="{
      align: 'start',
      side: 'bottom',
      sideOffset: TAB_JOIN_GAP
    }"
    :ui="{ content: contentClass }"
  >
    <UButton
      ref="trigger"
      size="xs"
      variant="ghost"
      color="neutral"
      trailing-icon="i-lucide-chevron-down"
      :aria-label="`Scope: ${triggerLabel}`"
      class="max-w-56 font-medium"
      :class="triggerClass"
      data-kanban-scope-deck-trigger
    >
      <template #leading>
        <span
          v-if="activeWorkstream"
          class="size-2.5 shrink-0 rounded-full ring-1 ring-inset ring-default"
          :style="workstreamDotStyle(activeWorkstream.color)"
          aria-hidden="true"
        />
        <UIcon
          v-else
          :name="triggerIcon"
          class="size-3.5 shrink-0 text-muted"
        />
      </template>
      <span class="truncate">{{ triggerLabel }}</span>
    </UButton>

    <template #content>
      <TabJoinSeam :join="join" />
      <!-- Capture phase so a quick-pick digit is swallowed before the input sees it. -->
      <div
        class="overflow-hidden rounded-[inherit]"
        @keydown.capture="onQuickPick"
      >
        <UCommandPalette
          v-model:search-term="searchTerm"
          :groups="groups"
          placeholder="Switch view, workstream, spec, ticket…"
          preserve-group-order
          :fuse="{
            fuseOptions: {
              ignoreLocation: true,
              threshold: 0.25,
              keys: ['label', 'suffix', 'keywords']
            },
            resultLimit: 50,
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
                v-if="deckItem(raw).number"
                :value="String(deckItem(raw).number)"
                size="sm"
              />
            </span>
            <span
              v-if="deckItem(raw).wsColor !== undefined"
              class="size-2.5 shrink-0 rounded-full ring-1 ring-inset ring-default"
              :style="workstreamDotStyle(deckItem(raw).wsColor)"
              aria-hidden="true"
            />
            <UIcon
              v-else-if="deckItem(raw).icon"
              :name="deckItem(raw).icon!"
              class="size-4 shrink-0 text-muted"
            />
          </template>

          <template #item-trailing="{ item: raw }">
            <span class="flex items-center gap-1.5 shrink-0">
              <template v-if="deckItem(raw).kind === 'workstream'">
                <UIcon
                  v-if="deckItem(raw).hasDrift"
                  name="i-lucide-git-compare-arrows"
                  class="size-3.5 text-warning shrink-0"
                  aria-label="Ticket updated"
                />
                <UProgress
                  v-if="(deckItem(raw).total ?? 0) > 0"
                  :model-value="deckItem(raw).done ?? 0"
                  :max="deckItem(raw).total ?? 1"
                  size="xs"
                  color="primary"
                  class="w-12"
                />
                <span class="type-micro text-muted tabular-nums">
                  {{ deckItem(raw).done ?? 0 }}/{{ deckItem(raw).total ?? 0 }}
                </span>
              </template>
              <UBadge
                v-else-if="deckItem(raw).badge !== undefined"
                :label="deckItem(raw).badge!"
                :color="deckItem(raw).badgeColor ?? 'neutral'"
                variant="soft"
                size="sm"
              />
              <UIcon
                v-if="deckItem(raw).active"
                name="i-lucide-check"
                class="size-3.5 text-primary shrink-0"
              />
            </span>
          </template>

          <template #empty>
            <div class="flex flex-col items-center justify-center py-8 gap-1 text-muted">
              <UIcon
                name="i-lucide-search-x"
                class="size-5"
              />
              <span class="text-sm">No views or workstreams match</span>
            </div>
          </template>

          <template #footer>
            <div class="flex items-center gap-3 px-1 type-micro text-dimmed leading-none">
              <span class="flex items-center gap-1">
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
                <span>select</span>
              </span>
              <span class="flex items-center gap-1 ml-auto">
                <UKbd value="G" />
                <span>deck</span>
              </span>
            </div>
          </template>
        </UCommandPalette>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref, watch, type ComponentPublicInstance } from 'vue'
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import { DONE_STATUS, TRIAGE_STATUS, type KanbanScope } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { TAB_JOIN_GAP, useTabJoin } from '@renderer/composables/useTabJoin'
import { workstreamDotStyle } from '@renderer/utils/workstreamColor'
import { pluralizeTypeName } from '@renderer/utils/workstreamLabel'
import TabJoinSeam from '@renderer/components/layout/TabJoinSeam.vue'

interface ScopeDeckItem extends CommandPaletteItem {
  id: string
  kind: 'view' | 'workstream' | 'action'
  icon?: string
  number?: number
  active?: boolean
  badge?: string
  badgeColor?: 'neutral' | 'warning' | 'primary'
  wsColor?: string
  done?: number
  total?: number
  hasDrift?: boolean
  keywords: string
  action: () => void
}

const props = withDefaults(
  defineProps<{
    workstreamsEnabled?: boolean
  }>(),
  {
    workstreamsEnabled: false
  }
)

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()

const open = ref(false)
const searchTerm = ref('')
const searching = computed(() => searchTerm.value.trim().length > 0)
const trigger = ref<ComponentPublicInstance | null>(null)

const trackersEnabled = computed(() => Boolean(settingsStore.get('trackers.enabled')))
const showTriage = computed(() => Boolean(settingsStore.get('kanban.showTriageSection')))
const typeName = computed(() => kanban.workstreamConfig.typeName || 'Workstream')
const pluralName = computed(() => pluralizeTypeName(typeName.value))
const singularLower = computed(() => typeName.value.toLowerCase())

const { join, sheetCornerClass, triggerClass } = useTabJoin(
  () => open.value,
  () => (trigger.value?.$el as HTMLElement | null) ?? null,
  () => 'bottom'
)

const contentClass = computed(
  () => `relative w-[min(24rem,calc(100vw-2rem))] p-0 ${sheetCornerClass.value}`
)

watch(open, (isOpen) => {
  if (!isOpen) return
  searchTerm.value = ''
})

// Keyboard entry (`G` / palette command `kanban:open-scope-deck`)
watch(
  () => kanban.scopeDeckOpenRequested,
  (requested) => {
    if (!requested) return
    kanban.scopeDeckOpenRequested = false
    open.value = true
  },
  { immediate: true }
)

const activeWorkstream = computed(() => {
  const scope = kanban.activeScope
  if (scope === 'all' || scope === 'live' || scope === 'triage' || scope === 'workstreams') {
    return undefined
  }
  return kanban.workstreamByTag(scope)
})

const triggerLabel = computed(() => {
  const scope = kanban.activeScope
  if (scope === 'all') return 'All Work'
  if (scope === 'live') return 'Live & Blocked'
  if (scope === 'triage') return 'Triage Queue'
  if (scope === 'workstreams') return pluralName.value
  const ws = activeWorkstream.value
  return ws ? `${ws.tag} · ${ws.name}` : scope
})

const triggerIcon = computed(() => {
  const scope = kanban.activeScope
  if (scope === 'live') return 'i-lucide-activity'
  if (scope === 'triage') return 'i-lucide-inbox'
  if (scope === 'workstreams') return 'i-lucide-folder-kanban'
  return 'i-lucide-layers'
})

const boardCardCount = computed(
  () => kanban.allCards.filter((c) => c.status !== TRIAGE_STATUS).length
)

function selectScope(scope: KanbanScope): void {
  open.value = false
  kanban.setActiveScope(scope)
}

function workstreamProgress(tag: string): { done: number; total: number } {
  const cards = kanban.cardsByWorkstream[tag] ?? []
  let done = 0
  for (const c of cards) {
    if (c.status === DONE_STATUS) done++
  }
  return { done, total: cards.length }
}

const deckItem = (item: CommandPaletteItem): ScopeDeckItem => item as ScopeDeckItem

const viewItems = computed<ScopeDeckItem[]>(() => {
  const items: ScopeDeckItem[] = [
    {
      id: 'scope:all',
      kind: 'view',
      label: 'All Work',
      icon: 'i-lucide-layers',
      number: 1,
      active: kanban.activeScope === 'all',
      badge: String(boardCardCount.value),
      badgeColor: 'neutral',
      keywords: 'all work board overview everything',
      action: () => selectScope('all'),
      onSelect: () => selectScope('all')
    },
    {
      id: 'scope:live',
      kind: 'view',
      label: 'Live & Blocked',
      icon: 'i-lucide-activity',
      number: 2,
      active: kanban.activeScope === 'live',
      badge: String(kanban.liveCards.length),
      badgeColor: kanban.liveCards.length > 0 ? 'primary' : 'neutral',
      keywords: 'live blocked active running worktree attention',
      action: () => selectScope('live'),
      onSelect: () => selectScope('live')
    }
  ]

  if (showTriage.value || kanban.triageCards.length > 0) {
    items.push({
      id: 'scope:triage',
      kind: 'view',
      label: 'Triage Queue',
      icon: 'i-lucide-inbox',
      number: 3,
      active: kanban.activeScope === 'triage',
      badge: String(kanban.triageCards.length),
      badgeColor: kanban.triageCards.length > 0 ? 'warning' : 'neutral',
      keywords: 'triage queue inbox bugs suggestions verify',
      action: () => selectScope('triage'),
      onSelect: () => selectScope('triage')
    })
  }

  if (props.workstreamsEnabled) {
    items.push({
      id: 'scope:workstreams',
      kind: 'view',
      label: pluralName.value,
      icon: 'i-lucide-folder-kanban',
      number: 4,
      active: kanban.activeScope === 'workstreams',
      badge: String(kanban.workstreams.length),
      badgeColor: 'neutral',
      keywords: `workstreams streams manager overview ${pluralName.value.toLowerCase()}`,
      action: () => selectScope('workstreams'),
      onSelect: () => selectScope('workstreams')
    })
  }

  return items
})

const workstreamItems = computed<ScopeDeckItem[]>(() => {
  if (!props.workstreamsEnabled) return []
  return kanban.workstreams.map((ws, idx) => {
    const progress = workstreamProgress(ws.tag)
    const num = idx < 5 ? 5 + idx : undefined
    const run = (): void => selectScope(ws.tag)
    return {
      id: `ws:${ws.tag}`,
      kind: 'workstream',
      label: `${ws.tag} · ${ws.name}`,
      suffix: ws.ticketKey || ws.spec || undefined,
      wsColor: ws.color ?? '',
      number: num,
      active: kanban.activeScope === ws.tag,
      done: progress.done,
      total: progress.total,
      hasDrift: Boolean(ws.ticket?.hasDrift),
      keywords: [
        ws.tag,
        ws.name,
        ws.description,
        ws.spec,
        ws.ticketKey,
        ws.ticket?.key,
        ws.integrationBranch
      ]
        .filter(Boolean)
        .join(' '),
      action: run,
      onSelect: run
    }
  })
})

const actionItems = computed<ScopeDeckItem[]>(() => {
  const items: ScopeDeckItem[] = []
  if (props.workstreamsEnabled) {
    const createWs = (): void => {
      open.value = false
      kanban.requestNewWorkstream()
    }
    items.push({
      id: 'action:new-workstream',
      kind: 'action',
      label: `New ${singularLower.value}…`,
      icon: 'i-lucide-plus',
      keywords: `new create add workstream ${singularLower.value}`,
      action: createWs,
      onSelect: createWs
    })
    if (trackersEnabled.value) {
      const importTicket = (): void => {
        open.value = false
        kanban.requestImportTicketModal()
      }
      items.push({
        id: 'action:import-ticket',
        kind: 'action',
        label: 'Import external ticket…',
        icon: 'i-lucide-download',
        keywords: 'import bind external ticket jira github linear',
        action: importTicket,
        onSelect: importTicket
      })
    }
  }
  return items
})

const groups = computed<CommandPaletteGroup[]>(() => {
  const result: CommandPaletteGroup[] = [{ id: 'views', label: 'Views', items: viewItems.value }]
  if (workstreamItems.value.length > 0) {
    result.push({ id: 'workstreams', label: pluralName.value, items: workstreamItems.value })
  }
  if (actionItems.value.length > 0) {
    result.push({ id: 'actions', label: 'Actions', items: actionItems.value })
  }
  return result
})

const numberedItems = computed<ScopeDeckItem[]>(() => [
  ...viewItems.value,
  ...workstreamItems.value
])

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
