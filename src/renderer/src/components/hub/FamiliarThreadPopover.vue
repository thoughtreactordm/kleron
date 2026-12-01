<template>
  <!-- A Familiar's thread over your space (WS37-10, spec-familiar-squad U13,
       U21; mock `scripts/mocks/squad2` tab E). The header is the peek's: who,
       how it is, and its outcome, with Pause, Domain file and the way to the
       thread in the Hub. Below it is the thread itself: the same Chat the Hub
       shows, so its messages, job lines and composer (steering included) are
       the thread's own. -->
  <div class="flex h-[34rem] w-[26rem] flex-col overflow-hidden">
    <header class="flex items-center gap-2.5 border-b border-default px-3 py-2">
      <FamiliarAvatar
        :look="squadLook(familiar)"
        :expression="expression"
        :size="30"
        :badge="false"
      />
      <div class="min-w-0 flex-1">
        <div class="flex min-w-0 items-center gap-2">
          <h2 class="type-item-title truncate text-highlighted">{{ familiar.name }}</h2>
          <UBadge
            :label="controls.badge.value.label"
            :color="controls.badge.value.color"
            variant="soft"
            size="sm"
            class="shrink-0"
          />
        </div>
        <p class="type-micro truncate text-muted">{{ familiar.outcome }}</p>
      </div>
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
    </header>

    <div class="min-h-0 flex-1">
      <Chat :conversation-id="threadId" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { SquadFamiliarStatus, SquadRosterEntry } from '@shared/familiar/squadThread'
import Chat from '@renderer/components/panels/chat/Chat.vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { useFamiliarControls, type FamiliarAction } from '@renderer/composables/useFamiliarControls'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'

const props = defineProps<{
  familiar: SquadRosterEntry
  status: SquadFamiliarStatus | undefined
  expression: FamiliarExpression
  /** Its latest job just finished (the tile's happy face). */
  done: boolean
  threadId: string
}>()
const emit = defineEmits<{ close: [] }>()

// The Hub's streamlined chat chrome, with this header in place of the thread's.
provideChatEmbed({ embedded: true, popover: true })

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
