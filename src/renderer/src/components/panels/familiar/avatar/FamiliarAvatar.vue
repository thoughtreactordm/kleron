<template>
  <!-- eslint-disable vue/no-v-html -- SVG built from the avatar kit, no user input -->
  <span
    ref="hostEl"
    class="fam-host shrink-0"
    v-html="svg"
  />
  <!-- eslint-enable vue/no-v-html -->
</template>

<script setup lang="ts">
/**
 * Familiar's face (spec-familiar-avatar): a soft, flat witch's-familiar head
 * whose eyes, brows and mouth show what it's doing. Renders the kit SVG through
 * `renderAvatar`; a change of expression plays the kit's swap. Opt into 2.5D
 * proximity cursor gaze via `gaze`.
 */
import { computed, ref } from 'vue'
import { DEFAULT_FAMILIAR_AVATAR } from '@shared/familiar/avatar'
import { useAvatarGaze } from '@renderer/composables/useAvatarGaze'
import type { FamiliarLook } from './expression'
import type { FamiliarExpression } from './kit'
import { BADGE_MAX_SIZE, PORTRAIT_MIN_SIZE, renderAvatar, type AvatarOptions } from './renderAvatar'
import './avatar.css'

const props = withDefaults(
  defineProps<{
    expression: FamiliarExpression
    size?: number
    /** Defaults to the shipped look. */
    look?: FamiliarLook
    /** Crop to a circle at badge sizes (≤ 36px), or pass `'always'` to force a circular badge at any size. */
    badge?: boolean | 'always'
    /** Draw a crisp circular ring + soft disc backdrop in badge mode. */
    ring?: boolean
    /** Optional badge backdrop override. */
    backdrop?: AvatarOptions['backdrop']
    /** Enable 2.5D proximity cursor gaze (`true` picks a size-based radius, or pass px). Ignored for badges and sizes < 44px. */
    gaze?: boolean | number
    /** Optional deterministic seed for blink phase. */
    seed?: string
  }>(),
  {
    size: 32,
    look: undefined,
    badge: true,
    ring: true,
    backdrop: undefined,
    gaze: false,
    seed: undefined
  }
)

const hostEl = ref<HTMLElement | null>(null)
const isBadge = computed(
  () => props.badge === 'always' || (props.badge === true && props.size <= BADGE_MAX_SIZE)
)
const isFlat = computed(() => isBadge.value || props.size < PORTRAIT_MIN_SIZE)

useAvatarGaze(hostEl, {
  radius: () => {
    if (!props.gaze || isFlat.value) return 0
    if (typeof props.gaze === 'number') return props.gaze
    return props.size >= 80 ? 320 : 180
  },
  expression: () => props.expression
})

/** The last expression drawn: a different one plays the swap. */
let drawn: FamiliarExpression | null = null

const svg = computed(() => {
  const swap = drawn != null && drawn !== props.expression
  drawn = props.expression
  return renderAvatar({
    ...(props.look ?? DEFAULT_FAMILIAR_AVATAR),
    expression: props.expression,
    size: props.size,
    badge: props.badge,
    ring: props.ring,
    backdrop: props.backdrop,
    swap,
    seed: props.seed
  })
})
</script>
