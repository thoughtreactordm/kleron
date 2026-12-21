<template>
  <span
    ref="rootEl"
    class="inline-flex items-center"
  >
    <UDropdownMenu
      v-if="overflowCount > 0"
      v-model:open="open"
      :items="menuItems"
      :modal="false"
      size="sm"
      :content="{
        align: 'end',
        side: isVertical ? 'right' : 'bottom',
        sideOffset: 4
      }"
      :ui="{
        content: 'w-60 max-h-[min(50vh,24rem)] overflow-y-auto'
      }"
    >
      <UButton
        size="xs"
        variant="ghost"
        color="secondary"
        :icon="isVertical ? 'i-tabler-chevron-down' : undefined"
        :trailing-icon="isVertical ? undefined : 'i-tabler-chevron-down'"
        :label="String(overflowCount)"
        :aria-label="`Show all ${panels.length} tabs (${overflowCount} hidden)`"
        class="tabular-nums"
        :class="isVertical ? 'flex-col gap-0.5 px-1 py-1' : 'px-1.5'"
      />

      <template #item-leading="{ item: raw }">
        <span class="flex items-center gap-1.5 shrink-0">
          <span
            class="size-1.5 rounded-full shrink-0"
            :class="overflowItem(raw).active ? 'bg-primary' : 'bg-transparent'"
            aria-hidden="true"
          />
          <span
            v-if="overflowItem(raw).panelEmoji"
            class="size-3.5 shrink-0 inline-flex items-center justify-center text-xs leading-none"
            aria-hidden="true"
            data-overflow-tab-emoji
          >
            {{ overflowItem(raw).panelEmoji }}
          </span>
          <UIcon
            v-else
            :name="overflowItem(raw).panelIcon"
            class="size-3.5 shrink-0"
            :class="
              overflowItem(raw).panelIconColorClass ??
              (overflowItem(raw).active ? 'text-primary' : 'text-muted')
            "
          />
        </span>
      </template>

      <template #item-label="{ item: raw }">
        <span
          class="truncate"
          :class="overflowItem(raw).active ? 'text-highlighted font-medium' : ''"
        >
          {{ overflowItem(raw).label }}
        </span>
      </template>

      <template #item-trailing="{ item: raw }">
        <TabCloseGlyph
          v-if="overflowItem(raw).closable"
          title="Close tab"
          @pointerdown.stop
          @pointerup.stop
          @close="closePanel(overflowItem(raw).panelId)"
        />
      </template>
    </UDropdownMenu>
  </span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { PANEL_METADATA } from '@shared/panels'
import { panelKind, parsePanelId } from '@shared/panelId'
import { useLayoutStore } from '@renderer/stores/layout'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWidgetStore } from '@renderer/stores/widgets'
import { confirmLeaveChat } from '@renderer/composables/useLeaveChatGate'
import { DEFAULT_CHAT_GROUP_ICON, chatGroupColorMeta } from '@renderer/utils/chatGroupPresentation'
import TabCloseGlyph from '../panels/_shared/TabCloseGlyph.vue'

export interface OverflowPanelLike {
  id: string
  api: {
    id?: string
    title?: string
    isActive?: boolean
    setActive: () => void
    close: () => void
    onDidTitleChange?: (cb: () => void) => { dispose(): void }
  }
}

export interface OverflowGroupLike {
  id: string
  panels?: OverflowPanelLike[]
  activePanel?: OverflowPanelLike
  api?: {
    onDidActivePanelChange?: (cb: () => void) => { dispose(): void }
  }
}

export interface OverflowContainerApiLike {
  groups?: OverflowGroupLike[]
  onDidLayoutChange?: (cb: () => void) => { dispose(): void }
  onDidAddPanel?: (cb: () => void) => { dispose(): void }
  onDidRemovePanel?: (cb: () => void) => { dispose(): void }
  onDidMovePanel?: (cb: () => void) => { dispose(): void }
}

interface OverflowMenuItem extends DropdownMenuItem {
  panelId: string
  panelIcon: string
  panelEmoji: string | null
  panelIconColorClass: string | null
  active: boolean
  closable: boolean
}

const props = defineProps<{
  containerApi: OverflowContainerApiLike
  group: OverflowGroupLike
  activePanel?: OverflowPanelLike
}>()

const layout = useLayoutStore()
const chatStore = useChatStore()
const settingsStore = useSettingsStore()
const widgetStore = useWidgetStore()

const rootEl = ref<HTMLElement | null>(null)
const open = ref(false)
const overflowCount = ref(0)
const isVertical = ref(false)
const revision = ref(0)

let tabsContainerEl: HTMLElement | null = null
let resizeObserver: ResizeObserver | null = null
let mutationObserver: MutationObserver | null = null
let rafId: number | null = null
const disposables: Array<{ dispose(): void }> = []

function resolveGroup(): OverflowGroupLike | undefined {
  return props.containerApi?.groups?.find((g) => g.id === props.group.id) ?? props.group
}

const panels = computed<OverflowPanelLike[]>(() => {
  void revision.value
  return resolveGroup()?.panels ?? []
})

const activePanelId = computed<string | null>(() => {
  void revision.value
  const group = resolveGroup()
  return group?.activePanel?.id ?? props.activePanel?.id ?? null
})

function panelIconFor(panelId: string): string {
  const kind = panelKind(panelId)
  const widgetId = parsePanelId(panelId).widgetId
  return (
    (widgetId && widgetStore.widgets[widgetId]?.manifest.icon) ||
    PANEL_METADATA[kind]?.icon ||
    'i-tabler-layout-navbar'
  )
}

