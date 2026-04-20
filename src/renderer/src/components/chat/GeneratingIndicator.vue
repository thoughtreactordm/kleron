<template>
  <span
    class="generating-indicator font-mono"
    aria-live="polite"
  >
    <span
      v-for="(ch, i) in chars"
      :key="`${rotationCount}-${i}`"
      class="generating-char"
      :style="{ animationDelay: `${i * 80}ms` }"
      >{{ ch === ' ' ? '\u00A0' : ch }}</span
    >
  </span>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

const props = defineProps<{
  /**
   * Monotonic counter the parent bumps whenever a fresh tool call appears
   * (i.e. a tool-use whose name differs from the previous one). When it
   * changes, we roll a new phrase so the user sees the indicator refresh
   * in step with real backend progress.
   */
  rotation?: number
}>()

const PHRASES = [
  'Getting it in the oven...',
  'Baking pizza...',
  'Turning dials...',
  'Brewing coffee...',
  'Summoning electrons...',
  'Consulting the oracle...',
  'Herding photons...',
  'Whisking thoughts...',
  'Untangling wires...',
  'Warming up neurons...',
  'Shuffling bits...',
  'Tuning frequencies...',
  'Polishing pixels...',
  'Stirring the pot...',
  'Cooking up ideas...',
  'Rolling the dice...',
  'Winding the spring...',
  'Kindling sparks...',
  'Greasing the gears...',
  'Reticulating splines...',
  'Caffeinating...',
  'Scribbling notes...',
  'Chasing tangents...',
  'Plotting the course...',
  'Weaving threads...',
  'Sharpening pencils...',
  'Feeding the hamster...',
  'Cranking the handle...',
  'Lighting the fuse...',
  'Spinning up the engine...'
]

let lastIndex = -1
function pickPhrase(): string {
  if (PHRASES.length <= 1) return PHRASES[0] ?? ''
  let idx = Math.floor(Math.random() * PHRASES.length)
  if (idx === lastIndex) idx = (idx + 1) % PHRASES.length
  lastIndex = idx
  return PHRASES[idx]
}

const phrase = ref(pickPhrase())
// Reactive key that participates in the v-for keys so Vue fully remounts
// each character span on reroll, guaranteeing the bounce animation restarts
// cleanly for the new phrase.
const rotationCount = ref(0)

watch(
  () => props.rotation,
  (next, prev) => {
    if (next === prev) return
    phrase.value = pickPhrase()
    rotationCount.value++
  }
)

const chars = computed(() => phrase.value.split(''))
</script>

<style scoped>
.generating-indicator {
  display: flex;
  width: fit-content;
  font-size: 0.875rem;
  font-weight: 500;
  color: var(--ui-primary);
  letter-spacing: 0.01em;
}

.generating-char {
  display: inline-block;
  animation: generating-wave 2.4s linear infinite;
  will-change: transform, filter, opacity;
}

/*
 * The crest lives in a narrow window (0% → ~18%) and the rest of the cycle is
 * flat at rest. With each char offset by 80ms this turns the row into a
 * distinct peak that travels across the phrase, instead of every char doing a
 * smooth sine-wave in parallel.
 */
@keyframes generating-wave {
  0% {
    transform: translateY(0);
    filter: brightness(0.7);
    opacity: 0.65;
  }
  7% {
    transform: translateY(-2px);
    filter: brightness(1.6);
    opacity: 1;
  }
  18% {
    transform: translateY(0);
    filter: brightness(0.7);
    opacity: 0.65;
  }
  100% {
    transform: translateY(0);
    filter: brightness(0.7);
    opacity: 0.65;
  }
}
</style>
