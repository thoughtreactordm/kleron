<template>
  <!-- eslint-disable-next-line vue/no-v-html -- SVG built from the avatar kit, no user input -->
  <span
    class="inline-flex shrink-0"
    v-html="svg"
  />
</template>

<script setup lang="ts">
/**
 * Familiar's face (spec-familiar-avatar): a soft, flat witch's-familiar head
 * whose eyes, brows and mouth show what it's doing. Renders the prototype's
 * SVG through `renderAvatar`; a change of expression plays the kit's swap.
 */
import { computed } from 'vue'
import { useFamiliarStore } from '@renderer/stores/familiar'
import type { FamiliarLook } from './expression'
import type { FamiliarExpression } from './kit'
import { renderAvatar } from './renderAvatar'
import './avatar.css'

const props = withDefaults(
  defineProps<{
    expression: FamiliarExpression
    size?: number
    /** Defaults to the saved look, so every avatar changes together. */
    look?: FamiliarLook
    /** Crop to a circle at badge sizes (≤ 32px). */
    badge?: boolean
  }>(),
  { size: 32, look: undefined, badge: true }
)

const familiar = useFamiliarStore()

/** The last expression drawn: a different one plays the swap. */
let drawn: FamiliarExpression | null = null

const svg = computed(() => {
  const swap = drawn != null && drawn !== props.expression
  drawn = props.expression
  return renderAvatar({
    ...(props.look ?? familiar.look),
    expression: props.expression,
    size: props.size,
    badge: props.badge,
    swap
  })
})
</script>
