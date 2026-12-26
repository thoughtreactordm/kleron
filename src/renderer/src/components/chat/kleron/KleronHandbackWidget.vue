<template>
  <div class="flex items-center gap-1.5 px-1">
    <UIcon
      name="i-tabler-hand-stop"
      class="size-3.5 shrink-0"
      :class="open ? 'text-warning' : 'text-muted'"
    />
    <span class="type-supporting min-w-0 flex-1 truncate text-default">
      <template v-if="spec.askKind === 'post'">
        <span
          v-if="spec.subject"
          class="font-medium text-xs"
          >{{ spec.subject }}</span
        >
        {{ spec.subject ? 'waits' : 'Posting waits' }} for you: posting as you.
        {{ open ? 'The draft is in Needs you.' : '' }}
      </template>
      <template v-else-if="spec.askKind === 'delete'">
        Deleting {{ spec.subject ?? 'that' }} waits for you.
        {{ open ? "It's in Needs you." : '' }}
      </template>
      <template v-else-if="spec.askKind === 'spend'">
        Spending past the allowance waits for you{{ spec.subject ? `: ${spec.subject}` : '.' }}
      </template>
      <template v-else> Handed back to you{{ spec.subject ? `: ${spec.subject}` : '.' }} </template>
    </span>
    <UButton
      v-if="open"
      label="Needs you"
      trailing-icon="i-tabler-arrow-up-right"
      size="xs"
      color="warning"
      variant="soft"
      class="shrink-0"
      @click="strip.goHub()"
    />
    <UBadge
      v-else
      label="Answered"
      color="neutral"
      variant="soft"
      size="sm"
      class="shrink-0"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * `squad_ask` (WS37-13, spec-familiar-squad §6.2, R14): a hand-back in the job
 * chat, as one line after the refused call. It waits for you while its ask is
 * open in Needs you, which the button opens.
 */
import { computed } from 'vue'
import type { WidgetSpec } from '@renderer/utils/kleronToolWidget'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'

const props = defineProps<{
  spec: Extract<WidgetSpec, { kind: 'handback' }>
}>()

const strip = useSpacesStrip()
const squad = useSquadStatusStore()
squad.ensureLoaded()

const open = computed(() => squad.asks.some((a) => a.id === props.spec.askId))
</script>
