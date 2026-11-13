<template>
  <!-- `.stop`: both hosts put this badge inside a clickable row (drawer toggle,
       subagent modal) — opening the popover must not also fire the row. -->
  <span
    class="inline-flex shrink-0"
    @click.stop
    @keydown.enter.stop
  >
    <UPopover
      :content="{ side: 'top', align: 'end', sideOffset: 6 }"
      :ui="{ content: 'w-72' }"
    >
      <UBadge
        :label="route.tier"
        :color="TIER_COLORS[route.tier]"
        :leading-icon="route.source === 'heuristic' ? 'i-lucide-zap-off' : undefined"
        :trailing-icon="escalated ? 'i-lucide-arrow-up' : undefined"
        size="xs"
        variant="subtle"
        class="cursor-pointer"
        :aria-label="`Routed to ${route.tier} tier — show routing decision`"
      />

      <template #content>
        <div class="flex flex-col gap-3 p-3 text-xs">
          <div class="flex flex-col gap-0.5">
            <p class="type-section-label text-muted">Routed to</p>
            <p class="flex items-center gap-1.5 min-w-0">
              <UBadge
                :label="route.tier"
                :color="TIER_COLORS[route.tier]"
                size="xs"
                variant="subtle"
              />
              <span class="truncate font-mono text-highlighted">{{ modelName(route.model) }}</span>
            </p>
          </div>

          <div
            v-if="route.profile"
            class="flex flex-col gap-1"
          >
            <p class="type-section-label text-muted">Profile</p>
            <p class="text-default">
              {{ route.profile.taskClass }} · complexity {{ route.profile.complexity }}/5
            </p>
            <div
              v-if="flags.length"
              class="flex flex-wrap gap-1"
            >
              <UBadge
                v-for="flag in flags"
                :key="flag"
                :label="flag"
                color="neutral"
                size="xs"
                variant="outline"
              />
            </div>
          </div>

          <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <template v-if="route.confidence !== undefined">
              <dt class="text-muted">Confidence</dt>
              <dd class="tabular-nums text-default">{{ route.confidence.toFixed(2) }}</dd>
            </template>
            <dt class="text-muted">Source</dt>
            <dd class="text-default">{{ sourceLabel }}</dd>
          </dl>

          <div
            v-if="route.reasons?.length"
            class="flex flex-col gap-1"
          >
            <p class="type-section-label text-muted">Why</p>
            <ul class="flex flex-col gap-0.5 text-default">
              <li
                v-for="(reason, i) in route.reasons"
                :key="i"
              >
                {{ reason }}
              </li>
            </ul>
          </div>

          <div
            v-if="escalated"
            class="flex flex-col gap-1"
          >
            <p class="type-section-label text-muted">Escalation</p>
            <ol class="flex flex-col gap-1">
              <li
                v-for="(hop, i) in route.hops"
                :key="i"
                class="flex flex-col"
              >
                <span class="flex items-center gap-1.5 min-w-0">
                  <UIcon
                    :name="hop.error ? 'i-lucide-circle-x' : 'i-lucide-circle-check'"
                    class="size-3.5 shrink-0"
                    :class="hop.error ? 'text-error' : 'text-success'"
                  />
                  <span class="text-muted">{{ hop.tier }}</span>
                  <span class="truncate font-mono text-default">{{ modelName(hop.model) }}</span>
                </span>
                <span
                  v-if="hop.error"
                  class="pl-5 text-error line-clamp-2"
                  >{{ hop.error }}</span
                >
              </li>
            </ol>
          </div>
        </div>
      </template>
    </UPopover>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DelegateRouteInfo, Tier } from '@shared/delegate/route'
import { useChatStore } from '@renderer/stores/chat'

const props = defineProps<{ route: DelegateRouteInfo }>()

const chatStore = useChatStore()
/** A model's display name when the catalogue knows it, else the id as routed. */
const modelName = (model: string): string => chatStore.modelLabel(model) ?? model

const TIER_COLORS: Record<Tier, 'neutral' | 'success' | 'info' | 'warning'> = {
  local: 'neutral',
  cheap: 'success',
  standard: 'info',
  strong: 'warning'
}

/** A failed hop means the job reran on the escalation model. */
const escalated = computed(() => props.route.hops.some((h) => h.error))

const flags = computed(() => {
  const p = props.route.profile
  if (!p) return []
  return [
    p.needsWrite && 'writes files',
    p.needsVision && 'vision',
    p.needsLongCtx && 'long context'
  ].filter((f): f is string => !!f)
})

const sourceLabel = computed(() => {
  switch (props.route.source) {
    case 'jev':
      return props.route.transport ? `Jev via ${props.route.transport}` : 'Jev'
    case 'heuristic':
      return 'Heuristic (Jev bypassed)'
    case 'short-circuit':
      return 'Short-circuit (one candidate)'
    default:
      return props.route.source
  }
})
</script>
