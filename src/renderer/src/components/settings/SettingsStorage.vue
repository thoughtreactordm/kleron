<template>
  <SettingsSection section="storage">
    <UFormField
      v-show="vis('storage.historyRetentionDays')"
      :id="settingRowId('storage.historyRetentionDays')"
      :label="label('storage.historyRetentionDays')"
      :description="desc('storage.historyRetentionDays')"
      class="mb-6"
    >
      <UInputNumber
        v-model="retentionDays"
        v-bind="settingBounds('storage.historyRetentionDays')"
        class="w-40"
      />
    </UFormField>

    <div v-show="anyVis('storage.usage')">
      <!-- Total + a stacked bar; each row's swatch is its legend. -->
      <div class="mb-6">
        <div class="flex items-center justify-between gap-4">
          <p class="type-item-title">
            <template v-if="usage">
              Kleron uses <span class="tabular-nums">{{ formatDiskSize(usage.total) }}</span>
            </template>
            <template v-else>Measuring…</template>
          </p>
          <UTooltip text="Measure again">
            <UButton
              icon="i-lucide-refresh-cw"
              variant="ghost"
              color="neutral"
              size="sm"
              aria-label="Measure again"
              :loading="loading"
              @click="refresh"
            />
          </UTooltip>
        </div>
        <p
          v-if="usage"
          class="text-xs text-muted font-mono break-all mb-2"
        >
          {{ usage.root }}
        </p>
        <div
          v-if="usage"
          class="flex h-2.5 w-full gap-px overflow-hidden rounded-full bg-elevated"
          role="img"
          :aria-label="`Storage breakdown, ${formatDiskSize(usage.total)} total`"
        >
          <UTooltip
            v-for="seg in segments"
            :key="seg.id"
            :text="`${seg.info.label} · ${formatDiskSize(seg.bytes)}`"
          >
            <div
              class="h-full"
              :class="seg.info.swatch"
              :style="{ width: `${(seg.bytes / usage.total) * 100}%` }"
            />
          </UTooltip>
        </div>
        <USkeleton
          v-else
          class="h-2.5 w-full rounded-full mt-2"
        />
      </div>

      <InventoryList
        :groups="[{ id: 'categories', items: rows }]"
        :columns="columns"
        :expandable="canExpand"
        :filterable="false"
        :loading="loading && !usage"
        :empty="{ icon: 'i-lucide-hard-drive', title: 'Nothing measured yet' }"
      >
        <template #swatch-cell="{ row }">
          <span
            class="block size-2.5 rounded-sm"
            :class="row.original.info.swatch"
          />
        </template>

        <template #name-cell="{ row }">
          <div class="min-w-0 whitespace-normal">
            <p class="type-item-title">{{ row.original.info.label }}</p>
            <p class="text-xs text-muted">{{ row.original.info.description }}</p>
          </div>
        </template>

        <template #size-cell="{ row }">
          <div class="text-right">
            <p class="text-sm tabular-nums">{{ formatDiskSize(row.original.bytes) }}</p>
            <p
              v-if="row.original.reclaimableBytes"
              class="text-xs text-muted tabular-nums"
            >
              {{ formatDiskSize(row.original.reclaimableBytes) }} to free
            </p>
          </div>
        </template>

        <template #control-cell="{ row }">
          <UButton
            v-if="row.original.info.action"
            :label="row.original.info.actionLabel"
            variant="subtle"
            color="neutral"
            size="xs"
            :disabled="row.original.reclaimableBytes === 0"
            :loading="busy.has(row.original.info.action)"
            @click.stop="requestAction(row.original.id)"
          />
        </template>

        <template #panel="{ item }">
          <StorageChatList
            v-if="item.id === 'chat'"
            :chats="usage?.chats ?? []"
          />
          <InventoryList
            v-else-if="item.id === 'speech'"
            :groups="[{ id: 'models', items: speechRows }]"
            :columns="speechColumns"
            :empty="{ icon: 'i-lucide-mic', title: 'No speech models' }"
          >
            <template #name-cell="{ row: model }">
              <div class="flex min-w-0 items-center gap-2">
                <span class="truncate font-mono text-xs">{{ model.original.id }}</span>
                <UBadge
                  v-if="model.original.id === voiceModelFile"
                  label="Used by Voice"
                  size="sm"
                  color="primary"
                  variant="subtle"
                />
              </div>
            </template>
            <template #size-cell="{ row: model }">
              <p class="text-right text-sm tabular-nums">
                {{ formatDiskSize(model.original.bytes) }}
              </p>
            </template>
          </InventoryList>
        </template>
      </InventoryList>
    </div>

    <UModal
      :open="confirm !== null"
      :title="confirmTitle"
      :description="confirmDescription"
      @update:open="(open: boolean) => !open && (confirm = null)"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            @click="confirm = null"
          />
          <UButton
            :label="confirmLabel"
            :color="confirmDestroys ? 'error' : 'primary'"
            @click="runConfirmed"
          />
        </div>
      </template>
    </UModal>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import type { StorageCategoryId, StorageCategoryUsage } from '@shared/storage'
