<template>
  <div
    v-if="hiddenCount > 0 || expanded || clipped"
    class="flex items-center gap-2"
  >
    <UButton
      v-if="hiddenCount > 0 || expanded"
      variant="ghost"
      color="neutral"
      size="xs"
      :icon="expanded ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
      :label="expanded ? 'Show fewer' : `${hiddenCount} more`"
      class="text-muted"
      @click="expanded = !expanded"
    />
    <span
      v-if="clipped"
      class="type-supporting ml-auto flex items-center gap-1 text-dimmed"
    >
      <UIcon
        name="i-lucide-scissors"
        class="size-3.5"
      />
      Result clipped; later {{ noun }} are missing
    </span>
  </div>
</template>

<script setup lang="ts">
/**
 * Footer of a capped-preview list widget: "N more" / "Show fewer", plus a note
 * when the result was clipped and later rows never arrived.
 */
defineProps<{
  /** Rows the collapsed preview leaves out. */
  hiddenCount: number
  clipped: boolean
  /** What the rows are, plural ("cards", "hits"). */
  noun: string
}>()

const expanded = defineModel<boolean>('expanded', { required: true })
</script>
