<template>
  <SettingsSection section="delegation">
    <div
      v-show="
        anyVis(
          'agents.delegator.enabled',
          'agents.delegator.defaultDelegate',
          'agents.delegator.assertiveness',
          'agents.delegator.allowBash',
          'agents.delegator.commandAllowlist',
          'agents.delegator.timeoutMinutes',
          'agents.delegator.idleTimeoutSeconds',
          'agents.delegator.maxIterations',
          'agents.delegator.onStop'
        )
      "
      class="space-y-6"
    >
      <UFormField
        v-show="vis('agents.delegator.enabled')"
        :label="label('agents.delegator.enabled')"
        description="Expose the delegate tools (kleron_delegate / _await / _status / _cancel) so an orchestrating agent can offload bounded subtasks (read-and-digest, or authoring a file) to a cheaper model — protecting its own context and tuning cost/latency."
      >
        <template #hint>
          <SettingTierBadge setting-key="agents.delegator.enabled" />
        </template>
        <USwitch v-model="delegatorEnabled" />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.defaultDelegate')"
        :label="label('agents.delegator.defaultDelegate')"
        description="Used when a kleron_delegate call omits an explicit model. Choose an installed Ollama model or a Claude tier; per-call overrides still win."
      >
        <USelect
          v-model="delegatorDefaultDelegate"
          :items="delegateModelItems"
          value-key="value"
          :disabled="!delegatorEnabled"
          class="w-64"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.assertiveness')"
        :label="label('agents.delegator.assertiveness')"
        description="How hard to push a Claude orchestrator toward the delegate tools. Claude ignores tool descriptions, so this system-prompt steer is the real lever. Force also disables Claude's native subagent (Task) tool so delegation is the only offload path. Does not affect Ollama/Codex."
      >
        <USelect
          v-model="delegatorAssertiveness"
          :items="assertivenessItems"
          value-key="value"
          :disabled="!delegatorEnabled"
          class="w-64"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.allowBash')"
        :label="label('agents.delegator.allowBash')"
        description="Let delegates run shell commands (the `bash` tool, or Cascade's native run_command for Antigravity delegates). Off → every command is refused with an explanatory message. On → the shell is still governed: only the allowlist below, one plain command per call, no shell operators, no paths outside the project, and never git, rm, curl, interpreters or package installs. Delegates can always read, create and edit files inside the project root."
      >
        <USwitch
          v-model="delegatorAllowBash"
          :disabled="!delegatorEnabled"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.commandAllowlist')"
        :label="label('agents.delegator.commandAllowlist')"
        description="Commands a delegate may run, matched as a prefix at a token boundary (so `npx vitest run` covers `npx vitest run src/foo.test.ts`). Tune to your risk tolerance: add scripts delegates should verify with, or remove the ones that rewrite files (`npm run format`, `npx prettier --write`). The hard denials (git, gh, rm, curl, wget, node, python, shells, npm install) and the no-operator / in-project-path rules always apply on top. An empty list allows nothing."
      >
        <div class="flex flex-col gap-2">
          <UInputTags
            v-model="delegatorCommandAllowlist"
            placeholder="npm run lint"
            icon="i-lucide-terminal"
            add-on-blur
            :disabled="!delegatorEnabled || !delegatorAllowBash"
            class="w-full"
          />
          <div>
            <UButton
              variant="ghost"
              size="xs"
              icon="i-lucide-rotate-ccw"
              :disabled="!delegatorEnabled || !delegatorAllowBash || commandAllowlistIsDefault"
              @click="resetCommandAllowlist"
            >
              Reset to defaults
            </UButton>
          </div>
        </div>
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.timeoutMinutes')"
        :label="label('agents.delegator.timeoutMinutes')"
        description="The longest one delegate job may run, however busy it is. A call that asks for a shorter timeout still gets it. The idle timeout below is what stops a stuck delegate, so this can stay generous. Default: 30"
      >
        <UInput
          :model-value="delegatorTimeoutMinutes"
          type="number"
          :min="1"
          :max="240"
          :step="5"
          :disabled="!delegatorEnabled"
          class="w-32"
          @update:model-value="setDelegatorTimeoutMinutes($event)"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.idleTimeoutSeconds')"
        :label="label('agents.delegator.idleTimeoutSeconds')"
        description="Stop a delegate that has shown no activity (streamed output, tool calls, CLI events) for this long. Ollama, OpenRouter and Vercel Gateway delegates pause the check while a tool runs. Claude, Codex, Cursor and Antigravity delegates cannot, so raise this if they run long shell commands. 0 turns the check off. Default: 300"
      >
        <UInput
          :model-value="delegatorIdleTimeoutSeconds"
          type="number"
          :min="0"
          :max="3600"
          :step="30"
          :disabled="!delegatorEnabled"
          class="w-32"
          @update:model-value="setDelegatorIdleTimeoutSeconds($event)"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.maxIterations')"
        :label="label('agents.delegator.maxIterations')"
        description="How many rounds of tool calls an Ollama, OpenRouter or Vercel Gateway delegate may take. At the limit it gets one last turn without tools to answer from what it has gathered. Default: 10"
      >
        <UInput
          :model-value="delegatorMaxIterations"
          type="number"
          :min="1"
          :max="50"
          :step="1"
          :disabled="!delegatorEnabled"
          class="w-32"
          @update:model-value="setDelegatorMaxIterations($event)"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.onStop')"
        :label="label('agents.delegator.onStop')"
        description="What pressing Stop does to the delegate jobs that chat started. Cancel all aborts running jobs and drops queued ones. Cancel queued lets running jobs finish but starts no more. Keep leaves every job running. Pushing a queued message never cancels delegates."
      >
        <USelect
          v-model="delegatorOnStop"
          :items="onStopItems"
          value-key="value"
          :disabled="!delegatorEnabled"
          class="w-64"
        />
      </UFormField>
    </div>

    <div
      v-show="anyVis('decision.transports', 'decision.timeoutMs', 'decision.model')"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-1">Routing Decisions (Jev)</p>
      <p class="text-xs text-muted mb-4">
        TypeSafe's Jev model answers typed questions (choice / score / yes-no) for features such as
        delegate routing. The first transport with a key that answers in time wins; keys are set
        under Providers &amp; Keys.
      </p>
      <UCard>
        <div class="space-y-4">
          <div v-show="vis('decision.transports')">
            <label class="block type-item-title mb-1">{{ label('decision.transports') }}</label>
            <div class="space-y-1">
              <div
                v-for="(row, i) in decisionTransportRows"
                :key="row.id"
                class="flex items-center gap-2"
              >
                <USwitch
                  :model-value="row.enabled"
                  size="sm"
                  @update:model-value="toggleDecisionTransport(row.id, $event)"
                />
                <span
                  class="text-sm flex-1"
                  :class="row.enabled ? '' : 'text-muted'"
                >
                  {{ row.label }}
                </span>
                <UBadge
                  :color="row.keyed ? 'success' : 'neutral'"
                  variant="subtle"
                  size="sm"
                >
                  {{ row.keyed ? 'Key set' : 'No key' }}
                </UBadge>
                <UButton
                  label="Test"
                  size="xs"
                  color="neutral"
                  variant="outline"
                  :loading="decisionTesting === row.id"
                  :disabled="!row.keyed || (decisionTesting !== null && decisionTesting !== row.id)"
                  @click="runDecisionTest(row.id)"
                />
                <UButton
                  icon="i-lucide-arrow-up"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  aria-label="Move up"
                  :disabled="!row.enabled || i === 0"
                  @click="moveDecisionTransport(row.id, -1)"
                />
                <UButton
                  icon="i-lucide-arrow-down"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  aria-label="Move down"
                  :disabled="!row.enabled || i === decisionTransports.length - 1"
                  @click="moveDecisionTransport(row.id, 1)"
                />
              </div>
            </div>
            <p class="text-xs text-muted mt-1">
              Tried top to bottom. Transports without a key are skipped. A row's Test checks only
              that transport, allowing up to 20 s.
            </p>
            <div class="flex items-center gap-2 mt-3">
              <UButton
                label="Test routing"
                icon="i-lucide-route"
                size="sm"
                color="neutral"
                variant="outline"
                :loading="decisionTesting === 'all'"
                :disabled="decisionTesting !== null && decisionTesting !== 'all'"
                @click="runDecisionTest()"
              />
              <span class="text-xs text-muted">
                Sends one sample decision through the order above with the timeout below, just as a
                real decision would.
              </span>
            </div>
            <UAlert
              v-if="decisionTestView"
              class="mt-3"
              :color="decisionTestView.ok ? 'success' : 'error'"
              variant="subtle"
              :icon="decisionTestView.ok ? 'i-lucide-circle-check' : 'i-lucide-circle-x'"
              :title="decisionTestView.title"
              close
              @update:open="decisionTestResult = null"
            >
              <template #description>
                <ul class="text-xs space-y-0.5">
                  <li
                    v-for="line in decisionTestView.lines"
                    :key="line"
                  >
                    {{ line }}
                  </li>
                </ul>
              </template>
            </UAlert>
          </div>
          <div v-show="vis('decision.timeoutMs')">
            <label class="block type-item-title mb-1">{{ label('decision.timeoutMs') }}</label>
            <UInput
              :model-value="decisionTimeoutMs"
              type="number"
              size="sm"
              :min="250"
              :max="60000"
              :step="250"
              class="w-40"
              @update:model-value="setDecisionTimeoutMs($event)"
            />
            <p class="text-xs text-muted mt-1">
              How long one transport gets to answer. Jev is often fast (~250 ms) but sometimes takes
              5–18 s. A decision that is late is worth less than a local fallback. Default: 1500
            </p>
          </div>
          <div v-show="vis('decision.model')">
            <label class="block type-item-title mb-1">{{ label('decision.model') }}</label>
            <UInput
              :model-value="settingsStore.get('decision.model') as string"
              size="sm"
              placeholder="jev-latest"
              class="w-60"
              @update:model-value="settingsStore.set('decision.model', $event)"
            />
            <p class="text-xs text-muted mt-1">Default: jev-latest</p>
          </div>
        </div>
      </UCard>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { useSecretsStatus } from '@renderer/composables/useSecretsStatus'
