<template>
  <!-- Decision transports (spec-settings-routing RS12): the second ordered list, after the
       tier ladder. Only the order of the transports that are on is stored, so those rows
       drag; the ones that are off sit below until switched on. -->
  <div
    v-show="
      anyVis('decision.transports', 'typesafe.apiKey', 'decision.timeoutMs', 'decision.model')
    "
    class="mt-8"
  >
    <div
      v-show="anyVis('decision.transports', 'typesafe.apiKey')"
      :id="settingRowId('decision.transports')"
      class="space-y-3"
    >
      <div class="flex items-end justify-between gap-4">
        <div>
          <p class="type-section-label">Decision transports</p>
          <p class="text-xs text-muted">
            TypeSafe's Jev model answers the typed questions routing asks. Transports are tried top
            to bottom; the first with a key that answers in time wins. Vercel AI Gateway and
            OpenRouter keys are set under Providers.
          </p>
        </div>
        <UButton
          label="Test routing"
          icon="i-lucide-route"
          size="sm"
          variant="subtle"
          class="shrink-0"
          :loading="testing === 'all'"
          :disabled="testing !== null && testing !== 'all'"
          @click="runTest()"
        />
      </div>

      <UCard :ui="{ body: 'p-0 sm:p-0' }">
        <ol
          class="py-1.5 transition-colors"
          :class="dnd.dropGroup.value === 'on' && dnd.dropIndex.value === null && 'bg-primary/5'"
          @dragover="dnd.onGroupOver($event, 'on')"
          @drop="dnd.onDrop"
        >
          <li
            v-for="row in rows"
            :key="row.id"
            class="group hover:bg-elevated/50"
            :class="[
              row.index !== null &&
                dnd.dropGroup.value === 'on' &&
                dnd.dropIndex.value === row.index &&
                'shadow-[inset_0_2px_0_var(--ui-primary)]',
              dnd.dragging.value === row.id && 'opacity-40'
            ]"
            @dragover="row.index !== null && dnd.onRowOver($event, 'on', row.index)"
            @drop="dnd.onDrop"
          >
            <div
              :draggable="row.enabled"
              class="flex items-center gap-2 pl-2 pr-1.5 py-1"
              @dragstart="dnd.onDragStart($event, row.id)"
              @dragend="dnd.endDrag"
            >
              <UIcon
                name="i-lucide-grip-vertical"
                class="size-4 shrink-0"
                :class="row.enabled ? 'text-dimmed cursor-grab' : 'invisible'"
              />
              <span class="w-4 text-xs text-dimmed tabular-nums shrink-0">{{
                row.index !== null ? row.index + 1 : ''
              }}</span>
              <USwitch
                :model-value="row.enabled"
                size="sm"
                :aria-label="`Use ${row.label}`"
                @update:model-value="toggle(row.id, $event)"
              />
              <span
                class="text-sm truncate"
                :class="!row.enabled && 'text-muted'"
                >{{ row.label }}</span
              >
              <!-- Only problems show on the row, as on the ladder (RS9). -->
              <UTooltip
                v-if="!row.keyed"
                text="Skipped until its key is set."
              >
                <UBadge
                  label="no key"
                  color="warning"
                  variant="subtle"
                  size="sm"
                  class="shrink-0"
                />
              </UTooltip>
              <span class="flex-1" />
              <UButton
                label="Test"
                size="xs"
                color="neutral"
                variant="outline"
                :loading="testing === row.id"
                :disabled="!row.keyed || (testing !== null && testing !== row.id)"
                @click="runTest(row.id)"
              />
              <UDropdownMenu
                :items="rowMenu(row)"
                :content="{ align: 'end' }"
              >
                <UButton
                  icon="i-lucide-ellipsis"
                  variant="ghost"
                  color="neutral"
                  size="xs"
                  class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                  :aria-label="`Actions for ${row.label}`"
                />
              </UDropdownMenu>
            </div>
            <!-- TypeSafe's key lives on its transport row (spec-settings-providers PR10). -->
            <div
              v-if="row.id === 'typesafe'"
              :id="settingRowId('typesafe.apiKey')"
              class="pl-14 pr-3 pb-2.5 pt-1"
            >
              <SecretInput
                secret-key="typesafe.apiKey"
                placeholder="Paste TypeSafe API key"
                :aria-label="label('typesafe.apiKey')"
              />
            </div>
          </li>
        </ol>
      </UCard>
      <p class="text-xs text-muted">
        A row's Test checks only that transport, allowing up to 20 s. Test routing sends one sample
        decision through the order above with the timeout below, as a real decision would.
      </p>

      <UAlert
        v-if="testView"
        :color="testView.ok ? 'success' : 'error'"
        variant="subtle"
        :icon="testView.ok ? 'i-lucide-circle-check' : 'i-lucide-circle-x'"
        :title="testView.title"
        close
        @update:open="testResult = null"
      >
        <template #description>
          <ul class="text-xs space-y-0.5">
            <li
              v-for="line in testView.lines"
              :key="line"
            >
              {{ line }}
            </li>
          </ul>
        </template>
      </UAlert>
    </div>

    <UFormField
      v-show="vis('decision.timeoutMs')"
      :id="settingRowId('decision.timeoutMs')"
      class="mt-6"
      :label="label('decision.timeoutMs')"
      :description="desc('decision.timeoutMs')"
    >
      <UInput
        :model-value="timeoutMs"
        type="number"
        :min="250"
        :max="60000"
        :step="250"
        class="w-32"
        @update:model-value="setTimeoutMs($event)"
      />
    </UFormField>
    <UFormField
      v-show="vis('decision.model')"
      :id="settingRowId('decision.model')"
      :label="label('decision.model')"
      :description="desc('decision.model')"
    >
      <UInput
        v-model="model"
        placeholder="jev-latest"
        class="w-64"
      />
    </UFormField>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { settingRowId } from '@renderer/composables/useSettingsItems'
