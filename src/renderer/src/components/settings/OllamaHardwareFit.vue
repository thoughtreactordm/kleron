<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center gap-2">
      <UButton
        :label="hwfitResult ? 'Probe again' : 'Probe hardware'"
        icon="i-tabler-cpu"
        size="sm"
        :loading="hwfitBusy"
        @click="probeHwfit"
      />
      <span
        v-if="hwfitResult"
        class="text-xs text-muted"
      >
        {{ hardwareSummary(hwfitResult.machine) }}
      </span>
      <UBadge
        v-for="tag in hardwareTags(hwfitResult?.machine)"
        :key="tag"
        :label="tag"
        color="neutral"
        variant="subtle"
        size="sm"
      />
    </div>

    <p
      v-if="!hwfitResult"
      class="text-xs text-muted"
    >
      Checks which of your installed models fit this machine's GPU, and suggests one for each kind
      of work.
    </p>

    <UAlert
      v-for="(w, i) in hwfitResult?.warnings ?? []"
      :key="i"
      color="warning"
      variant="subtle"
      :title="w"
    />

    <ul
      v-if="hwfitResult"
      class="fx-card rounded-lg ring ring-default divide-y divide-default"
    >
      <li
        v-for="taskClass in HW_FIT_CLASSES"
        :key="taskClass"
        class="px-4 py-2.5"
      >
        <UCollapsible>
          <template #default="{ open }">
            <div class="flex items-center gap-2">
              <div class="min-w-0 flex-1">
                <p class="type-item-title">{{ taskClassLabel(taskClass) }}</p>
                <p class="break-words font-mono text-xs text-muted">
                  {{ recommendation(taskClass)?.model ?? 'No model fits' }}
                </p>
              </div>
              <div
                v-if="recommendation(taskClass)?.model"
                @click.stop
              >
                <USelect
                  :model-value="sizeFor(taskClass)"
                  :items="sizesFor(taskClass)"
                  value-key="value"
                  size="xs"
                  class="w-20"
                  :ui="{ content: 'min-w-56' }"
                  :aria-label="`Context size for ${taskClassLabel(taskClass)}`"
                  @update:model-value="pickSize(taskClass, $event)"
                />
              </div>
              <UBadge
                v-if="hwfitFitFor(taskClass)"
                :label="placementLabel(hwfitFitFor(taskClass)?.placement)"
                :color="placementColor(hwfitFitFor(taskClass)?.placement)"
                variant="subtle"
                size="sm"
              />
              <UButton
                :label="applied === taskClass ? 'Applied' : 'Apply'"
                :icon="applied === taskClass ? 'i-tabler-check' : undefined"
                size="xs"
                variant="soft"
                :disabled="!recommendation(taskClass)?.model"
                @click.stop="applyHwfit(taskClass)"
              />
              <UButton
                icon="i-tabler-chevron-down"
                size="xs"
                variant="ghost"
                color="neutral"
                :aria-label="`Why this model for ${taskClassLabel(taskClass)}`"
                :aria-expanded="open"
                :ui="{ leadingIcon: ['transition-transform', open && 'rotate-180'] }"
              />
            </div>
          </template>
          <template #content>
            <div class="pt-2 text-xs text-muted space-y-1">
              <p>{{ recommendation(taskClass)?.reason }}</p>
              <ul
                v-if="(recommendation(taskClass)?.excluded ?? []).length > 0"
                class="space-y-1"
              >
                <li
                  v-for="(e, i) in recommendation(taskClass)?.excluded ?? []"
                  :key="i"
                >
                  {{ e.model }}: {{ e.reason }}
                </li>
              </ul>
            </div>
          </template>
        </UCollapsible>
      </li>
    </ul>

    <UAlert
      v-if="hwfitResult && recommendation('chat')?.model && recommendation('delegate')?.model"
      :color="together?.coResidency.feasible ? 'success' : 'warning'"
      variant="subtle"
      :title="together?.coResidency.note"
      :description="together?.delegateKeepAlive.reason"
    />
  </div>
</template>

<script lang="ts">
import { ref } from 'vue'
import type {
  HwfitFit,
  HwfitMachine,
  HwfitRecommendation,
  HwfitTaskClass
} from '@shared/ollamaHwfit'

const hwfitBusy = ref(false)
const hwfitResult = ref<HwfitRecommendation | null>(null)
const applied = ref<HwfitTaskClass | null>(null)
/** Sizes picked by hand; a row without one uses the suggested size. */
const picked = ref<Partial<Record<HwfitTaskClass, number>>>({})
</script>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import { formatCtx } from '@renderer/utils/ollamaCatalogText'
import { adviseTogether } from '@shared/ollamaHwfit'
import {
  normalizeOllamaModelProfiles,
  ollamaModelKey,
  setOllamaModelProfile
} from '@shared/ollamaRuntime'

const settingsStore = useSettingsStore()

const HW_FIT_CLASSES: HwfitTaskClass[] = ['chat', 'codingAgent', 'delegate']

