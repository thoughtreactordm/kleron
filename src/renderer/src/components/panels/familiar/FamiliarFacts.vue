<template>
  <dl
    v-if="facts.length"
    class="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1.5"
  >
    <template
      v-for="fact in facts"
      :key="fact.label"
    >
      <dt class="type-section-label text-muted">{{ fact.label }}</dt>
      <dd
        class="text-sm text-default break-words"
        :class="fact.mono && 'font-mono'"
      >
        {{ fact.value }}
      </dd>
    </template>
  </dl>
</template>

<script setup lang="ts">
/**
 * A Details panel's facts as a label / value list: the one label style, the
 * one value size (FamiliarMessage's Details). Mono only for branches, paths
 * and refs, at the values' size.
 */
import type { FamiliarFact } from './familiarFormat'

defineProps<{ facts: FamiliarFact[] }>()
</script>
