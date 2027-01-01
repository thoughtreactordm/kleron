<template>
  <div class="space-y-3">
    <p class="type-section-label">Disk space and GPU memory</p>
    <div v-if="disk">
      <p class="text-xs text-muted">
        Models Kleron fetched use {{ formatGiB(disk.managedBytes)
        }}{{ disk.budgetBytes ? ` of ${formatGiB(disk.budgetBytes)}` : '' }}. Models you had before
        don't count.
        <template v-if="disk.freeBytes !== undefined">
          The drive has {{ formatGiB(disk.freeBytes) }} free.
        </template>
      </p>
      <UProgress
        v-if="disk.budgetBytes"
        class="mt-1"
        size="xs"
        :model-value="Math.min(100, Math.round((disk.managedBytes / disk.budgetBytes) * 100))"
        :color="disk.managedBytes > disk.budgetBytes ? 'error' : 'primary'"
      />
      <UButton
        v-if="disk.evictable.length > 0"
        class="mt-2"
        label="Free up space…"
        icon="i-tabler-trash"
        size="xs"
        variant="soft"
        color="neutral"
        @click="removeOpen = true"
      />
    </div>
    <UAlert
      v-if="catalog?.remote"
      color="warning"
      variant="subtle"
      title="Ollama runs on another machine, so only the budget applies. Kleron can't see its free disk space."
    />
    <UFormField
      v-for="key in NUMBER_KEYS"
      v-show="vis(key)"
      :id="settingRowId(key)"
      :key="key"
      :label="label(key)"
      :description="desc(key)"
    >
      <SettingControl
        :setting-key="key"
        control="input"
        :display-scale="1 / 1024"
        width-class="w-40"
      />
    </UFormField>
    <UFormField
      v-show="vis('ollama.evalAutoEvict')"
      :id="settingRowId('ollama.evalAutoEvict')"
      :label="label('ollama.evalAutoEvict')"
      :description="desc('ollama.evalAutoEvict')"
    >
      <USwitch v-model="autoEvict" />
    </UFormField>
    <OllamaRemoveDialog
      v-model:open="removeOpen"
      :models="disk?.evictable ?? []"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { watchDebounced } from '@vueuse/core'
import { formatGiB } from '@shared/catalog/budget'
import { useOllamaCatalog } from '@renderer/composables/useOllamaCatalog'
import { settingModel, useSettingsFields } from '@renderer/composables/useSettingsFields'
import { settingRowId } from '@renderer/composables/useSettingsItems'
import { useSettingsStore } from '@renderer/stores/settings'
import OllamaRemoveDialog from './OllamaRemoveDialog.vue'
import SettingControl from './SettingControl.vue'

const props = defineProps<{ filter?: Set<string> | null }>()

const { vis, label, desc } = useSettingsFields(props)
const { catalog, load } = useOllamaCatalog()
const settingsStore = useSettingsStore()

const NUMBER_KEYS = [
  'ollama.diskBudgetMiB',
  'ollama.diskReserveMiB',
  'ollama.hwfit.manualVramMiB'
] as const

const autoEvict = settingModel('ollama.evalAutoEvict')
const disk = computed(() => catalog.value?.disk)
const removeOpen = ref(false)

/** The fit column and the meter both depend on these. */
watchDebounced(
  () => NUMBER_KEYS.map((key) => settingsStore.get(key)),
  () => void load(),
  { debounce: 600 }
)
</script>