import { formatDiskSize } from '@shared/storage'
import {
  settingBounds,
  settingModel,
  settingNumberValue,
  useSettingsFields
} from '@renderer/composables/useSettingsFields'
import { settingRowId } from '@renderer/composables/useSettingsItems'
import { useSettingsStore } from '@renderer/stores/settings'
import { CATEGORY_INFO, useStorage } from '@renderer/composables/useStorage'
import SettingsSection from './SettingsSection.vue'
import InventoryList from './InventoryList.vue'
import StorageChatList from './StorageChatList.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)
const settingsStore = useSettingsStore()

// Clamped, and back to the default when the input is cleared.
const retentionModel = settingModel('storage.historyRetentionDays')
const retentionDays = computed({
  get: () => retentionModel.value,
  set: (days: number | null) =>
    (retentionModel.value = settingNumberValue('storage.historyRetentionDays', days))
})
const { usage, loading, confirm, busy, refresh, requestAction, runConfirmed } = useStorage()

type CategoryRow = StorageCategoryUsage & { info: (typeof CATEGORY_INFO)[StorageCategoryId] }

const rows = computed<CategoryRow[]>(() =>
  (usage.value?.categories ?? []).map((c) => ({ ...c, info: CATEGORY_INFO[c.id] }))
)

/** Bar segments: every category with bytes, so their widths add up to the total. */
const segments = computed(() => rows.value.filter((r) => r.bytes > 0))

const columns: TableColumn<CategoryRow>[] = [
  { id: 'swatch', meta: { class: { td: 'w-8 pr-0' } } },
  { id: 'name' },
  { id: 'size', meta: { class: { td: 'w-28' } } },
  { id: 'control', meta: { class: { td: 'w-36 text-right' } } }
]

function canExpand(row: CategoryRow): boolean {
  if (row.id === 'chat') return (usage.value?.chats.length ?? 0) > 0
  if (row.id === 'speech') return (usage.value?.speechModels.length ?? 0) > 0
  return false
}

const speechRows = computed(() =>
  (usage.value?.speechModels ?? []).map((m) => ({ id: m.file, bytes: m.bytes }))
)

const speechColumns: TableColumn<{ id: string; bytes: number }>[] = [
  { id: 'name' },
  { id: 'size', meta: { class: { td: 'w-28' } } }
]

/** The model file Voice dictates with (`whisperModels.ts`: `ggml-<id>.bin`). */
const voiceModelFile = computed(() => `ggml-${settingsStore.get('chat.speech.stt.model')}.bin`)

/** What the pending category action frees; null until measured (the palette opens the tab on its confirm). */
const confirmBytes = computed(() => {
  const step = confirm.value
  if (step?.kind !== 'action' || !usage.value) return null
  return usage.value.categories.find((c) => c.id === step.category)?.reclaimableBytes ?? 0
})

const confirmTitle = computed(() => {
  const step = confirm.value
  if (!step) return ''
  if (step.kind === 'compact') return `Compact ${step.chat.name}'s chat history?`
  return CATEGORY_INFO[step.category].confirmTitle ?? ''
})

const confirmDescription = computed(() => {
  const step = confirm.value
  if (!step) return ''
  if (step.kind === 'compact') {
    return 'Rebuilds the database to give back free space. Nothing is deleted. Large histories can take a few seconds.'
  }
  const freed =
    confirmBytes.value === null
      ? 'Measuring what this frees…'
      : `This frees about ${formatDiskSize(confirmBytes.value)}.`
  return `${freed} ${CATEGORY_INFO[step.category].consequence ?? ''}`.trim()
})

const confirmLabel = computed(() => {
  const step = confirm.value
  if (!step) return ''
  return step.kind === 'compact' ? 'Compact' : (CATEGORY_INFO[step.category].actionLabel ?? 'OK')
})

/** Deletes data that doesn't come back on its own. */
const confirmDestroys = computed(() => {
  const step = confirm.value
  return step?.kind === 'action' && (step.category === 'chat' || step.category === 'backups')
})

// Measured each time the tab opens, never in the background.
onMounted(() => void refresh())
</script>
