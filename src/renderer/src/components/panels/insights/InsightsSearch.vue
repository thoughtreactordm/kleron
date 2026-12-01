<template>
  <!-- The search field every Insights tab puts in its header, sized like
       Settings' (PanelHeader's reference). -->
  <UInput
    v-model="query"
    :aria-label="placeholder"
    :placeholder="placeholder"
    size="sm"
    icon="i-lucide-search"
    class="min-w-0 flex-1"
    :ui="{ trailing: 'pointer-events-auto' }"
    @keydown.escape="query = ''"
  >
    <template
      v-if="query"
      #trailing
    >
      <UButton
        icon="i-lucide-x"
        size="2xs"
        variant="ghost"
        color="neutral"
        aria-label="Clear search"
        @click="query = ''"
      />
    </template>
  </UInput>
</template>

<script setup lang="ts">
defineProps<{ placeholder: string }>()

const query = defineModel<string>({ required: true })
</script>
