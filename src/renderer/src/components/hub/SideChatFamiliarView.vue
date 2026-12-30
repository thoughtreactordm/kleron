<template>
  <!-- Familiar thread inside HubSideChat: hosts the Familiar's conversation without hijacking the
       center Hub thread. -->
  <div class="flex h-full min-h-0 flex-col">
    <header class="flex shrink-0 items-center gap-2 border-b border-default px-3 py-2">
      <FamiliarAvatar
        v-if="familiar"
        :look="squadLook(familiar)"
        :expression="expression"
        :size="28"
        :badge="false"
        :seed="familiar.id"
      />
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
          @click="sideChat.close()"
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
import {
  familiarToneTextClass,
  presentFamiliarStatus
} from '@renderer/composables/presentFamiliarStatus'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { useFamiliarControls } from '@renderer/composables/useFamiliarControls'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  familiarId: string
  threadId?: string | null
}>()

const sideChat = useHubSideChat()
const threads = useSquadThreads()
const squadStatus = useSquadStatusStore()
squadStatus.ensureLoaded()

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
const statusToneClass = computed(() => familiarToneTextClass(presented.value.tone))

const controls = useFamiliarControls(
  () => familiar.value ?? fallbackEntry.value,
  () => status.value,
  () => false
)

provideChatEmbed({
  embedded: true,
  popover: true,
  hideFamiliarAvatars: true,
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
