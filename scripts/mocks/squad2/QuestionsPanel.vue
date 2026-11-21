<template>
  <aside class="flex w-80 shrink-0 flex-col gap-2 overflow-y-auto">
    <template v-if="decided?.length">
      <div class="flex items-center gap-2 px-1 pt-1">
        <UIcon
          name="i-lucide-circle-check"
          class="size-4 text-success"
        />
        <h2 class="text-sm font-semibold text-highlighted">Decided</h2>
      </div>
      <div
        v-for="d in decided"
        :key="d"
        class="type-supporting rounded-md border border-default bg-elevated px-2.5 py-1.5 text-default"
      >
        {{ d }}
      </div>
    </template>
    <template v-if="questions.length">
      <div class="flex items-center gap-2 px-1 pt-2">
        <UIcon
          name="i-lucide-message-circle-question"
          class="size-4 text-primary"
        />
        <h2 class="text-sm font-semibold text-highlighted">Open questions</h2>
      </div>
      <UAlert
        v-for="(q, i) in questions"
        :key="i"
        color="neutral"
        variant="subtle"
        :title="`${i + 1}. ${q.t}`"
        :description="q.d"
      />
    </template>
  </aside>
</template>

<script setup lang="ts">
defineProps<{ questions: { t: string; d: string }[]; decided?: string[] }>()
</script>
