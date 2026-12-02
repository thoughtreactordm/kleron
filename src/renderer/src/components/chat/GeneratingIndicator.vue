<template>
  <span class="generating-indicator type-item-title font-mono">
    <!-- One live text for screen readers; the animated letters are visual only. -->
    <span
      class="sr-only"
      role="status"
      >{{ phrase }}</span
    >
    <span
      aria-hidden="true"
      class="contents"
    >
      <span
        v-for="(ch, i) in chars"
        :key="`${rotationCount}-${i}`"
        class="generating-char"
        :style="{ animationDelay: `${i * 80}ms` }"
        >{{ ch === ' ' ? '\u00A0' : ch }}</span
      >
    </span>
  </span>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

export interface ProgressState {
  kind: 'file-edits' | 'shell-cmd' | 'file-reads' | null
  total: number
  done: number
}

const props = defineProps<{
  /**
   * Monotonic counter the parent bumps whenever a fresh tool call appears
   * (i.e. a tool-use whose name differs from the previous one). When it
   * changes, we roll a new phrase so the user sees the indicator refresh
   * in step with real backend progress.
   */
  rotation?: number
  /** Structured progress derived from tool-use stream events. When kind is
   * non-null, renders a structured status line instead of a random phrase. */
  progress?: ProgressState
}>()

const PHRASES = [
  'Getting it in the oven...',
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
  'Winding the spring...',
  'Kindling sparks...',
  'Greasing the gears...',
  'Reticulating splines...',
  'Scribbling notes...',
  'Chasing tangents...',
  'Plotting the course...',
  'Weaving threads...',
  'Sharpening pencils...',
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

function buildProgressPhrase(p: ProgressState): string {
  if (p.kind === 'file-edits') {
    if (p.total === 1) return p.done === 0 ? 'Editing file...' : 'Edited 1 file.'
    if (p.done >= p.total) return `Edited ${p.total} files.`
    return `Editing files... ${p.done}/${p.total} done`
  }
  if (p.kind === 'shell-cmd') return 'Running command...'
  if (p.kind === 'file-reads') return 'Reading files...'
  return ''
}

const randomPhrase = ref(pickPhrase())
// Reactive key that participates in the v-for keys so Vue fully remounts
// each character span on phrase/kind transitions, guaranteeing the bounce
// animation restarts cleanly.
const rotationCount = ref(0)

watch(
  () => props.rotation,
  (next, prev) => {
    if (next === prev) return
    randomPhrase.value = pickPhrase()
    rotationCount.value++
  }
)

// Restart animation when the progress kind changes (e.g. reading → editing).
// Count updates within a kind (e.g. 1/3 → 2/3) flow through without remount.
watch(
  () => props.progress?.kind,
  (newKind, oldKind) => {
    if (newKind !== oldKind) rotationCount.value++
  }
)

const phrase = computed(() => {
  if (props.progress?.kind) return buildProgressPhrase(props.progress)
  return randomPhrase.value
})

const chars = computed(() => phrase.value.split(''))
</script>

<style scoped>
.generating-indicator {
  display: flex;
  width: fit-content;
  color: var(--ui-primary);
  letter-spacing: 0.01em;
}

.generating-char {
  display: inline-block;
  /* No will-change: it promoted every char to its own layer (~25 per phrase). */
  animation: generating-wave 2.4s linear infinite;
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