function taskClassLabel(c: HwfitTaskClass): string {
  return c === 'chat' ? 'Chat' : c === 'codingAgent' ? 'Coding agent' : 'Delegate jobs'
}
function hardwareSummary({ gpuName, vramTotalMiB, remote }: HwfitMachine): string {
  const gpu = gpuName ?? (remote ? 'Ollama on another machine' : 'GPU unknown')
  const memory = vramTotalMiB ? `${Math.round(vramTotalMiB / 1024)} GiB` : 'unknown'
  return `${gpu} · GPU memory: ${memory}`
}
function hardwareTags(machine?: HwfitMachine): string[] {
  const cards = machine?.gpus?.length ?? 0
  return [
    machine?.remote && 'Remote',
    machine?.memoryArchitecture === 'unified' && 'Shared with system memory',
    cards > 1 && `Split over ${cards} GPUs`
  ].filter((tag): tag is string => typeof tag === 'string')
}
function placementColor(p?: string): 'success' | 'warning' | 'error' | 'neutral' {
  if (p === 'full-gpu') return 'success'
  if (p === 'overflow') return 'error'
  if (p === 'split' || p === 'cpu') return 'warning'
  return 'neutral'
}
function placementLabel(p?: string): string {
  if (p === 'full-gpu') return 'Fits on GPU'
  if (p === 'split') return 'Partly on GPU'
  if (p === 'cpu') return 'CPU only'
  if (p === 'overflow') return 'Too big'
  return 'Unknown fit'
}
function hwfitFitFor(taskClass: HwfitTaskClass): HwfitFit | undefined {
  const rec = hwfitResult.value?.recommendations[taskClass]
  if (!rec?.model || !hwfitResult.value) return undefined
  const numCtx = sizeFor(taskClass)
  return hwfitResult.value.fits.find((f) => f.model === rec.model && f.numCtx === numCtx)
}
function sizeFor(taskClass: HwfitTaskClass): number | undefined {
  return picked.value[taskClass] ?? recommendation(taskClass)?.numCtx
}
/** Smaller sizes leave no room for Kleron's own instructions and tools. */
const SMALLEST_CTX = 8192
function sizesFor(
  taskClass: HwfitTaskClass
): Array<{ label: string; value: number; description: string }> {
  const rec = recommendation(taskClass)
  return (hwfitResult.value?.fits ?? [])
    .filter((f) => f.model === rec?.model && f.numCtx >= SMALLEST_CTX)
    .map((f) => ({
      label: formatCtx(f.numCtx),
      value: f.numCtx,
      description: [
        f.numCtx === rec?.numCtx && 'Suggested',
        `${(f.totalMiB / 1024).toFixed(1)} GB`,
        placementLabel(f.placement)
      ]
        .filter(Boolean)
        .join(' · ')
    }))
}
function pickSize(taskClass: HwfitTaskClass, numCtx: number): void {
  picked.value = { ...picked.value, [taskClass]: numCtx }
  if (applied.value === taskClass) applied.value = null
}
/** For the sizes on screen, which may not be the suggested ones. */
const together = computed(() => {
  const result = hwfitResult.value
  if (!result || Object.keys(picked.value).length === 0) return result
  const { chat, delegate } = result.recommendations
  return adviseTogether(
    result.machine,
    result.fits,
    { model: chat.model, numCtx: sizeFor('chat') },
    { model: delegate.model, numCtx: sizeFor('delegate') }
  )
})
const recommendation = (
  c: HwfitTaskClass
): HwfitRecommendation['recommendations'][HwfitTaskClass] | undefined =>
  hwfitResult.value?.recommendations[c]

async function probeHwfit(): Promise<void> {
  hwfitBusy.value = true
  try {
    hwfitResult.value = await window.api.ollamaHwfit()
    applied.value = null
    picked.value = {}
  } catch (error) {
    notifyError({ title: "Couldn't probe hardware fit", error })
  } finally {
    hwfitBusy.value = false
  }
}

function applyHwfitSurface(
  model: string,
  surface: 'chat' | 'delegate',
  values: { numCtx: number; keepAlive?: string }
): void {
  const existing = normalizeOllamaModelProfiles(settingsStore.get('ollama.modelProfiles'))[
    ollamaModelKey(model)
  ]
  const profiles = setOllamaModelProfile(settingsStore.get('ollama.modelProfiles'), model, {
    ...existing,
    surfaces: {
      ...existing?.surfaces,
      [surface]: { ...existing?.surfaces?.[surface], ...values }
    }
  })
  void settingsStore.set('ollama.modelProfiles', profiles)
}

function applyHwfit(taskClass: HwfitTaskClass): void {
  const rec = hwfitResult.value?.recommendations[taskClass]
  const numCtx = sizeFor(taskClass)
  if (!rec?.model || numCtx === undefined) return
  if (taskClass === 'delegate') {
    void settingsStore.set('ollama.delegateNumCtx', numCtx)
    applyHwfitSurface(rec.model, 'delegate', {
      numCtx,
      keepAlive: together.value?.delegateKeepAlive.value
    })
  } else {
    applyHwfitSurface(rec.model, 'chat', { numCtx })
  }
  applied.value = taskClass
}
</script>
