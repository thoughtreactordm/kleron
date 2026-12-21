<template>
  <!-- The squad's tiles (spec-familiar-squad R24): down the Spaces strip, or
       across the foot of the Hub's Spaces column, so a Familiar stays one
       click away however the column is folded. Nothing renders while the squad
       is off or every Familiar is switched off; the default slot (a divider, a
       heading) renders only with the tiles. -->
  <div
    v-if="squadOn && onFamiliars.length"
    class="flex flex-col gap-1.5"
    :class="!horizontal && 'items-center'"
  >
    <slot />
    <div
      class="flex items-center gap-1.5"
      :class="horizontal ? 'flex-wrap' : 'flex-col'"
      aria-label="Familiars"
      role="group"
    >
      <!-- A squad pause shows here; clicking it resumes (U18). -->
      <UTooltip
        v-if="squadStatus.summary?.paused"
        text="Squad paused · click to resume"
        :content="{ side: horizontal ? 'top' : 'right' }"
      >
        <UButton
          icon="i-tabler-player-pause"
          size="xs"
          color="warning"
          variant="soft"
          aria-label="Resume squad"
          :loading="resuming"
          @click="resume"
        />
      </UTooltip>
      <!-- Tiles pop in with an overshoot and shrink out with a wind-up; the
           negative margin (tile + gap) lets the neighbours slide, not snap. -->
      <TransitionGroup
        :enter-active-class="`${motion} duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] motion-reduce:transition-none`"
        :leave-active-class="`${motion} duration-250 ease-[cubic-bezier(0.36,0,0.66,-0.56)] motion-reduce:transition-none`"
        :enter-from-class="collapsed"
        :leave-to-class="collapsed"
      >
        <FamiliarTile
          v-for="familiar in onFamiliars"
          :key="familiar.id"
          :familiar="familiar"
          :side="horizontal ? 'top' : 'right'"
        />
      </TransitionGroup>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import FamiliarTile from './FamiliarTile.vue'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  /** Across a row (the Spaces column's foot) rather than down the strip. */
  horizontal?: boolean
}>()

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

// Full class strings, so Tailwind's scanner sees each one.
const motion = computed(() =>
  props.horizontal
    ? 'transition-[scale,opacity,margin-inline-end]'
    : 'transition-[scale,opacity,margin-bottom]'
)
const collapsed = computed(() =>
  props.horizontal ? 'scale-0 opacity-0 -me-[54px]' : 'scale-0 opacity-0 -mb-[54px]'
)

const resuming = ref(false)
async function resume(): Promise<void> {
  resuming.value = true
  try {
    await squadStatus.requestResume()
  } catch (error) {
    notifyError({ title: "Couldn't resume the squad", error })
  } finally {
    resuming.value = false
  }
}
</script>
