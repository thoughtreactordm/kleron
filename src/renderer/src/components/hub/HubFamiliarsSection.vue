<template>
  <!-- Consolidated Familiars section in the expanded Hub Left Strip: header + single Brief Ops
       popover + tactile Familiar cards when enabled, or quiet floating Activate Familiars CTA when
       off. Filtered by the sidebar universal fuzzy query. -->
  <section
    v-if="!isSearching || hasMatches"
    aria-label="Familiars"
    class="flex flex-col gap-2"
    data-hub-familiars-section
    data-peek-container
  >
    <template v-if="enabled">
      <div class="flex items-center justify-between gap-2 px-1">
        <p class="type-section-label text-muted">Familiars</p>
        <FamiliarsOpsPopover />
      </div>

      <ul
        v-if="filteredFamiliars.length"
        class="flex flex-col gap-2"
        aria-label="Active Familiars"
      >
        <HubFamiliarRow
          v-for="familiar in filteredFamiliars"
          :key="familiar.id"
          :familiar="familiar"
        />
      </ul>

      <p
        v-else
        class="rounded-xl bg-default/80 px-3 py-2 type-supporting text-muted ring-1 ring-default/70 backdrop-blur-sm"
      >
        No Familiars switched on.
      </p>
    </template>

    <div
      v-else
      class="flex flex-col items-start gap-2 rounded-xl bg-default/80 p-3 ring-1 ring-default/70 backdrop-blur-sm"
      data-familiars-activate-cta
    >
      <p class="type-section-label text-muted">Familiars</p>
      <p class="type-supporting text-muted">Background helpers for docs, CI, and triage.</p>
      <UButton
        label="Activate Familiars"
        leading-icon="i-tabler-paw"
        size="xs"
        color="neutral"
        variant="soft"
        data-familiars-activate-button
        @click="activateOpen = true"
      />
      <SquadActivateModal v-model:open="activateOpen" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import FamiliarsOpsPopover from './FamiliarsOpsPopover.vue'
import HubFamiliarRow from './HubFamiliarRow.vue'
import SquadActivateModal from './SquadActivateModal.vue'
import { presentFamiliarStatus } from '@renderer/composables/presentFamiliarStatus'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { fuzzyScore } from '@renderer/utils/fuzzyScore'

const props = withDefaults(defineProps<{ query?: string }>(), { query: '' })

const settings = useSettingsStore()
const squadStatus = useSquadStatusStore()
const threads = useSquadThreads()

const enabled = computed(() => Boolean(settings.get('familiar.enabled')))
const onFamiliars = computed(() => threads.roster.value.filter((f) => f.on))

const trimmedQuery = computed(() => props.query.trim())
const isSearching = computed(() => trimmedQuery.value.length > 0)

function matchesFamiliar(familiar: SquadRosterEntry, q: string): boolean {
  if (!q) return true
  if (fuzzyScore(q, familiar.name) > 0) return true
  if (familiar.outcome && fuzzyScore(q, familiar.outcome) > 0) return true
  const presented = presentFamiliarStatus({
    status: squadStatus.statusFor(familiar.id),
    on: familiar.on,
    allPaused: Boolean(squadStatus.summary?.paused),
    done: false
  })
  return fuzzyScore(q, presented.label) > 0
}

const filteredFamiliars = computed(() => {
  const q = trimmedQuery.value
  return q ? onFamiliars.value.filter((f) => matchesFamiliar(f, q)) : onFamiliars.value
})

const hasMatches = computed(() => enabled.value && filteredFamiliars.value.length > 0)
defineExpose({ hasMatches })

watch(
  enabled,
  (on) => {
    if (on) squadStatus.ensureLoaded()
  },
  { immediate: true }
)

const activateOpen = ref(false)
</script>
