<template>
  <DockviewProviders>
    <!-- Full size down to the row: dockview-vue's part fills the tab, so the
         row's own items-center is what centres the label across the strip.
         Both axes, so it holds on vertical rails (writing-mode vertical-rl). -->
    <div
      class="size-full"
      :data-chat-group-tint="groupTabColor?.semantic ?? undefined"
      @contextmenu.capture="refreshContextKey"
    >
      <UContextMenu
        :items="contextItems"
        class="select-none group/tab"
      >
        <div class="flex items-center size-full">
          <div class="panel-tab-label flex items-center gap-2 min-w-0">
            <span
              v-if="groupTabEmoji"
              class="panel-tab-icon panel-tab-emoji size-3.5 shrink-0 inline-flex items-center justify-center text-xs leading-none"
              aria-hidden="true"
              data-panel-tab-emoji
            >
              {{ groupTabEmoji }}
            </span>
            <UIcon
              v-else-if="icon"
              :name="icon"
              class="panel-tab-icon size-3.5 shrink-0 transition-colors duration-120"
            />
            <UTooltip
              v-if="tabStatusMeta"
              :text="tabStatusMeta.label"
            >
              <span
                class="relative flex size-1.5 shrink-0"
                :aria-label="tabStatusMeta.label"
                role="status"
              >
                <span
                  v-if="tabStatus === 'permission'"
                  class="absolute inline-flex size-full rounded-full bg-warning opacity-75 animate-ping"
                />
                <span
                  class="relative inline-flex size-1.5 rounded-full"
                  :class="tabStatusMeta.dot"
                />
              </span>
            </UTooltip>
            <!-- Capped so a long chat title can't stretch the tab across the strip. -->
            <UTooltip
              :text="title"
              :disabled="title.length <= TAB_TITLE_FITS"
            >
              <span class="truncate max-w-48 text-inherit">{{ title }}</span>
            </UTooltip>
            <UBadge
              v-if="widgetDevBadge"
              :label="widgetDevBadge"
              color="info"
              variant="subtle"
              size="xs"
            />
          </div>
          <!-- Hover-only and out of flow: anchored to the `.dv-tab` (the nearest
               positioned box) over its end padding, masking whatever it covers.
               Placement and the fade live in PanelHost's tab chrome. -->
          <div
            v-if="closeable"
            class="panel-tab-close"
          >
            <IconButton
              label="Close tab"
              icon="i-tabler-x"
              size="xs"
              variant="ghost"
              color="neutral"
              :ui="{
                base: 'p-0.5 text-muted hover:text-highlighted hover:bg-transparent active:bg-transparent focus-visible:bg-transparent',
                leadingIcon: 'size-3'
              }"
              @click.stop="close"
              @mousedown.stop
            />
          </div>
        </div>
      </UContextMenu>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import { computed, ref, onUnmounted } from 'vue'
import type { DockviewApi, DockviewPanelApi } from 'dockview-core'
import { PANEL_METADATA } from '@shared/panels'
import { panelKind, parsePanelId } from '@shared/panelId'
import type { EdgeGroupPosition } from 'dockview-core'
import { useLayoutStore } from '@renderer/stores/layout'
import { storeToRefs } from 'pinia'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWidgetStore } from '@renderer/stores/widgets'
import { confirmLeaveChat } from '@renderer/composables/useLeaveChatGate'
import { DEFAULT_CHAT_GROUP_ICON, chatGroupColorMeta } from '@renderer/utils/chatGroupPresentation'
import DockviewProviders from '../panels/DockviewProviders.vue'
import type { ContextMenuItem } from '@nuxt/ui'

const props = defineProps<{
  params: {
    api: DockviewPanelApi
    params: Record<string, unknown>
    containerApi: DockviewApi
  }
}>()

const layout = useLayoutStore()
const { autoHideEdges } = storeToRefs(layout)
const chatStore = useChatStore()
const settingsStore = useSettingsStore()

const panelId = computed(() => props.params?.api?.id ?? '')
const metaId = computed(() => panelKind(panelId.value))

// ── Conversation status chrome (WS17-5) ────────────────────────────────
// A chat panel's tab surfaces its own thread's state (streaming / waiting on
// permission / parked) keyed by conversation id, so every tab in a grid reads
// true independently rather than mirroring the focused conversation.
const chatConvId = computed(() => convOfPanel(panelId.value))
const tabStatus = computed(() =>
  chatConvId.value ? chatStore.tabStatusFor(chatConvId.value) : 'idle'
)
const TAB_STATUS_META = {
  permission: { label: 'Waiting for your response', dot: 'bg-warning' },
  streaming: { label: 'Streaming', dot: 'bg-primary animate-pulse' },
  waiting: { label: 'Waiting on background tasks', dot: 'bg-info' }
} as const
const tabStatusMeta = computed(() =>
  tabStatus.value === 'idle' ? null : TAB_STATUS_META[tabStatus.value]
)
const meta = computed(() => PANEL_METADATA[metaId.value])
// Close/move/pin/pop-out availability is capability policy for this panel's
// current layout role + mode — not a static `panelId === 'chat'` check.
const caps = computed(() => layout.capabilitiesFor(panelId.value))
// Widget panels share one generic `widget` kind; the icon is the widget's own.
const widgetStore = useWidgetStore()
const widgetId = computed(() => parsePanelId(panelId.value).widgetId)
const chatGroup = computed(() => {
  if (!settingsStore.get('chat.showGroupIconOnTabs')) return null
  return chatConvId.value ? chatStore.groupForConversation(chatConvId.value) : null
})
const groupTabColor = computed(() =>
  chatGroup.value ? chatGroupColorMeta(chatGroup.value.color) : null
)
const groupTabEmoji = computed(() =>
  chatGroup.value?.iconKind === 'emoji' && chatGroup.value.iconValue
    ? chatGroup.value.iconValue
    : null
)
const icon = computed(() => {
  if (chatGroup.value) {
    if (groupTabEmoji.value) return null
    return chatGroup.value.iconValue || DEFAULT_CHAT_GROUP_ICON
  }
  return (widgetId.value && widgetStore.widgets[widgetId.value]?.manifest.icon) || meta.value?.icon
})
const widgetDevBadge = computed(() => {
  const link = widgetId.value ? widgetStore.widgets[widgetId.value]?.devLink : undefined
  if (!link) return null
  return link.mode === 'vite' ? 'HMR' : 'DEV'
})
const isSuffixed = computed(() => panelId.value !== metaId.value)