function panelTitleFor(panel: OverflowPanelLike): string {
  const kind = panelKind(panel.id)
  const meta = PANEL_METADATA[kind]
  const isSuffixed = panel.id !== kind
  return isSuffixed
    ? (panel.api.title ?? meta?.title ?? 'Panel')
    : (meta?.title ?? panel.api.title ?? 'Panel')
}

function convOfPanel(id: string): string | null {
  return panelKind(id) === 'chat' ? (parsePanelId(id).conversationId ?? null) : null
}

function overflowItem(item: DropdownMenuItem): OverflowMenuItem {
  return item as OverflowMenuItem
}

function panelBadgeFor(panelId: string): {
  icon: string
  emoji: string | null
  colorClass: string | null
} {
  const convId = convOfPanel(panelId)
  if (convId && settingsStore.get('chat.showGroupIconOnTabs')) {
    const group = chatStore.groupForConversation(convId)
    if (group) {
      const colorMeta = chatGroupColorMeta(group.color)
      if (group.iconKind === 'emoji' && group.iconValue) {
        return { icon: '', emoji: group.iconValue, colorClass: null }
      }
      return {
        icon: group.iconValue || DEFAULT_CHAT_GROUP_ICON,
        emoji: null,
        colorClass: colorMeta?.textClass ?? null
      }
    }
  }
  return { icon: panelIconFor(panelId), emoji: null, colorClass: null }
}

const menuItems = computed<OverflowMenuItem[][]>(() => {
  const activeId = activePanelId.value
  return [
    panels.value.map((panel) => {
      const badge = panelBadgeFor(panel.id)
      return {
        panelId: panel.id,
        label: panelTitleFor(panel),
        panelIcon: badge.icon,
        panelEmoji: badge.emoji,
        panelIconColorClass: badge.colorClass,
        active: panel.id === activeId,
        closable: layout.capabilitiesFor(panel.id).closable,
        onSelect: () => activatePanel(panel)
      }
    })
  ]
})

function activatePanel(panel: OverflowPanelLike): void {
  panel.api.setActive()
  requestAnimationFrame(() => {
    const activeTab = tabsContainerEl?.querySelector<HTMLElement>('.dv-tab.dv-active-tab')
    activeTab?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    measureOverflow()
  })
}

async function closePanel(panelId: string): Promise<void> {
  const panel = panels.value.find((p) => p.id === panelId)
  if (!panel) return
  if (!(await confirmLeaveChat(convOfPanel(panel.id)))) return
  panel.api.close()
  revision.value++
  scheduleMeasure()
}

function measureOverflow(): void {
  const el = tabsContainerEl
  if (!el) {
    overflowCount.value = 0
    return
  }

  const vertical = el.classList.contains('dv-tabs-container-vertical')
  isVertical.value = vertical

  const parentRect = el.getBoundingClientRect()
  if (parentRect.width === 0 && parentRect.height === 0) {
    overflowCount.value = 0
    return
  }

  let hidden = 0
  const tabEls = el.querySelectorAll<HTMLElement>(':scope > .dv-tab')
  for (const tabEl of tabEls) {
    const rect = tabEl.getBoundingClientRect()
    const clipped = vertical
      ? rect.top < parentRect.top - 1 || rect.bottom > parentRect.bottom + 1
      : rect.left < parentRect.left - 1 || rect.right > parentRect.right + 1
    if (clipped) hidden++
  }

  overflowCount.value = hidden
  if (hidden === 0 && open.value) {
    open.value = false
  }
}

function scheduleMeasure(): void {
  if (rafId !== null) return
  rafId = requestAnimationFrame(() => {
    rafId = null
    measureOverflow()
  })
}

function bumpAndMeasure(): void {
  revision.value++
  scheduleMeasure()
}

function onTabsScroll(): void {
  scheduleMeasure()
}

watch(open, (isOpen) => {
  if (isOpen) {
    revision.value++
  }
})

onMounted(() => {
  const headerEl = rootEl.value?.closest('.dv-tabs-and-actions-container')
  tabsContainerEl = headerEl?.querySelector<HTMLElement>('.dv-tabs-container') ?? null

  if (tabsContainerEl) {
    tabsContainerEl.addEventListener('scroll', onTabsScroll, { passive: true })

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleMeasure)
      resizeObserver.observe(tabsContainerEl)
      if (headerEl) resizeObserver.observe(headerEl)
    }

    if (typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(bumpAndMeasure)
      mutationObserver.observe(tabsContainerEl, { childList: true, subtree: false })
    }
  }

  const api = props.containerApi
  const group = resolveGroup()
  if (api?.onDidLayoutChange) disposables.push(api.onDidLayoutChange(bumpAndMeasure))
  if (api?.onDidAddPanel) disposables.push(api.onDidAddPanel(bumpAndMeasure))
  if (api?.onDidRemovePanel) disposables.push(api.onDidRemovePanel(bumpAndMeasure))
  if (api?.onDidMovePanel) disposables.push(api.onDidMovePanel(bumpAndMeasure))
  if (group?.api?.onDidActivePanelChange) {
    disposables.push(group.api.onDidActivePanelChange(bumpAndMeasure))
  }

  scheduleMeasure()
})

onBeforeUnmount(() => {
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  tabsContainerEl?.removeEventListener('scroll', onTabsScroll)
  resizeObserver?.disconnect()
  mutationObserver?.disconnect()
  for (const d of disposables) d.dispose()
  disposables.length = 0
})
</script>
