<template>
  <div
    v-if="brief.narrative.trim()"
    class="space-y-3"
  >
    <p
      v-if="covers"
      class="type-supporting text-muted"
    >
      Covers {{ covers }}
    </p>
    <FamiliarMarkdown
      :text="brief.narrative"
      class="chat-markdown text-sm leading-relaxed"
    />
    <UCollapsible
      v-model:open="detailsOpen"
      class="space-y-2"
    >
      <UButton
        label="Details"
        color="neutral"
        variant="link"
        size="xs"
        trailing-icon="i-lucide-chevron-down"
        class="group px-0 text-muted hover:text-default"
        :ui="COLLAPSE_BUTTON_UI"
      />
      <template #content>
        <FamiliarMarkdown
          :text="brief.markdown"
          class="chat-markdown chat-markdown-compact"
        />
      </template>
    </UCollapsible>
  </div>
  <!-- A brief from before the narrative: its markdown is the whole page -->
  <FamiliarMarkdown
    v-else
    :text="brief.markdown"
    class="chat-markdown text-sm leading-relaxed"
  />
</template>

<script setup lang="ts">
/**
 * A brief's page (spec-familiar §5.10, WS31-70): the span it covers, the
 * narrative, then the deterministic sections behind a Details disclosure. The
 * Brief tab and the feed's digest card both show it.
 */
import { computed, ref, watch } from 'vue'
import { briefSince, type FamiliarBrief } from '@shared/familiar/types'
import { describeSpan } from '@shared/familiar/wallClock'
import { COLLAPSE_BUTTON_UI } from './familiarFormat'
import FamiliarMarkdown from './FamiliarMarkdown.vue'

const props = defineProps<{
  brief: FamiliarBrief
}>()

const detailsOpen = ref(false)

// Another day's brief starts closed again.
watch(
  () => props.brief.day,
  () => (detailsOpen.value = false)
)

const covers = computed(() => {
  const since = briefSince(props.brief)
  return since === null ? null : describeSpan(since, props.brief.createdAt)
})
</script>