// dockview-core's setTitle() mutates cached params but does NOT re-render a
// custom Vue tab component (only the built-in default tab listens). Track the
// title reactively via onDidTitleChange so dynamic titles (e.g. per-file media
// tabs) surface instead of the static PANEL_METADATA title.
const liveTitle = ref(props.params?.api?.title)
const titleSub = props.params?.api?.onDidTitleChange?.((e) => {
  liveTitle.value = e.title
})
onUnmounted(() => titleSub?.dispose())

const title = computed(() =>
  isSuffixed.value
    ? (liveTitle.value ?? meta.value?.title ?? 'Panel')
    : (meta.value?.title ?? liveTitle.value ?? 'Panel')
)
/** About how many characters fit in the `max-w-48` title before it truncates. */
const TAB_TITLE_FITS = 28
const closeable = computed(() => caps.value.closable)

const contextKey = ref(0)
function refreshContextKey(): void {
  contextKey.value++
}

const contextItems = computed<ContextMenuItem[][]>(() => {
  void contextKey.value
  const api = props.params?.containerApi
  const panelApi = props.params?.api
  if (!api || !panelApi) return []

  const c = caps.value
  const isEdge = panelApi.group?.api?.location?.type === 'edge'

  const groups: ContextMenuItem[][] = []

  const closeGroup: ContextMenuItem[] = []
  if (c.closable) {
    closeGroup.push({ label: 'Close', icon: 'i-tabler-x', onSelect: close })
  }
  closeGroup.push({
    label: 'Close Others',
    icon: 'i-tabler-minus',
    onSelect: async () => {
      const group = panelApi.group
      for (const p of [...group.panels]) {
        if (p.id === panelApi.id) continue
        if (!(await confirmLeaveChat(convOfPanel(p.id)))) continue
        api.removePanel(p)
      }
    }
  })
  if (closeGroup.length) groups.push(closeGroup)

  if (c.movable) {
    groups.push([
      {
        label: 'Move Right',
        icon: 'i-tabler-arrow-right',
        onSelect: () => panelApi.moveTo({ group: panelApi.group, position: 'right' })
      },
      {
        label: 'Move Below',
        icon: 'i-tabler-arrow-down',
        onSelect: () => panelApi.moveTo({ group: panelApi.group, position: 'bottom' })
      }
    ])
  }

  if (c.pinnable) {
    if (isEdge) {
      const edgePos = (
        panelApi.group?.api?.location as { type: 'edge'; position: EdgeGroupPosition }
      )?.position
      const isAutoHide = edgePos ? autoHideEdges.value.has(edgePos) : false
      groups.push([
        {
          label: isAutoHide ? 'Auto-hide (On)' : 'Auto-hide (Off)',
          icon: isAutoHide ? 'i-tabler-eye-off' : 'i-tabler-eye',
          onSelect: () => {
            if (edgePos) layout.toggleEdgeAutoHide(edgePos)
          }
        },
        {
          label: 'Unpin from Sidebar',
          icon: 'i-tabler-pin-off',
          onSelect: () => layout.unpinFromEdge(panelId.value)
        }
      ])
    } else {
      groups.push([
        {
          label: 'Pin Left',
          icon: 'i-tabler-layout-sidebar',
          onSelect: () => layout.pinToEdge(panelId.value, 'left')
        },
        {
          label: 'Pin Right',
          icon: 'i-tabler-layout-sidebar-right',
          onSelect: () => layout.pinToEdge(panelId.value, 'right')
        },
        {
          label: 'Pin Bottom',
          icon: 'i-tabler-layout-bottombar',
          onSelect: () => layout.pinToEdge(panelId.value, 'bottom')
        }
      ])
    }
  }

  const isMaximized = api.hasMaximizedGroup()
  groups.push([
    {
      label: isMaximized ? 'Restore' : 'Maximize',
      icon: isMaximized ? 'i-tabler-arrows-minimize' : 'i-tabler-arrows-maximize',
      onSelect: () => {
        if (isMaximized) api.exitMaximizedGroup()
        else {
          const panel = api.getPanel(panelId.value)
          if (panel) api.maximizeGroup(panel)
        }
      }
    }
  ])

  if (c.poppable) {
    groups.push([
      {
        label: 'Pop Out',
        icon: 'i-tabler-external-link',
        onSelect: () => layout.popOutPanel(panelId.value)
      }
    ])
  }

  return groups
})

/** The conversation a chat panel shows, or null for any other panel. */
function convOfPanel(id: string): string | null {
  return panelKind(id) === 'chat' ? (parsePanelId(id).conversationId ?? null) : null
}

async function close(): Promise<void> {
  // Closing a chat with unapplied worktree changes prompts first (WS24-13).
  if (!(await confirmLeaveChat(chatConvId.value))) return
  props.params.api.close()
}
</script>
