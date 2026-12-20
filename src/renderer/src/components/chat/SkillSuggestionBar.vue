<template>
  <Transition
    enter-active-class="transition duration-150 ease-out"
    enter-from-class="opacity-0 -translate-y-1"
    enter-to-class="opacity-100 translate-y-0"
    leave-active-class="transition duration-100 ease-in"
    leave-from-class="opacity-100 translate-y-0"
    leave-to-class="opacity-0 -translate-y-1"
  >
    <div
      v-if="suggestions.length > 0"
      class="mb-2 flex flex-wrap items-center gap-1.5"
    >
      <span class="text-xs text-muted mr-0.5">Suggested:</span>
      <button
        v-for="skill in suggestions"
        :key="skill.full"
        class="inline-flex items-center gap-1 rounded-md border border-default bg-elevated/60 px-2 py-1 text-xs font-medium text-default transition-colors hover:bg-elevated hover:border-primary/40 hover:text-primary"
        @click="$emit('run', skill.full)"
      >
        <UIcon
          name="i-tabler-terminal-2"
          class="size-3 shrink-0"
        />
        <span>{{ skill.full }}</span>
      </button>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import type { SkillSuggestion } from '../../utils/extractSkillSuggestions'

defineProps<{
  suggestions: SkillSuggestion[]
}>()

defineEmits<{
  run: [command: string]
}>()
</script>
