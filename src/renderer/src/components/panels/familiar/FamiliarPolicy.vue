<template>
  <div class="p-3 space-y-3">
    <p class="type-supporting text-muted">
      What {{ familiar.name }} may do on its own. A project access can override any tier except
      Money and Config, which are always Never, and its directives can only tighten it. Other
      unknown tools ask.
    </p>
    <div class="flex flex-wrap gap-1.5">
      <UTooltip
        v-for="tier in TIERS"
        :key="tier"
        :text="TIER_META[tier].description"
      >
        <UBadge
          :label="TIER_META[tier].label"
          :color="TIER_META[tier].color"
          variant="subtle"
          size="sm"
        />
      </UTooltip>
    </div>

    <UTable
      :data="rows"
      :columns="columns"
      sticky="header"
      :ui="{
        root: 'rounded-lg ring ring-default',
        th: 'py-1.5 px-2 whitespace-nowrap',
        td: 'py-1.5 px-2 align-top'
      }"
      class="text-sm"
    >
      <template #class-cell="{ row }">
        <p class="text-default">{{ ACTION_CLASS_META[row.original.cls].label }}</p>
        <p class="type-supporting text-muted whitespace-normal">
          {{ ACTION_CLASS_META[row.original.cls].examples }}
        </p>
      </template>
      <template #default-cell="{ row }">
        <div class="flex items-center gap-1">
          <UBadge
            :label="TIER_META[DEFAULT_TIERS[row.original.cls]].label"
            :color="TIER_META[DEFAULT_TIERS[row.original.cls]].color"
            variant="subtle"
            size="sm"
          />
          <UTooltip
            v-if="!isOverridable(row.original.cls)"
            :text="
              row.original.cls === 'mcp-trusted'
                ? 'Set by each project access\'s trusted MCP servers'
                : 'Fixed: no project access can change it'
            "
          >
            <UIcon
              name="i-lucide-lock"
              class="size-3.5 text-dimmed"
            />
          </UTooltip>
        </div>
      </template>
      <template
        v-for="access in familiar.accesses"
        :key="access.id"
        #[`${access.id}-cell`]="{ row }"
      >
        <UBadge
          v-if="access.tierOverrides[row.original.cls] && isOverridable(row.original.cls)"
          :label="TIER_META[tierFor(row.original.cls, access.tierOverrides)].label"
          :color="TIER_META[tierFor(row.original.cls, access.tierOverrides)].color"
          variant="solid"
          size="sm"
        />
        <span
          v-else
          class="text-dimmed"
          >—</span
        >
      </template>
    </UTable>
    <p
      v-if="familiar.accesses.length"
      class="type-supporting text-dimmed"
    >
      A project column shows only its overrides; — means it follows the default. Edit them from the
      Directives tab.
    </p>

    <div class="space-y-1.5">
      <p class="type-section-label text-muted">MCP servers</p>
      <p class="type-supporting text-muted">
        An MCP tool whose name starts with {{ readVerbs }} is a read, on any server, unless a
        connector's own table says otherwise. A project access can also trust a server: Reads makes
        every tool on it a read, All tools lets any of them run with you told in the feed. Trust
        never covers {{ familiar.name }}'s own tools or claude.ai connectors.
      </p>
      <div
        v-for="access in familiar.accesses"
        :key="access.id"
        class="flex flex-wrap items-center gap-1.5"
      >
        <span class="text-sm text-default">{{ access.name }}</span>
        <UTooltip
          v-for="t in access.trustedMcp ?? []"
          :key="t.server"
          :text="MCP_TRUST_META[t.level].description"
        >
          <UBadge
            :label="`${t.server} · ${MCP_TRUST_META[t.level].label}`"
            :color="t.level === 'all' ? 'info' : 'neutral'"
            variant="subtle"
            size="sm"
          />
        </UTooltip>
        <span
          v-if="!access.trustedMcp?.length"
          class="type-supporting text-dimmed"
          >No trusted servers</span
        >
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import type { ActionClass } from '@shared/familiar/types'
import { DEFAULT_TIERS, MCP_READ_VERBS, isOverridable, tierFor } from '@shared/familiar/tiers'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { ACTION_CLASS_META, MCP_TRUST_META, TIER_META, TIERS } from './familiarFormat'

interface PolicyRow {
  cls: ActionClass
}

const familiar = useFamiliarStore()

const readVerbs = MCP_READ_VERBS.join(', ')

const rows: PolicyRow[] = (Object.keys(DEFAULT_TIERS) as ActionClass[]).map((cls) => ({ cls }))

const columns = computed<TableColumn<PolicyRow>[]>(() => [
  { id: 'class', header: 'Action' },
  { id: 'default', header: 'Default' },
  ...familiar.accesses.map((a) => ({ id: a.id, header: a.name }))
])
</script>
