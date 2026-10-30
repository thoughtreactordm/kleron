<template>
  <UPopover
    :content="{ side: 'top', align: 'start', sideOffset: 6 }"
    :ui="{ content: 'w-72' }"
  >
    <UBadge
      :label="filing.pending ? 'Filing…' : name"
      :icon="filing.pending ? 'i-lucide-loader-circle' : BY_ICON[filing.by]"
      color="neutral"
      variant="subtle"
      size="sm"
      class="max-w-56 cursor-pointer"
      :ui="{ label: 'truncate', leadingIcon: filing.pending ? 'animate-spin' : undefined }"
      :aria-label="`Filed under ${name} — show filing`"
    />

    <template #content>
      <div class="flex flex-col gap-3 p-3 text-xs">
        <div class="flex flex-col gap-0.5">
          <p class="type-section-label text-muted">Filed under</p>
          <p class="truncate text-highlighted">{{ name }}</p>
        </div>

        <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt class="text-muted">How</dt>
          <dd class="text-default">
            {{ filing.pending ? 'Jev is deciding' : BY_LABEL[filing.by] }}
          </dd>
          <template v-if="filing.confidence !== undefined">
            <dt class="text-muted">Confidence</dt>
            <dd class="tabular-nums text-default">{{ filing.confidence.toFixed(2) }}</dd>
          </template>
          <template v-if="filing.transport">
            <dt class="text-muted">Via</dt>
            <dd class="text-default">{{ filing.transport }}</dd>
          </template>
          <template v-if="filing.reason">
            <dt class="text-muted">Why</dt>
            <dd class="text-default">{{ filing.reason }}</dd>
          </template>
          <template v-if="capped">
            <dt class="text-muted">Cap</dt>
            <dd class="text-default">Capped: from a chat agent, so no broader than the default</dd>
          </template>
        </dl>

        <UFormField
          v-if="options.length > 1"
          label="Re-file"
          :description="
            card.refilable ? undefined : 'A run it started has begun, so it stays here.'
          "
          size="xs"
        >
          <USelect
            :model-value="filing.directiveId"
            :items="options"
            :disabled="!card.refilable || actions.isBusy(card.id)"
            size="xs"
            class="w-full"
            @update:model-value="refile"
          />
        </UFormField>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
/**
 * Where a request was filed (spec-familiar-sidekick SK7, §4.4): its directive
 * on a badge, and in the popover how it got there (you, the supervisor, a
 * match rule, Jev with its confidence, or the default), whether the chat-agent
 * cap applied, and Re-file, while no run it started has begun. The
 * DelegateRouteBadge pattern.
 */
import { computed } from 'vue'
import type { FamiliarFeedCard, RequestFiling } from '@shared/familiar/types'
import { untrustedRequest } from '@shared/familiar/types'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'

const props = defineProps<{
  card: FamiliarFeedCard
  filing: RequestFiling
}>()

const BY_ICON: Readonly<Record<RequestFiling['by'], string>> = {
  explicit: 'i-lucide-at-sign',
  supervisor: 'i-lucide-sparkles',
  rule: 'i-lucide-list-filter',
  jev: 'i-lucide-scale',
  default: 'i-lucide-scroll-text'
}
const BY_LABEL: Readonly<Record<RequestFiling['by'], string>> = {
  explicit: 'You chose it',
  supervisor: 'Familiar’s supervisor filed it',
  rule: 'Its match rules',
  jev: 'Jev picked it',
  default: 'The default directive'
}

const familiar = useFamiliarStore()
const actions = useFamiliarActions()

const name = computed(
  () => familiar.directives.find((d) => d.id === props.filing.directiveId)?.name ?? 'A directive'
)

/** A chat agent's hand-off is auto-filed no broader than the default; yours aren't capped. */
const capped = computed(
  () =>
    !!props.card.request && untrustedRequest(props.card.request) && props.filing.by !== 'explicit'
)

/** The live directives under the request's project. */
const options = computed(() =>
  familiar.directives
    .filter(
      (d) =>
        d.accessId === props.card.accessId &&
        (d.status === 'live' || d.id === props.filing.directiveId)
    )
    .map((d) => ({ label: d.name, value: d.id }))
)

async function refile(directiveId: string): Promise<void> {
  if (!directiveId || directiveId === props.filing.directiveId) return
  await actions.refileRequest(props.card, directiveId)
}
</script>