import { useSecretsStatus } from '@renderer/composables/useSecretsStatus'
import { useOrderedGroups } from '@renderer/composables/useOrderedGroups'
import type { SecretSettingKey } from '@shared/settings/secrets'
import {
  DECISION_TRANSPORT_IDS,
  type DecisionAnswer,
  type DecisionTestOutcome,
  type DecisionTransportId
} from '@shared/decision/types'
import SecretInput from './SecretInput.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const secretsStatus = useSecretsStatus()

const META: Record<DecisionTransportId, { label: string; secretKey: SecretSettingKey }> = {
  typesafe: { label: 'TypeSafe (direct)', secretKey: 'typesafe.apiKey' },
  'vercel-gateway': { label: 'Vercel AI Gateway', secretKey: 'vercelGateway.apiKey' },
  openrouter: { label: 'OpenRouter', secretKey: 'openrouter.apiKey' }
}

/** The transports that are on, in the order they are tried. */
const enabled = computed(() =>
  ((settingsStore.get('decision.transports') as DecisionTransportId[]) ?? []).filter(
    (id) => id in META
  )
)

function save(next: DecisionTransportId[]): void {
  void settingsStore.set('decision.transports', [...next])
}

/** One group: the stored order. Drag and the row menu share its move rule. */
const dnd = useOrderedGroups<'on'>({
  groups: () => ({ on: enabled.value }),
  save: (next) => save(next.on as DecisionTransportId[]),
  groupLabel: () => 'On'
})

interface TransportRow {
  id: DecisionTransportId
  label: string
  enabled: boolean
  keyed: boolean
  /** Position in the stored order; null while off. */
  index: number | null
}

const rows = computed<TransportRow[]>(() => {
  const off = DECISION_TRANSPORT_IDS.filter((id) => !enabled.value.includes(id))
  return [...enabled.value, ...off].map((id) => {
    const index = enabled.value.indexOf(id)
    return {
      id,
      label: META[id].label,
      enabled: index >= 0,
      keyed: secretsStatus.value?.configured[META[id].secretKey] === true,
      index: index >= 0 ? index : null
    }
  })
})

function toggle(id: DecisionTransportId, on: boolean): void {
  const rest = enabled.value.filter((t) => t !== id)
  save(on ? [...rest, id] : rest)
}

/** Move up / Move down from the shared menu, then the switch's own action. */
function rowMenu(row: TransportRow): DropdownMenuItem[][] {
  if (row.index === null) {
    return [[{ label: 'Turn on', icon: 'i-lucide-power', onSelect: () => toggle(row.id, true) }]]
  }
  const [moves] = dnd.rowMenu('on', row.index)
  return [
    moves,
    [{ label: 'Turn off', icon: 'i-lucide-power-off', onSelect: () => toggle(row.id, false) }]
  ]
}

// ── Test ──────────────────────────────────────────────────────────────────

const testing = ref<DecisionTransportId | 'all' | null>(null)
const testResult = ref<{
  scope: DecisionTransportId | 'all'
  outcome: DecisionTestOutcome
} | null>(null)

/** The outcome, failure included, shows in the alert below the list. */
async function runTest(transport?: DecisionTransportId): Promise<void> {
  const scope = transport ?? 'all'
  testing.value = scope
  testResult.value = null
  try {
    testResult.value = { scope, outcome: await window.api.decisionTest(transport) }
  } catch (err) {
    testResult.value = {
      scope,
      outcome: {
        failures: [],
        durationMs: 0,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  } finally {
    testing.value = null
  }
}

function formatAnswer(id: string, a: DecisionAnswer): string {
  if (a.type === 'choice')
    return `${id}: ${a.choice} (${Math.round(a.confidence * 100)}% confident)`
  if (a.type === 'score') return `${id}: level ${a.level} (score ${a.score.toFixed(2)})`
  return `${id}: ${Math.round(a.probability * 100)}% yes`
}

const testView = computed(() => {
  const test = testResult.value
  if (!test) return null
  const { outcome, scope } = test
  const name = (id: DecisionTransportId): string => META[id].label
  const failureLines = outcome.failures.map(
    (f) => `${name(f.transport)} failed (${f.code}): ${f.message}`
  )
  const r = outcome.result
  if (!r) {
    return {
      ok: false,
      title: scope === 'all' ? 'No transport answered' : `${name(scope)} did not answer`,
      lines: outcome.error ? [outcome.error, ...failureLines] : failureLines
    }
  }
  return {
    ok: true,
    title: `Answered by ${name(r.transport)} in ${r.durationMs} ms (model ${r.model})`,
    lines: [
      ...failureLines,
      ...Object.entries(r.answers).map(([id, a]) => formatAnswer(id, a)),
      [
        r.usage ? `${r.usage.inputTokens} input tokens` : null,
        r.costUsd !== undefined ? `$${r.costUsd.toFixed(6)}` : 'cost not reported'
      ]
        .filter(Boolean)
        .join(' · ')
    ]
  }
})

// ── Timeout and model ─────────────────────────────────────────────────────

const timeoutMs = computed(() => settingsStore.get('decision.timeoutMs') as number)

function setTimeoutMs(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  void settingsStore.set('decision.timeoutMs', Math.min(60_000, Math.max(250, n)))
}

const model = computed({
  get: () => settingsStore.get('decision.model') as string,
  set: (v: string) => void settingsStore.set('decision.model', v)
})
</script>
