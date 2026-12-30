<template>
  <!-- Consolidated Familiars section in the expanded Hub Left Strip: header + single Brief Ops
       popover + compact Familiar rows when enabled, or quiet inline Activate Familiars CTA when
       off. -->
  <section
    aria-label="Familiars"
    class="flex flex-col gap-1.5"
    data-hub-familiars-section
    data-peek-container
  >
    <div
      class="fx-divider-h border-t border-default"
      aria-hidden="true"
    />

    <template v-if="enabled">
      <div class="flex items-center justify-between gap-2 px-2">
        <p class="type-section-label text-muted">Familiars</p>
        <FamiliarsOpsPopover />
      </div>

      <ul
        v-if="onFamiliars.length"
        class="flex flex-col gap-0.5"
        aria-label="Active Familiars"
      >
        <HubFamiliarRow
          v-for="familiar in onFamiliars"
          :key="familiar.id"
          :familiar="familiar"
        />
      </ul>

      <p
        v-else
        class="px-2 type-supporting text-muted"
      >
        No Familiars switched on.
      </p>
    </template>

    <div
      v-else
      class="flex flex-col items-start gap-2 px-2 pt-0.5"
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
import FamiliarsOpsPopover from './FamiliarsOpsPopover.vue'
import HubFamiliarRow from './HubFamiliarRow.vue'
import SquadActivateModal from './SquadActivateModal.vue'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'

const settings = useSettingsStore()
const squadStatus = useSquadStatusStore()
const threads = useSquadThreads()

const enabled = computed(() => Boolean(settings.get('familiar.enabled')))
const onFamiliars = computed(() => threads.roster.value.filter((f) => f.on))

watch(
  enabled,
  (on) => {
    if (on) squadStatus.ensureLoaded()
  },
  { immediate: true }
)

const activateOpen = ref(false)
</script>
