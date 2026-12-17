<template>
  <!-- Compact inline diff preview for a `doc-edit` ask (spec-familiar-polish-2 §7.3, FP5).
       Shared by Hub Needs you (`HubSquadAsk`) and inline thread asks (`SquadAskQuickActions`). -->
  <div
    data-testid="doc-edit-preview"
    class="flex flex-col gap-1"
  >
    <div
      v-if="showHeading"
      class="flex flex-wrap items-center gap-1.5"
    >
      <span class="text-xs font-medium text-default">{{ heading }}</span>
      <UBadge
        v-if="ask.section"
        :label="`## ${ask.section}`"
        color="neutral"
        variant="subtle"
        size="xs"
        class="font-mono"
      />
    </div>

    <div class="flex flex-wrap items-center gap-1.5">
      <p class="text-xs text-muted">{{ ask.summary }}</p>
      <UBadge
        v-if="!showHeading && ask.section"
        :label="`## ${ask.section}`"
        color="neutral"
        variant="subtle"
        size="xs"
        class="font-mono"
      />
    </div>

    <div
      v-if="beforeLines.length || afterLines.length"
      data-testid="doc-edit-diff"
      class="max-h-36 overflow-auto rounded-md border border-default/70 bg-elevated/50 py-1 font-mono text-xs leading-relaxed"
    >
      <div
        v-for="(line, i) in beforeLines"
        :key="`b-${i}`"
        class="bg-error/10 px-2 py-0.5 whitespace-pre-wrap break-words text-error"
      >
        - {{ line }}
      </div>
      <div
        v-for="(line, i) in afterLines"
        :key="`a-${i}`"
        class="bg-success/10 px-2 py-0.5 whitespace-pre-wrap break-words text-success"
      >
        + {{ line }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { SquadAsk } from '@shared/familiar/squad'

type DocEditAsk = Extract<SquadAsk, { kind: 'doc-edit' }>

const props = defineProps<{
  ask: DocEditAsk
  familiarName?: string | null
  showHeading?: boolean
}>()

const heading = computed(() =>
  props.ask.target === 'you'
    ? 'Update About you'
    : props.familiarName
      ? `Update ${props.familiarName}'s playbook`
      : 'Update playbook'
)

const beforeLines = computed(() => (props.ask.before ? props.ask.before.split('\n') : []))
const afterLines = computed(() => (props.ask.after ? props.ask.after.split('\n') : []))
</script>
