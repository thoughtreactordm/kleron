<template>
  <!-- Familiar thread inside HubSideChat (on the Hub) or a joined resizable PeekPopover (in a
       Space): hosts the Familiar's conversation without hijacking the center thread. -->
  <div
    class="relative flex min-h-0 flex-col bg-default"
    :class="
      embeddedPopover
        ? [
            'max-h-[calc(100vh-4rem)] max-w-[calc(100vw-6rem)] overflow-hidden rounded-xl',
            popoverResize?.resizing.value && 'select-none'
          ]
        : 'h-full'
    "
    :style="embeddedPopover ? popoverResize?.style.value : undefined"
    :data-familiar-mini-chat="embeddedPopover ? familiarId : undefined"
  >
    <PopoverResizeHandles
      v-if="embeddedPopover && popoverResize"
      :horizontal-edge="horizontalEdge"
      label="familiar thread"
      @resize-start="popoverResize.startResize"
      @reset="popoverResize.resetSize()"
    />
    <header class="flex shrink-0 items-center gap-2 border-b border-default px-3 py-2">
      <div
        v-if="familiar"
        class="relative shrink-0"
      >
        <FamiliarAvatar
          :look="squadLook(familiar)"
          :expression="expression"
          :size="28"
          :badge="false"
          :seed="familiar.id"
        />
        <span
          v-if="isLiveWorking"
          data-testid="sidechat-live-pulse"
          class="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-primary ring-2 ring-default animate-pulse"
          aria-hidden="true"
        />
      </div>
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5">
          <h2 class="type-item-title truncate text-highlighted">
            {{ familiar?.name ?? familiarId }}
          </h2>
          <UBadge
            v-if="familiar"
            :label="presented.badgeLabel"
            :color="presented.badgeColor"
            variant="soft"
            size="xs"
            class="shrink-0"
          />
        </div>
        <p
          class="truncate text-xs"
          :class="statusToneClass"
          data-sidechat-familiar-status
        >
          {{ presented.label }}
        </p>
      </div>
      <div class="flex shrink-0 items-center gap-0.5">
        <UTooltip
          v-if="familiar"
          :text="controls.domainFile.value.label"
        >
          <UButton
            :icon="controls.domainFile.value.icon"
            :aria-label="controls.domainFile.value.label"
            color="neutral"
            variant="ghost"
            size="xs"
            data-sidechat-domain-file
            @click="controls.domainFile.value.run"
          />
        </UTooltip>
        <UTooltip
          v-if="familiar && controls.pause.value"
          :text="controls.pause.value.label"
        >
          <UButton
            :icon="controls.pause.value.icon"
            :aria-label="controls.pause.value.label"
            color="neutral"
            variant="ghost"
            size="xs"
            data-sidechat-pause-toggle
            @click="controls.pause.value.run"
          />
        </UTooltip>
        <UButton
          icon="i-tabler-x"
          aria-label="Close side chat"
          color="neutral"
          variant="ghost"
          size="xs"
          data-sidechat-close
          @click="closeView"
        />
      </div>
    </header>

    <div class="min-h-0 flex-1">
      <Chat
        v-if="resolvedThreadId"
        :conversation-id="resolvedThreadId"
      />
      <div
        v-else
        class="flex flex-col gap-3 p-4"
        aria-busy="true"
        aria-label="Loading Familiar thread"
      >
        <USkeleton class="h-10 w-3/4 rounded-xl" />
        <USkeleton class="ms-auto h-8 w-1/2 rounded-xl" />
        <USkeleton class="h-16 w-4/5 rounded-xl" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import Chat from '@renderer/components/panels/chat/Chat.vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import PopoverResizeHandles from './PopoverResizeHandles.vue'
import {
  familiarToneTextClass,
  presentFamiliarStatus
} from '@renderer/composables/presentFamiliarStatus'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { useFamiliarControls } from '@renderer/composables/useFamiliarControls'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { usePopoverResize } from '@renderer/composables/usePopoverResize'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  familiarId: string
  threadId?: string | null
  /** Rendered inside the Space Strip's joined resizable popover instead of HubSideChat. */
  embeddedPopover?: boolean
  /** Which side of the trigger the embedded popover opened on, so free edges resize cleanly. */
  side?: 'top' | 'right' | 'left'
}>()

const emit = defineEmits<{ close: [] }>()

const sideChat = useHubSideChat()
const threads = useSquadThreads()
const squadStatus = useSquadStatusStore()
squadStatus.ensureLoaded()

const popoverResize = props.embeddedPopover
  ? usePopoverResize({
      storageKey: 'kleron:familiar-thread-popover-size',
      defaultSize: { width: 560, height: 680 },
      minSize: { width: 360, height: 360 }
    })
  : null
const horizontalEdge = computed<'left' | 'right'>(() => (props.side === 'left' ? 'left' : 'right'))

function closeView(): void {
  if (props.embeddedPopover) emit('close')
  else sideChat.close()
}

const fallbackEntry = computed<SquadRosterEntry>(() => ({
  id: props.familiarId,
  name: threads.nameOf(props.familiarId),
  avatar: { species: 'cat', color: 'slate' },
  outcome: '',
  on: true,
  agent: null
}))

const familiar = computed(() => threads.entry(props.familiarId) ?? null)
const status = computed(() => squadStatus.statusFor(props.familiarId))
const presented = computed(() =>
  presentFamiliarStatus({
    status: status.value,
    on: familiar.value?.on ?? true,
    allPaused: Boolean(squadStatus.summary?.paused),
    lastNote: familiar.value?.outcome ?? null
  })
)
const expression = computed<FamiliarExpression>(() => presented.value.expression)
const isLiveWorking = computed(
  () => Boolean(status.value?.job) || status.value?.state === 'working'
)
const statusToneClass = computed(() => familiarToneTextClass(presented.value.tone))

const controls = useFamiliarControls(
  () => familiar.value ?? fallbackEntry.value,
  () => status.value,
  () => false
)

provideChatEmbed({
  embedded: true,
  popover: true,
  hideFamiliarAvatars: false,
  familiarExpression: expression
})

const resolvedThreadId = ref<string | null>(props.threadId ?? null)
let resolveSeq = 0

watch(
  [() => props.familiarId, () => props.threadId],
  async ([id, explicit]) => {
    const seq = ++resolveSeq
    if (explicit) {
      resolvedThreadId.value = explicit
      return
    }
    resolvedThreadId.value = null
    try {
      const ensured = await threads.ensureThread(id)
      if (seq === resolveSeq) resolvedThreadId.value = ensured
    } catch (err) {
      if (seq === resolveSeq) {
        notifyError({ title: `Couldn't open ${threads.nameOf(id)}'s thread`, error: err })
      }
    }
  },
  { immediate: true }
)
</script>
