<template>
  <div class="space-y-2 text-xs">
    <p
      v-for="s in row.scores"
      :key="s.numCtx"
    >
      <span class="font-medium">{{ Math.round(s.numCtx / 1024) }}K context:</span>
      {{ BAND_LABELS[s.band] }}, about {{ (s.memoryMiB.value / 1024).toFixed(1) }} GB
      <template v-if="s.poolMiB !== undefined">
        of {{ (s.poolMiB / 1024).toFixed(1) }} GB usable GPU memory
      </template>
      <span class="text-muted">(estimated. {{ s.memoryMiB.basis }})</span>
    </p>
    <p v-if="row.measuredTps">
      <span class="font-medium">Measured speed:</span> {{ row.measuredTps.value }} tokens/s.
      <span class="text-muted">{{ row.measuredTps.basis }}</span>
    </p>
    <p v-if="row.expiredTps">
      <span class="font-medium">Old measurement:</span> {{ row.expiredTps.value }} tokens/s.
      <UBadge
        label="Expired"
        color="warning"
        variant="subtle"
        size="sm"
        class="mr-1"
      />
      <span class="text-muted">
        {{ row.expiredTps.basis }} It counts as an estimate until it is measured again.
      </span>
    </p>
    <p v-if="estimate">
      <span class="font-medium">Estimated speed:</span> about {{ estimate.value }} tokens/s.
      <span class="text-muted">{{ estimate.basis }}</span>
    </p>
    <p v-if="row.disk && !row.disk.ok">
      <span class="font-medium">Disk:</span> {{ row.disk.reason }}
    </p>
    <p v-else-if="row.disk?.projectedBytes !== undefined && row.disk.budgetBytes !== undefined">
      <span class="font-medium">Disk:</span> fetching it would use
      {{ formatGiB(row.disk.projectedBytes) }} of your {{ formatGiB(row.disk.budgetBytes) }} budget.
    </p>
    <p
      v-if="facts"
      class="text-muted"
    >
      {{ facts }}
    </p>
    <p
      v-if="row.digest"
      class="text-muted"
    >
      Version <span class="font-mono">{{ row.digest.slice(0, 12) }}</span>. A matching version means
      it is the same file, not that it is harmless.
    </p>
    <div class="flex flex-wrap gap-2">
      <!-- In a narrow panel the table's own Fetch column is out of view. -->
      <UButton
        v-if="row.installed === false"
        :label="isPulling(row.id) ? 'Fetching…' : 'Fetch this model'"
        icon="i-tabler-download"
        size="xs"
        variant="soft"
        :loading="isPulling(row.id)"
        @click="fetchTarget = row.id"
      />
      <UButton
        v-if="row.sourceUrl"
        label="Open its page"
        icon="i-tabler-external-link"
        size="xs"
        variant="soft"
        color="neutral"
        @click="openExternal(row.sourceUrl)"
      />
      <UButton
        v-if="row.ledger && row.installed && row.trust === 'tools'"
        label="Quarantine again"
        icon="i-tabler-shield-lock"
        size="xs"
        variant="soft"
        color="neutral"
        @click="setTrust(row, 'quarantined')"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { formatGiB } from '@shared/catalog/budget'
import type { CatalogRow } from '@shared/catalog/types'
import { useOllamaCatalog } from '@renderer/composables/useOllamaCatalog'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { BAND_LABELS } from '@renderer/utils/ollamaCatalogText'

const props = defineProps<{ row: CatalogRow }>()

const { openExternal, isPulling } = useOllamaModels()
const { setTrust, fetchTarget } = useOllamaCatalog()

const estimate = computed(() => props.row.scores.find((s) => s.estimatedTps)?.estimatedTps)

const facts = computed(() => {
  const { quant, contextLength, capabilities } = props.row
  const can = [
    capabilities?.tools && 'tools',
    capabilities?.vision && 'images',
    capabilities?.thinking && 'reasoning'
  ].filter(Boolean)
  return [
    quant,
    contextLength && `up to ${Math.round(contextLength / 1024)}K context`,
    can.length > 0 && `supports ${can.join(', ')}`
  ]
    .filter(Boolean)
    .join(' · ')
})
</script>
