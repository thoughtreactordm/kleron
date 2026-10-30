<template>
  <div class="flex items-center gap-1.5 px-1">
    <UIcon
      name="i-lucide-cat"
      class="size-3.5 shrink-0 text-muted"
    />
    <span class="type-supporting min-w-0 flex-1 truncate text-default">
      {{ line }}
    </span>
    <UBadge
      v-if="state"
      :label="state.label"
      :color="state.color"
      variant="subtle"
      size="sm"
      class="shrink-0"
    />
    <UButton
      :label="`Open in ${familiar.name}`"
      icon="i-lucide-arrow-up-right"
      variant="ghost"
      color="neutral"
      size="xs"
      class="shrink-0"
      @click="openFamiliarCard(spec.requestId)"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * `familiar_handoff` / `familiar_result` (spec-familiar-sidekick §4.8): the
 * request the chat handed to Familiar, read live from the feed, in Familiar's
 * own words, with where it stands and a way to it in the Inbox. Off the feed
 * (still loading, or older than its window), it shows what was handed over.
 */
import { computed } from 'vue'
import { isSettledRun, isSupervisorRun } from '@shared/familiar/types'
import type { WidgetSpec } from '@renderer/utils/kleronToolWidget'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { openFamiliarCard } from '@renderer/composables/useFamiliarCommands'
import { cardVoice } from '@renderer/components/panels/familiar/familiarVoice'
import { plainPreview } from '@renderer/components/panels/familiar/familiarFormat'
import { useFamiliarLabels } from '@renderer/components/panels/familiar/useFamiliarLabels'

const props = defineProps<{
  spec: Extract<WidgetSpec, { kind: 'familiar-request' }>
}>()

const familiar = useFamiliarStore()
const { goalLabel } = useFamiliarLabels()

const card = computed(() => familiar.cards.find((c) => c.id === props.spec.requestId) ?? null)

const line = computed(() => {
  if (card.value && card.value.updates.length > 1)
    return plainPreview(cardVoice(card.value, { goalLabel }).text)
  return props.spec.ask
    ? `Handed to ${familiar.name}: ${props.spec.ask}`
    : `${familiar.name} has it`
})

/** Working while any run under the request is; then how its latest turn ended. */
const state = computed(
  (): { label: string; color: 'neutral' | 'success' | 'warning' | 'error' } | null => {
    const all = familiar.runs.filter((r) => r.requestId === props.spec.requestId)
    if (!all.length) return null
    // A resumed run keeps the state it stopped in; the run that took it over speaks for it.
    const runs = all.filter((r) => !isSettledRun(r))
    if (runs.some((r) => r.state === 'queued' || r.state === 'running')) {
      return { label: 'Working', color: 'neutral' }
    }
    if (runs.some((r) => r.state === 'waiting-approval' || r.state === 'parked')) {
      return { label: 'Needs you', color: 'warning' }
    }
    const last = all.find(isSupervisorRun)?.state
    if (last === 'failed') return { label: 'Failed', color: 'error' }
    if (last === 'interrupted') return { label: 'Stopped', color: 'neutral' }
    return { label: 'Done', color: 'success' }
  }
)
</script>
