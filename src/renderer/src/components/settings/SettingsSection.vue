<template>
  <div>
    <h2
      v-if="label"
      class="text-lg font-semibold mb-1"
    >
      {{ label }}
    </h2>
    <p
      v-if="description"
      class="text-sm text-muted mb-6"
    >
      {{ description }}
    </p>
    <slot />
  </div>
</template>

<script setup lang="ts">
defineProps<{
  label?: string
  description?: string
}>()
</script>
