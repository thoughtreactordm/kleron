<template>
  <!-- A Familiar's thread over your space (WS37-10, spec-familiar-squad U13,
       U21; mock `scripts/mocks/squad2` tab E). The header is the peek's: who,
       how it is, and its outcome, with Pause, Domain file and the way to the
       thread in the Hub. Below it is the thread itself: the same Chat the Hub
       shows, so its messages, job lines and composer (steering included) are
       the thread's own. -->
  <div
    class="relative flex max-h-[calc(100vh-4rem)] max-w-[calc(100vw-6rem)] flex-col overflow-hidden"
    :class="resizing && 'select-none'"
    :style="panelStyle"
  >
    <!-- Resize handles on the free edges (top, free horizontal side, and their corner). -->
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize familiar thread height"
      title="Drag to resize · double-click to reset"
      class="group/resize absolute inset-x-3 top-0 z-20 h-1.5 cursor-ns-resize"
      @pointerdown="startResize('top', $event)"
      @dblclick="resetSize"
    >
      <div
        class="mx-auto mt-0.5 h-0.5 w-10 rounded-full bg-primary/0 transition-colors group-hover/resize:bg-primary/50"
      />
    </div>
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize familiar thread width"
      title="Drag to resize · double-click to reset"
      class="group/resize absolute inset-y-3 z-20 flex w-1.5 cursor-ew-resize items-center"
      :class="horizontalEdge === 'left' ? 'left-0' : 'right-0'"
      @pointerdown="startResize(horizontalEdge, $event)"
      @dblclick="resetSize"
    >
      <div
        class="h-10 w-0.5 rounded-full bg-primary/0 transition-colors group-hover/resize:bg-primary/50"
        :class="horizontalEdge === 'left' ? 'ms-0.5' : 'me-0.5 ms-auto'"
      />
    </div>
    <div
      role="separator"
      aria-label="Resize familiar thread"
      title="Drag to resize · double-click to reset"
      class="group/resize absolute top-0 z-20 size-3"
      :class="
        horizontalEdge === 'left' ? 'left-0 cursor-nwse-resize' : 'right-0 cursor-nesw-resize'
      "
      @pointerdown="startResize(cornerEdge, $event)"
      @dblclick="resetSize"
    >
      <div
        class="size-2 rounded-sm border-t-2 border-primary/0 transition-colors group-hover/resize:border-primary/60"
        :class="
          horizontalEdge === 'left'
            ? 'mt-0.5 ms-0.5 border-l-2'
            : 'mt-0.5 me-0.5 ms-auto border-r-2'
        "
      />
    </div>

    <div class="flex shrink-0 items-center justify-between gap-2 border-b border-default px-2.5">
      <UTabs
        v-model="activeTab"
        :items="TAB_ITEMS"
        :content="false"
        variant="link"
        color="primary"
        size="xs"
        aria-label="Familiar view"
        class="min-w-0"
        :ui="{ list: 'border-b-0', trigger: 'px-2 py-1.5 gap-1' }"
        data-familiar-view-tabs
      />
      <div class="flex shrink-0 items-center gap-0.5 py-1">
        <UTooltip
          v-for="action in actions"
          :key="action.label"
          :text="action.label"
        >
          <UButton
            :icon="action.icon"
            :aria-label="action.label"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="action.run"
          />
        </UTooltip>
      </div>
    </div>

    <header class="flex items-center gap-2 border-b border-default px-3 py-1.5">
      <FamiliarAvatar
        v-if="activeTab === 'library'"
        :look="squadLook(familiar)"
        :expression="expression"
        :size="24"
        :seed="familiar.id"
      />
      <h2 class="type-item-title shrink-0 text-highlighted">{{ familiar.name }}</h2>
      <UBadge
        :label="controls.badge.value.label"
        :color="controls.badge.value.color"
        variant="soft"
        size="xs"
        class="shrink-0"
      />
      <p class="type-micro min-w-0 flex-1 truncate text-muted">{{ familiar.outcome }}</p>
    </header>

    <div class="min-h-0 flex-1">
      <FamiliarLibraryView
        v-if="activeTab === 'library'"
        :familiar="familiar"
        @close-popover="emit('close')"
        @ask-update="activeTab = 'chat'"
      />
      <Chat
        v-else
        :conversation-id="threadId"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import type { SquadFamiliarStatus, SquadRosterEntry } from '@shared/familiar/squadThread'
import FamiliarLibraryView from '@renderer/components/chat/squad/FamiliarLibraryView.vue'
import Chat from '@renderer/components/panels/chat/Chat.vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { useFamiliarControls, type FamiliarAction } from '@renderer/composables/useFamiliarControls'
import { usePopoverResize, type PopoverResizeEdge } from '@renderer/composables/usePopoverResize'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'

const props = defineProps<{
  familiar: SquadRosterEntry
  status: SquadFamiliarStatus | undefined
  expression: FamiliarExpression
  /** Its latest job just finished (the tile's happy face). */
  done: boolean
  threadId: string
  /** Which side of the trigger the popover opened on, so free edges resize cleanly. */
  side?: 'top' | 'right' | 'left'
}>()
const emit = defineEmits<{ close: [] }>()

const TAB_ITEMS: TabsItem[] = [
  { label: 'Chat', value: 'chat', icon: 'i-lucide-message-square' },
  { label: 'Library', value: 'library', icon: 'i-lucide-book-marked' }
]
const activeTab = ref<'chat' | 'library'>('chat')
watch(
  () => props.familiar.id,
  () => {
    activeTab.value = 'chat'
  }
)

const {
  resizing,
  style: panelStyle,
  startResize,
  resetSize
} = usePopoverResize({
  storageKey: 'kleron:familiar-thread-popover-size',
  defaultSize: { width: 560, height: 680 },
  minSize: { width: 360, height: 360 }
})

const horizontalEdge = computed<'left' | 'right'>(() => (props.side === 'left' ? 'left' : 'right'))
const cornerEdge = computed<PopoverResizeEdge>(() =>
  horizontalEdge.value === 'left' ? 'top-left' : 'top-right'
)

// The Hub's streamlined chat chrome, with this header in place of the thread's
// and per-message Familiar avatars hidden so the perched composer companion is
// the single focal point inside the popover.
provideChatEmbed({
  embedded: true,
  popover: true,
  hideFamiliarAvatars: true,
  familiarExpression: computed(() => props.expression)
})

const threads = useSquadThreads()
const controls = useFamiliarControls(
  () => props.familiar,
  () => props.status,
  () => props.done
)

const actions = computed((): FamiliarAction[] => [
  ...(controls.pause.value ? [controls.pause.value] : []),
  controls.domainFile.value,
  controls.settings.value,
  {
    label: 'Open thread in the Hub',
    icon: 'i-lucide-maximize-2',
    run: async () => {
      emit('close')
      // openThread reports its own failures.
      await threads.openThread(props.familiar.id)
    }
  }
])
</script>
