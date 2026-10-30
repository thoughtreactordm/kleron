<template>
  <div class="p-3 space-y-3">
    <p class="type-supporting text-muted">
      What {{ familiar.name }} may do on its own. A project access can override any tier except
      Money and Config, which are always Never, and its directives can only tighten it. Unknown
      tools always ask.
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
            text="Fixed: no project access can change it"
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
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import type { ActionClass } from '@shared/familiar/types'
import { DEFAULT_TIERS, isOverridable, tierFor } from '@shared/familiar/tiers'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { ACTION_CLASS_META, TIER_META, TIERS } from './familiarFormat'

interface PolicyRow {
  cls: ActionClass
}

const familiar = useFamiliarStore()

const rows: PolicyRow[] = (Object.keys(DEFAULT_TIERS) as ActionClass[]).map((cls) => ({ cls }))

const columns = computed<TableColumn<PolicyRow>[]>(() => [
  { id: 'class', header: 'Action' },
  { id: 'default', header: 'Default' },
  ...familiar.accesses.map((a) => ({ id: a.id, header: a.name }))
])
</script>
