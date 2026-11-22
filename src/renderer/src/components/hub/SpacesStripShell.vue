<template>
  <SpacesStrip
    id="spaces-strip"
    :spaces="strip.spaces.value"
    :current-id="strip.atHub.value ? null : strip.currentId.value"
    :at-hub="strip.atHub.value"
    @hub="strip.goHub"
    @close="strip.open.value = false"
    @select="strip.enterSpace"
    @toggle-pin="strip.togglePin"
    @suspend="strip.suspend"
    @close-space="strip.close"
  >
    <!-- The squad's tiles, apart from the spaces (spec-familiar-squad R24). -->
    <template
      v-if="squadOn && onFamiliars.length"
      #bottom
    >
      <div
        class="my-0.5 w-5 border-t border-default"
        aria-hidden="true"
      />
      <div
        class="flex flex-col items-center gap-1.5"
        aria-label="Familiars"
        role="group"
      >
        <!-- A squad pause shows here; clicking it resumes (U18). -->
        <UTooltip
          v-if="squadStatus.summary?.paused"
          text="Squad paused · click to resume"
          :content="{ side: 'right' }"
        >
          <UButton
            icon="i-lucide-pause"
            size="xs"
            color="warning"
            variant="soft"
            aria-label="Resume squad"
            :loading="resuming"
            @click="resume"
          />
        </UTooltip>
        <FamiliarTile
          v-for="familiar in onFamiliars"
          :key="familiar.id"
          :familiar="familiar"
        />
      </div>
    </template>
  </SpacesStrip>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import SpacesStrip from './SpacesStrip.vue'
import FamiliarTile from './FamiliarTile.vue'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'

// The strip on the shared Spaces state: in a space, and as the Hub's folded column.
const strip = useSpacesStrip()
const threads = useSquadThreads()
const settings = useSettingsStore()
const squadStatus = useSquadStatusStore()

const squadOn = computed(() => !!settings.get('familiar.enabled'))
// Only switched-on Familiars get a tile; the roster also lists the off ones.
const onFamiliars = computed(() => threads.roster.value.filter((f) => f.on))
watch(
  squadOn,
  (on) => {
    if (on) squadStatus.ensureLoaded()
  },
  { immediate: true }
)

const resuming = ref(false)
async function resume(): Promise<void> {
  resuming.value = true
  try {
    await squadStatus.setSquadPaused(false)
  } catch (error) {
    notifyError({ title: "Couldn't resume the squad", error })
  } finally {
    resuming.value = false
  }
}
</script>
