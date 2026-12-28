<template>
  <!-- A Familiar's run shows the Familiar's face, with the agent it runs on as
       the corner badge (like the Google G in the model picker). Every other run
       shows the agent's icon. -->
  <VendorBadgeIcon
    v-if="look"
    :badge="icon"
    badge-class="translate-x-1/4 translate-y-1/4"
    :style="box"
  >
    <FamiliarAvatar
      :look="look"
      expression="idle"
      :size="size"
    />
  </VendorBadgeIcon>
  <!-- The same box, so titles line up whichever icon a row has. -->
  <span
    v-else
    class="inline-flex items-center justify-center"
    :style="box"
  >
    <UIcon
      :name="icon"
      class="size-4 text-muted"
    />
  </span>
</template>

<script setup lang="ts">
import { computed, watchEffect } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { squadLook } from '@renderer/composables/useSquadCard'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import VendorBadgeIcon from '@renderer/components/shared/VendorBadgeIcon.vue'

const props = withDefaults(
  defineProps<{
    conversationId: string
    agentIcon?: string
    /** The avatar's size in px; a plain agent icon stays 16px, centred in the same box. */
    size?: number
  }>(),
  { agentIcon: undefined, size: 20 }
)

const box = computed(() => ({ width: `${props.size}px`, height: `${props.size}px` }))

const chat = useChatStore()
const squad = useSquadStatusStore()

const icon = computed(() => props.agentIcon || 'i-tabler-robot')

/** The Familiar whose job or thread this chat is, from the chat's origin. */
const familiarId = computed(() => {
  const o = chat.summaryOf(props.conversationId)?.origin
  return o?.kind === 'squad-job' || o?.kind === 'squad' ? o.familiar : null
})

// Only a Familiar's run reads the squad list; everyone else never loads it.
watchEffect(() => {
  if (familiarId.value) squad.ensureLoaded()
})

const look = computed(() => {
  const f = familiarId.value && squad.list?.familiars.find((x) => x.id === familiarId.value)
  return f ? squadLook(f) : null
})
</script>
