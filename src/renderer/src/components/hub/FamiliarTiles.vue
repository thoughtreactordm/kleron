<template>
  <!-- Pure FamiliarAvatar tiles down the folded Spaces strip (both folded Hub strip and inside a
       Space). Global Pause/Resume lives in the expanded Left Strip's Brief Ops popover. -->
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
import { computed, watch } from 'vue'
import FamiliarTile from './FamiliarTile.vue'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'

const props = defineProps<{
  horizontal?: boolean
}>()

const threads = useSquadThreads()
const settings = useSettingsStore()
const squadStatus = useSquadStatusStore()

const squadOn = computed(() => Boolean(settings.get('familiar.enabled')))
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
</script>
