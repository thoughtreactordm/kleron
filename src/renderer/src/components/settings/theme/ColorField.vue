<template>
  <div class="flex min-w-0 items-center gap-1.5">
    <!--
      The swatch is the trigger for Nuxt UI's picker, for the user who does not
      have a value in mind. Its colour is bound from the token value at runtime,
      never from a class.
    -->
    <UPopover :disabled="disabled">
      <UButton
        color="neutral"
        variant="outline"
        size="xs"
        square
        :disabled="disabled"
        :aria-label="`${label} color picker`"
        class="shrink-0"
      >
        <span
          class="size-4 rounded-sm ring ring-default"
          :style="{ backgroundColor: hex }"
        />
      </UButton>
      <template #content>
        <UColorPicker
          :model-value="hex"
          size="sm"
          class="p-2"
          @update:model-value="onPick"
        />
      </template>
    </UPopover>

    <UInput
      :model-value="draft"
      :disabled="disabled"
      size="xs"
      class="min-w-0 flex-1"
      :color="invalid ? 'error' : 'neutral'"
      :aria-label="label"
      :aria-invalid="invalid"
      :placeholder="compact ? undefined : 'Hex, rgb or oklch'"
      spellcheck="false"
      @update:model-value="onText(String($event))"
    />

    <UTooltip
      v-if="invalid"
      text="Not a color this build can read. Nothing has been changed."
    >
      <UIcon
        name="i-tabler-alert-triangle"
        class="size-4 shrink-0 text-error"
      />
    </UTooltip>
    <!-- Said rather than corrected: `clampToGamut` exists and the ramp builder uses it, but silently
         moving a colour the user typed is how "the picker changes my value" bugs are born. The value
         stands and the screen says the display cannot reach it. -->
    <UTooltip
      v-else-if="outOfGamut"
      text="Outside sRGB. The display will show the nearest color it can."
    >
      <UIcon
        name="i-tabler-blend-mode"
        class="size-4 shrink-0 text-warning"
      />
    </UTooltip>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { clampToGamut, formatOklch, isOutOfGamut, parseColor, toHex } from '@shared/theme'

/**
 * Text field takes hex, rgb() or oklch() and is the real control; the swatch is the picker.
 * Commits on every keystroke that parses; a half-typed value never reaches the theme and the field
 * says so. Stored as formatOklch output, since describeRamp compares ramps as strings.
 */
const props = defineProps<{
  value: string
  /** Names the colour for a screen reader — the token's label, or a ramp step. */
  label: string
  disabled?: boolean
  /** Drawn narrow, for the eleven steps of a hand-authored ramp. */
  compact?: boolean
}>()

const emit = defineEmits<{ update: [string] }>()

const draft = ref(props.value)

const parsed = computed(() => parseColor(draft.value))
const invalid = computed(() => draft.value.trim().length > 0 && parsed.value === null)

/**
 * The swatch shows the committed value, not the draft, so it agrees with the app behind the dialog
 * rather than racing ahead of it mid-keystroke.
 */
const committed = computed(() => parseColor(props.value))

/**
 * The picker speaks hex, and out-of-gamut has to be clamped for it
 * specifically — it cannot represent what the token holds. That clamp is the
 * picker's, not the value's: nothing is written back from it unless the user
 * picks.
 */
const hex = computed(() => (committed.value ? toHex(clampToGamut(committed.value)) : undefined))

const outOfGamut = computed(() => committed.value !== null && isOutOfGamut(committed.value))

/*
 * Resynced from outside only when the committed value differs from what the draft already means.
 * Comparing parsed forms lets the user keep typing `#1e293b` while the store holds the normalised
 * `oklch()`; a string comparison would rewrite the field under their keystroke.
 */
watch(
  () => props.value,
  (next) => {
    const current = parsed.value
    if (current && formatOklch(current) === next) return
    draft.value = next
  }
)

function commit(text: string): void {
  const colour = parseColor(text)
  if (colour) emit('update', formatOklch(colour))
}

function onText(text: string): void {
  draft.value = text
  commit(text)
}

/*
 * The picker emits on every pointer move, more than the screen can show. Committing at most once
 * per frame keeps the preview live without resolving and repainting the whole theme for frames
 * nobody sees.
 */
let pickFrame = 0
let latestPick: string | null = null

function flushPick(): void {
  pickFrame = 0
  const picked = latestPick
  latestPick = null
  if (!picked) return
  draft.value = picked
  commit(picked)
}

function onPick(picked: string | undefined): void {
  if (!picked) return
  latestPick = picked
  if (!pickFrame) pickFrame = requestAnimationFrame(flushPick)
}

onBeforeUnmount(() => {
  if (!pickFrame) return
  cancelAnimationFrame(pickFrame)
  flushPick()
})
</script>
