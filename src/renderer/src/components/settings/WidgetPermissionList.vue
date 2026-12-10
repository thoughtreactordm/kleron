<template>
  <div class="space-y-4">
    <p
      v-if="!grants.length"
      class="text-sm text-muted"
    >
      Asks for no permissions. It runs sandboxed and can only show its own content.
    </p>

    <template v-else>
      <div
        v-for="group in grouped"
        :key="group.tier"
        class="space-y-2"
      >
        <p class="text-xs font-medium uppercase tracking-wide text-muted">
          {{ group.title }}
        </p>

        <template v-if="group.tier === 'local-process'">
          <UAlert
            v-for="item in group.items"
            :key="item.grant"
            color="warning"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            title="Runs a local process on your machine"
          >
            <template #description>
              <div class="space-y-1.5 text-xs">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span>
                    Entry:
                    <code class="font-mono">{{ backendDetails(item.grant).entry }}</code>
                  </span>
                  <UBadge
                    v-if="item.added"
                    label="New"
                    color="warning"
                    variant="solid"
                    size="xs"
                  />
                </div>
                <div>
                  Runtime:
                  <span class="font-medium">{{ backendDetails(item.grant).runtimeLabel }}</span>
                </div>
                <div>
                  MCP server:
                  <span class="font-medium">{{ backendDetails(item.grant).mcpLabel }}</span>
                </div>
                <div>
                  Environment variables:
                  <span class="font-medium">{{ backendDetails(item.grant).envLabel }}</span>
                </div>
              </div>
            </template>
          </UAlert>

          <UAlert
            v-if="allowBackends === false"
            color="neutral"
            variant="subtle"
            icon="i-lucide-shield-off"
            title="Companion backends are disabled globally"
            description="Allow Companion Backends is turned off in Settings → Widgets, so this widget's local process will not start until you re-enable it."
          />
        </template>

        <ul
          v-else
          class="space-y-1.5"
        >
          <li
            v-for="item in group.items"
            :key="item.grant"
            class="flex items-center gap-2 text-sm"
          >
            <UIcon
              :name="item.icon"
              class="size-4 shrink-0 text-muted"
            />
            <span class="min-w-0 break-words">{{ item.label }}</span>
            <UBadge
              v-if="group.tier === 'ai-spend'"
              label="Read-only"
              color="neutral"
              variant="subtle"
              size="sm"
            />
            <UBadge
              v-if="item.added"
              label="New"
              color="warning"
              variant="subtle"
              size="sm"
            />
          </li>
        </ul>
      </div>
    </template>

    <div v-if="removed?.length">
      <p class="text-xs text-muted mb-1.5">No longer asks to:</p>
      <ul class="space-y-1.5">
        <li
          v-for="item in removedItems"
          :key="item.grant"
          class="flex items-center gap-2 text-sm text-muted line-through"
        >
          <UIcon
            :name="item.icon"
            class="size-4 shrink-0"
          />
          <span class="min-w-0 break-words">{{ item.label }}</span>
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
// The plain-language, risk-grouped permission list for a widget (W5, WS55),
// shared by the Settings → Widgets row and the consent modal. `added` marks
// grants new since the last approval; `removed` lists the ones the manifest dropped.
import { computed } from 'vue'
import {
  describeWidgetPermission,
  parseBackendGrant,
  WIDGET_RISK_TIERS,
  widgetPermissionRiskTier,
  type WidgetRiskTier
} from '@shared/widgetPolicy'
import type { WidgetBackendConfig } from '@shared/widgets'

const props = defineProps<{
  grants: readonly string[]
  added?: readonly string[]
  removed?: readonly string[]
  backend?: WidgetBackendConfig
  allowBackends?: boolean
}>()

const TIER_TITLES: Record<WidgetRiskTier, string> = {
  'read-ui': 'Read & UI',
  'network-storage': 'Network & Storage',
  'ai-spend': 'AI / Spend',
  'local-process': 'Local Process'
}

const grouped = computed(() => {
  const byTier = new Map<
    WidgetRiskTier,
    Array<{ grant: string; added: boolean; label: string; icon: string }>
  >()
  for (const grant of props.grants) {
    const tier = widgetPermissionRiskTier(grant)
    const list = byTier.get(tier) ?? []
    list.push({
      grant,
      added: props.added?.includes(grant) ?? false,
      ...describeWidgetPermission(grant)
    })
    byTier.set(tier, list)
  }
  return WIDGET_RISK_TIERS.filter((tier) => byTier.has(tier)).map((tier) => ({
    tier,
    title: TIER_TITLES[tier],
    items: byTier.get(tier)!
  }))
})

function backendDetails(grant: string): {
  entry: string
  runtimeLabel: string
  mcpLabel: string
  envLabel: string
} {
  const parsed = parseBackendGrant(grant)
  const entry = props.backend?.entry ?? parsed?.entry ?? '(unspecified)'
  const runtime = props.backend?.runtime ?? parsed?.runtime ?? 'node'
  const runtimeLabel =
    runtime === 'system-node' ? 'System Node (system-node)' : 'Built-in Node (node)'
  const mcpEnabled = props.backend ? Boolean(props.backend.mcp) : Boolean(parsed?.mcp)
  const mcpEntry =
    typeof props.backend?.mcp === 'object' ? props.backend.mcp.entry : parsed?.mcpEntry
  const mcpLabel = mcpEnabled ? (mcpEntry ? `Enabled (${mcpEntry})` : 'Enabled') : 'Disabled'
  const env = props.backend?.env
  const envLabel = env && env.length > 0 ? env.join(', ') : 'None'
  return { entry, runtimeLabel, mcpLabel, envLabel }
}

const removedItems = computed(() =>
  (props.removed ?? []).map((grant) => ({ grant, ...describeWidgetPermission(grant) }))
)
</script>
