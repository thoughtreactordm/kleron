<template>
  <div ref="root">
    <div
      v-for="group in groups"
      :key="group.title"
      class="mb-4 last:mb-0"
    >
      <p class="type-section-label mb-1">{{ group.title }}</p>
      <p class="mb-2 text-xs text-muted">
        {{ group.blurb }}
      </p>
      <ul class="fx-card divide-y divide-default rounded-lg ring ring-default">
        <li
          v-for="row in group.rows"
          :key="row.id"
          :data-model="row.id"
          tabindex="-1"
          class="space-y-2 px-4 py-3"
          :class="{ 'bg-primary/10': row.id === shownModel?.id }"
        >
          <div class="flex flex-wrap items-center gap-2">
            <span class="type-item-title font-mono">{{ row.id }}</span>
            <UBadge
              :label="TRUST_LABELS[row.trust]"
              :color="row.trust === 'load-only' ? 'neutral' : 'warning'"
              variant="subtle"
              size="sm"
            />
            <span class="text-xs text-muted">
              {{ row.sizeBytes ? formatGiB(row.sizeBytes) : 'Unknown size' }}
              <template v-if="row.digest"> · version {{ row.digest.slice(0, 12) }}</template>
            </span>
          </div>
          <ul class="space-y-1 text-xs">
            <li
              v-for="note in row.ledger?.notes ?? []"
              :key="note"
            >
              {{ note }}
            </li>
            <li
              v-for="flag in row.ledger?.flags ?? []"
              :key="flag.code"
              class="text-warning"
            >
              {{ flag.label }}: <span class="font-mono">{{ flag.excerpt }}</span>
            </li>
            <li
              v-if="(row.ledger?.flags ?? []).length === 0"
              class="text-muted"
            >
              {{
                row.ledger?.templateHash
                  ? "Kleron found no known warning signs in its text. That doesn't mean it is harmless."
                  : "Kleron hasn't read this model's text yet."
              }}
            </li>
          </ul>
          <div class="flex flex-wrap gap-2">
            <UDropdownMenu
              v-if="row.trust !== 'blocked'"
              :items="levelsFor(row)"
              :content="{ align: 'start' }"
              :ui="{ content: 'min-w-72', itemDescription: 'whitespace-normal' }"
            >
              <UButton
                label="Allow…"
                :aria-label="`Allow… for ${row.id}`"
                trailing-icon="i-tabler-chevron-down"
                size="xs"
                variant="soft"
                :disabled="busy === row.id"
              />
            </UDropdownMenu>
            <UButton
              label="Delete…"
              :aria-label="`Delete… ${row.id}`"
              :disabled="busy === row.id"
              icon="i-tabler-trash"
              size="xs"
              variant="ghost"
              color="error"
              @click="askRemove(row)"
            />
          </div>
        </li>
      </ul>
    </div>
    <OllamaRemoveDialog
      v-model:open="removeOpen"
      :models="removing"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { formatGiB } from '@shared/catalog/budget'
import type { CatalogRow, EvictionCandidate, LedgerTrust } from '@shared/catalog/types'
import { useOllamaCatalog } from '@renderer/composables/useOllamaCatalog'
import { TRUST_LABELS } from '@renderer/utils/ollamaCatalogText'
import OllamaRemoveDialog from './OllamaRemoveDialog.vue'

const { quarantined, setTrust, shownModel } = useOllamaCatalog()

const groups = computed(() =>
  [
    {
      title: 'Needs your review',
      blurb:
        "Kleron won't run a quarantined model. Other programs that use the same Ollama still can.",
      rows: quarantined.value.filter((r) => r.trust !== 'load-only')
    },
    {
      title: 'Allowed to chat, not to use tools',
      blurb: 'These models can chat, but Kleron will not let them use tools.',
      rows: quarantined.value.filter((r) => r.trust === 'load-only')
    }
  ].filter((g) => g.rows.length > 0)
)

const root = useTemplateRef('root')
const busy = ref('')
const removeOpen = ref(false)
const removing = ref<EvictionCandidate[]>([])

function levelsFor(row: CatalogRow): DropdownMenuItem[][] {
  const item = (label: string, description: string, level: LedgerTrust): DropdownMenuItem => ({
    label,
    description,
    disabled: row.trust === level,
    onSelect: () => void trust(row, level)
  })
  return [
    [
      item('Chat only', "It can answer, and can't touch files or run commands.", 'load-only'),
      item('Chat and tools', 'It can also read, edit and run commands in your project.', 'tools')
    ],
    [item('Quarantine', "Kleron won't run it.", 'quarantined')]
  ]
}

async function trust(row: CatalogRow, level: LedgerTrust): Promise<void> {
  busy.value = row.id
  await setTrust(row, level)
  busy.value = ''
  await nextTick()
  // The menu that was used is gone, which would send keyboard users back to the page top.
  const focused = document.activeElement
  if (focused?.isConnected && !focused.contains(root.value)) return
  const rows = [...(root.value?.querySelectorAll<HTMLElement>('[data-model]') ?? [])]
  ;(rows.find((el) => el.dataset.model === row.id) ?? rows[0])?.focus()
}

function askRemove(row: CatalogRow): void {
  removing.value = [{ model: row.id, sizeBytes: row.sizeBytes ?? 0 }]
  removeOpen.value = true
}
</script>