import type { DelegateStopPolicy, DelegatorAssertiveness } from '@shared/settings/types'
import type { SecretSettingKey } from '@shared/settings/secrets'
import {
  DECISION_TRANSPORT_IDS,
  type DecisionAnswer,
  type DecisionTestOutcome,
  type DecisionTransportId
} from '@shared/decision/types'
import {
  DEFAULT_DELEGATE_COMMAND_ALLOWLIST,
  normalizeCommandAllowlist
} from '@shared/delegate/commandAllowlist'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const secretsStatus = useSecretsStatus()

// ── Delegator ─────────────────────────────────────────────────────────────────

const delegatorEnabled = computed({
  get: () => settingsStore.get('agents.delegator.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('agents.delegator.enabled', v)
})

// Reka UI's Select reserves the empty string for the cleared/placeholder state,
// so the "none" choice needs a non-empty sentinel mapped to '' on the way in/out.
const DELEGATE_NONE = '__none__'
const delegatorDefaultDelegate = computed({
  get: () => (settingsStore.get('agents.delegator.defaultDelegate') as string) || DELEGATE_NONE,
  set: (v: string) =>
    settingsStore.set('agents.delegator.defaultDelegate', v === DELEGATE_NONE ? '' : v)
})

const delegatorAssertiveness = computed({
  get: () => settingsStore.get('agents.delegator.assertiveness') as DelegatorAssertiveness,
  set: (v: DelegatorAssertiveness) => settingsStore.set('agents.delegator.assertiveness', v)
})
const delegatorAllowBash = computed({
  get: () => settingsStore.get('agents.delegator.allowBash') as boolean,
  set: (v: boolean) => settingsStore.set('agents.delegator.allowBash', v)
})

// The stored list is normalized on the way out (trim, dedupe, drop empties) so
// what the tag editor shows is exactly what `commandPolicy` will match on.
const delegatorCommandAllowlist = computed({
  get: () =>
    normalizeCommandAllowlist(settingsStore.get('agents.delegator.commandAllowlist')) ?? [
      ...DEFAULT_DELEGATE_COMMAND_ALLOWLIST
    ],
  set: (v: string[]) =>
    settingsStore.set('agents.delegator.commandAllowlist', normalizeCommandAllowlist(v) ?? [])
})
const commandAllowlistIsDefault = computed(
  () =>
    delegatorCommandAllowlist.value.length === DEFAULT_DELEGATE_COMMAND_ALLOWLIST.length &&
    delegatorCommandAllowlist.value.every(
      (entry, i) => entry === DEFAULT_DELEGATE_COMMAND_ALLOWLIST[i]
    )
)
function resetCommandAllowlist(): void {
  delegatorCommandAllowlist.value = [...DEFAULT_DELEGATE_COMMAND_ALLOWLIST]
}

const delegatorTimeoutMinutes = computed(
  () => settingsStore.get('agents.delegator.timeoutMinutes') as number
)
function setDelegatorTimeoutMinutes(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  settingsStore.set('agents.delegator.timeoutMinutes', Math.min(240, Math.max(1, n)))
}

const delegatorIdleTimeoutSeconds = computed(
  () => settingsStore.get('agents.delegator.idleTimeoutSeconds') as number
)
function setDelegatorIdleTimeoutSeconds(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  settingsStore.set('agents.delegator.idleTimeoutSeconds', Math.min(3600, Math.max(0, n)))
}

const delegatorMaxIterations = computed(
  () => settingsStore.get('agents.delegator.maxIterations') as number
)
function setDelegatorMaxIterations(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  settingsStore.set('agents.delegator.maxIterations', Math.min(50, Math.max(1, n)))
}

const assertivenessItems: { label: string; value: DelegatorAssertiveness }[] = [
  { label: 'Suggest — expose tools, no push', value: 'suggest' },
  { label: 'Encourage — soft "prefer delegating"', value: 'encourage' },
  { label: 'Insist — imperative "you MUST delegate"', value: 'insist' },
  { label: 'Force — imperative + disable native subagents', value: 'force' }
]

const delegatorOnStop = computed({
  get: () => settingsStore.get('agents.delegator.onStop') as DelegateStopPolicy,
  set: (v: DelegateStopPolicy) => settingsStore.set('agents.delegator.onStop', v)
})
const onStopItems: { label: string; value: DelegateStopPolicy }[] = [
  { label: 'Cancel all — running and queued', value: 'cancel-all' },
  { label: 'Cancel queued — let running jobs finish', value: 'cancel-queued' },
  { label: 'Keep — leave delegates running', value: 'keep' }
]

// Delegate-model options: Ollama (installed) + Claude tiers from the agent
// catalog — the only brands with a runner today (design Q1). Value is the
// brand-qualified delegate id (`<brand>:<model>`) resolveDelegateModel expects.
const { agents, isAgentAvailable } = useAgentConfig()
const DELEGATE_BRAND_LABELS: Record<string, string> = { ollama: 'Ollama', claude: 'Claude' }
const delegateModelItems = computed(() => {
  const options = agents.value
    .filter((a) => a.brand === 'ollama' || a.brand === 'claude')
    .map((a) => {
      const available = isAgentAvailable(a)
      const brandLabel = DELEGATE_BRAND_LABELS[a.brand as string] ?? a.brand
      return {
        label: `${brandLabel} · ${a.label}${available ? '' : ' · not installed'}`,
        value: `${a.brand}:${a.model}`,
        disabled: !available
      }
    })
  return [{ label: 'None (require a per-call model)', value: DELEGATE_NONE }, ...options]
})

// ── Routing decisions (Jev) ───────────────────────────────────────────────────

const DECISION_TRANSPORT_META: Record<
  DecisionTransportId,
  { label: string; secretKey: SecretSettingKey }
> = {
  typesafe: { label: 'TypeSafe (direct)', secretKey: 'typesafe.apiKey' },
  'vercel-gateway': { label: 'Vercel AI Gateway', secretKey: 'vercelGateway.apiKey' },
  openrouter: { label: 'OpenRouter', secretKey: 'openrouter.apiKey' }
}

const decisionTransports = computed(
  () => (settingsStore.get('decision.transports') as DecisionTransportId[]) ?? []
)

// Enabled transports in their configured order, then the disabled ones.
const decisionTransportRows = computed(() => {
  const enabled = decisionTransports.value.filter((id) => id in DECISION_TRANSPORT_META)
  const disabled = DECISION_TRANSPORT_IDS.filter((id) => !enabled.includes(id))
  return [...enabled, ...disabled].map((id) => ({
    id,
    label: DECISION_TRANSPORT_META[id].label,
    enabled: enabled.includes(id),
    keyed: secretsStatus.value?.configured[DECISION_TRANSPORT_META[id].secretKey] === true
  }))
})

function toggleDecisionTransport(id: DecisionTransportId, on: boolean): void {
  const current = decisionTransports.value.filter((t) => t !== id)
  settingsStore.set('decision.transports', on ? [...current, id] : current)
}

function moveDecisionTransport(id: DecisionTransportId, delta: -1 | 1): void {
  const next = [...decisionTransports.value]
  const from = next.indexOf(id)
  const to = from + delta
  if (from < 0 || to < 0 || to >= next.length) return
  ;[next[from], next[to]] = [next[to], next[from]]
  settingsStore.set('decision.transports', next)
}

const decisionTesting = ref<DecisionTransportId | 'all' | null>(null)
const decisionTestResult = ref<{
  scope: DecisionTransportId | 'all'
  outcome: DecisionTestOutcome
} | null>(null)

async function runDecisionTest(transport?: DecisionTransportId): Promise<void> {
  const scope = transport ?? 'all'
  decisionTesting.value = scope
  decisionTestResult.value = null
  try {
    decisionTestResult.value = { scope, outcome: await window.api.decisionTest(transport) }
  } catch (err) {
    decisionTestResult.value = {
      scope,
      outcome: {
        failures: [],
        durationMs: 0,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  } finally {
    decisionTesting.value = null
  }
}

function formatDecisionAnswer(id: string, a: DecisionAnswer): string {
  if (a.type === 'choice')
    return `${id}: ${a.choice} (${Math.round(a.confidence * 100)}% confident)`
  if (a.type === 'score') return `${id}: level ${a.level} (score ${a.score.toFixed(2)})`
  return `${id}: ${Math.round(a.probability * 100)}% yes`
}

const decisionTestView = computed(() => {
  const test = decisionTestResult.value
  if (!test) return null
  const { outcome, scope } = test
  const transportLabel = (id: DecisionTransportId): string => DECISION_TRANSPORT_META[id].label
  const failureLines = outcome.failures.map(
    (f) => `${transportLabel(f.transport)} failed (${f.code}): ${f.message}`
  )
  const r = outcome.result
  if (!r) {
    return {
      ok: false,
      title: scope === 'all' ? 'No transport answered' : `${transportLabel(scope)} did not answer`,
      lines: outcome.error ? [outcome.error, ...failureLines] : failureLines
    }
  }
  return {
    ok: true,
    title: `Answered by ${transportLabel(r.transport)} in ${r.durationMs} ms (model ${r.model})`,
    lines: [
      ...failureLines,
      ...Object.entries(r.answers).map(([id, a]) => formatDecisionAnswer(id, a)),
      [
        r.usage ? `${r.usage.inputTokens} input tokens` : null,
        r.costUsd !== undefined ? `$${r.costUsd.toFixed(6)}` : 'cost not reported'
      ]
        .filter(Boolean)
        .join(' · ')
    ]
  }
})

const decisionTimeoutMs = computed(() => settingsStore.get('decision.timeoutMs') as number)

function setDecisionTimeoutMs(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  settingsStore.set('decision.timeoutMs', Math.min(60_000, Math.max(250, n)))
}
</script>
