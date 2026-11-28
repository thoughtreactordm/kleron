<template>
  <SettingsSection section="storage">
    <div
      v-show="anyVis('storage.usage')"
      class="space-y-3"
    >
      <div class="flex items-start gap-2">
        <div class="min-w-0 flex-1">
          <p class="type-item-title">
            <template v-if="usage">Kleron uses {{ formatDiskSize(usage.total) }}</template>
            <template v-else>Measuring…</template>
          </p>
          <p
            v-if="usage"
            class="text-xs text-muted break-all font-mono"
          >
            {{ usage.root }}
          </p>
        </div>
        <UTooltip text="Measure again">
          <UButton
            icon="i-lucide-refresh-cw"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="Measure again"
            :loading="loading"
            @click="refresh"
          />
        </UTooltip>
      </div>

      <UTable
        v-model:expanded="expanded"
        :data="rows"
        :columns="columns"
        :loading="loading && !usage"
        :get-row-id="(row: CategoryRow) => row.id"
        :ui="{
          root: 'rounded-md ring ring-default',
          thead: 'hidden',
          td: 'py-2 px-2 align-top whitespace-normal',
          tr: 'data-[expanded=true]:bg-elevated/50'
        }"
      >
        <template #category-cell="{ row }">
          <div class="flex min-w-0 items-start gap-1.5">
            <UButton
              v-if="canExpand(row.original.id)"
              icon="i-lucide-chevron-right"
              size="xs"
              color="neutral"
              variant="ghost"
              square
              :aria-label="`Show ${row.original.info.label} breakdown`"
              :ui="{
                leadingIcon: ['transition-transform', row.getIsExpanded() ? 'rotate-90' : '']
              }"
              @click="row.toggleExpanded()"
            />
            <UIcon
              v-else
              :name="row.original.info.icon"
              class="size-4 shrink-0 text-muted m-1.5"
            />
            <div class="min-w-0 flex-1">
              <p class="flex flex-wrap items-baseline gap-x-2">
                <span class="type-item-title">{{ row.original.info.label }}</span>
                <span class="text-xs tabular-nums text-muted">
                  {{ formatDiskSize(row.original.bytes) }}
                </span>
              </p>
              <p class="text-xs text-dimmed">
                {{ row.original.info.description }}
              </p>
              <UButton
                v-if="row.original.info.action"
                :label="row.original.info.actionLabel"
                size="xs"
                color="neutral"
                variant="subtle"
                class="mt-1.5"
                :disabled="row.original.reclaimableBytes === 0"
                :loading="busy.has(row.original.info.action)"
                @click="requestAction(row.original.id)"
              />
            </div>
          </div>
        </template>

        <template #expanded="{ row }">
          <StorageChatList
            v-if="row.original.id === 'chat'"
            :chats="usage?.chats ?? []"
          />
          <div
            v-else-if="row.original.id === 'speech'"
            class="divide-y divide-default pl-8"
          >
            <div
              v-for="model in usage?.speechModels ?? []"
              :key="model.file"
              class="flex items-center gap-2 py-1.5 text-sm"
            >
              <span class="min-w-0 flex-1 truncate font-mono text-xs">{{ model.file }}</span>
              <UBadge
                v-if="model.file === voiceModelFile"
                label="Used by Voice"
                size="sm"
                color="primary"
                variant="subtle"
              />
              <span class="tabular-nums text-muted">{{ formatDiskSize(model.bytes) }}</span>
            </div>
          </div>
        </template>
      </UTable>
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
import { computed, onMounted, ref } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import type { StorageCategoryId, StorageCategoryUsage } from '@shared/storage'
import { formatDiskSize } from '@shared/storage'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { useSettingsStore } from '@renderer/stores/settings'
import { CATEGORY_INFO, useStorage } from '@renderer/composables/useStorage'
import SettingsSection from './SettingsSection.vue'
import StorageChatList from './StorageChatList.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { anyVis } = useSettingsFields(props)
const settingsStore = useSettingsStore()
const { usage, loading, confirm, busy, refresh, requestAction, runConfirmed } = useStorage()

type CategoryRow = StorageCategoryUsage & { info: (typeof CATEGORY_INFO)[StorageCategoryId] }

const rows = computed<CategoryRow[]>(() =>
  (usage.value?.categories ?? []).map((c) => ({ ...c, info: CATEGORY_INFO[c.id] }))
)

// One column, no header: the Settings pane is narrow, so size and action stack under the label.
const columns: TableColumn<CategoryRow>[] = [{ id: 'category' }]

const expanded = ref<Record<string, boolean>>({})

function canExpand(id: StorageCategoryId): boolean {
  if (id === 'chat') return (usage.value?.chats.length ?? 0) > 0
  if (id === 'speech') return (usage.value?.speechModels.length ?? 0) > 0
  return false
}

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
