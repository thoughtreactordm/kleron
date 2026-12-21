<template>
  <div class="flex h-screen flex-col">
    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-default px-3 py-1.5">
      <UTabs
        v-model="flow"
        :items="flowTabs"
        :content="false"
        variant="link"
        size="sm"
      />
      <div class="ms-auto flex items-center gap-3">
        <UTabs
          v-model="state.modelId"
          :items="modelTabs"
          :content="false"
          variant="pill"
          color="neutral"
          size="xs"
        />
        <UTabs
          v-model="width"
          :items="widthTabs"
          :content="false"
          variant="pill"
          color="neutral"
          size="xs"
        />
        <UTabs
          v-model="run"
          :items="runTabs"
          :content="false"
          variant="pill"
          color="neutral"
          size="xs"
        />
      </div>
    </div>

    <div class="flex min-h-0 flex-1 gap-4 p-4">
      <!-- The chat panel at the chosen width. -->
      <div class="flex min-w-0 flex-1 items-end justify-center rounded-lg bg-elevated/30 p-4">
        <div
          class="flex h-full max-h-[40rem] flex-col rounded-lg border border-default bg-default transition-[width]"
          :style="{ width: `${width}px` }"
        >
          <div class="flex flex-1 flex-col gap-3 overflow-hidden p-3 text-sm">
            <div class="max-w-[80%] self-end rounded-lg bg-elevated px-3 py-2">
              Fold the model, effort and mode controls into one picker.
            </div>
            <div class="text-muted">
              Reading ComposerControlsCluster.vue and AgentSelectorBar.vue…
            </div>
            <div
              v-if="state.streaming"
              class="flex items-center gap-1.5 text-xs text-info"
            >
              <UIcon
                name="i-tabler-loader-2"
                class="size-3.5 animate-spin"
              />
              Running. The model and effort are locked, but the mode can still change.
            </div>
          </div>
          <div class="p-2">
            <UChatPrompt
              v-model="input"
              placeholder="Message Kleron…"
              variant="subtle"
              :rows="1"
              class="w-full"
            >
              <template #trailing>
                <div class="flex items-center gap-1">
                  <UButton
                    icon="i-tabler-paperclip"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    aria-label="Attach files"
                  />
                  <UChatPromptSubmit type="button" />
                </div>
              </template>
              <template #footer>
                <div class="flex w-full items-center justify-between gap-1">
                  <div class="flex min-w-0 items-center gap-1">
                    <UButton
                      icon="i-tabler-layout-sidebar-left-expand"
                      variant="ghost"
                      color="neutral"
                      size="sm"
                      aria-label="Toggle conversation sidebar"
                    />
                    <component
                      :is="flowComponent"
                      :key="flow"
                      v-model:open="pickerOpen"
                    />
                    <template v-if="flow !== 'today'">
                      <RestControls
                        v-if="!state.compact"
                        :icon-only="width < 600"
                      />
                      <UPopover
                        v-else
                        :content="{ align: 'start' }"
                      >
                        <UButton
                          icon="i-tabler-adjustments-horizontal"
                          variant="ghost"
                          color="neutral"
                          size="xs"
                          aria-label="More composer options"
                        />
                        <template #content>
                          <div class="w-56 p-2"><RestControls stacked /></div>
                        </template>
                      </UPopover>
                    </template>
                  </div>
                  <UButton
                    variant="ghost"
                    color="neutral"
                    size="xs"
                    icon="i-tabler-trash"
                    :label="width < 600 ? undefined : 'Clear'"
                    aria-label="Clear chat"
                    :disabled="state.streaming"
                  />
                </div>
              </template>
            </UChatPrompt>
          </div>
        </div>
      </div>

      <!-- Notes for the selected flow. -->
      <UCard
        class="w-80 shrink-0 self-start"
        :ui="{ body: 'flex flex-col gap-3 text-sm' }"
      >
        <template #header>
          <div class="flex items-center gap-2">
            <span class="font-semibold">{{ note.title }}</span>
            <UBadge
              v-if="note.tag"
              :label="note.tag"
              color="primary"
              variant="subtle"
              size="sm"
            />
          </div>
        </template>
        <p class="text-muted">{{ note.summary }}</p>
        <ul class="flex flex-col gap-1.5">
          <li
            v-for="p in note.pros"
            :key="p"
            class="flex gap-2"
          >
            <UIcon
              name="i-tabler-plus"
              class="mt-0.5 size-4 shrink-0 text-success"
            /><span>{{ p }}</span>
          </li>
          <li
            v-for="c in note.cons"
            :key="c"
            class="flex gap-2"
          >
            <UIcon
              name="i-tabler-minus"
              class="mt-0.5 size-4 shrink-0 text-warning"
            /><span>{{ c }}</span>
          </li>
        </ul>
        <USeparator />
        <p class="text-xs text-dimmed">
          In every new flow, effort and context are remembered per model, and the working directory,
          FAFO, Fresh and Clear stay in the bar. The panel widths match the 400 px compact
          breakpoint. Pick <b>Qwen3 Coder · local</b> to see the context slider take effort's place,
          and set <b>Running</b> to see what locks.
        </p>
      </UCard>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch, watchEffect } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import FlowA from './FlowA.vue'
import FlowB from './FlowB.vue'
import FlowC from './FlowC.vue'
import FlowD from './FlowD.vue'
import FlowToday from './FlowToday.vue'
import RestControls from './RestControls.vue'
import { state } from './fixtures'

const flow = ref<string>(import.meta.env.VITE_MOCK_VIEW || 'a')
if (import.meta.env.VITE_MOCK_MODEL) state.modelId = import.meta.env.VITE_MOCK_MODEL
const width = ref<number>(480)
const run = ref<'idle' | 'running'>('idle')
const input = ref('')
const pickerOpen = ref(false)

watchEffect(() => {
  state.compact = width.value < 400
  state.streaming = run.value === 'running'
})
// Open each flow's picker when you switch to it.
watch(flow, () => setTimeout(() => (pickerOpen.value = true), 50))
onMounted(() => setTimeout(() => (pickerOpen.value = true), 300))

const flowTabs: TabsItem[] = [
  { label: 'Today', value: 'today', icon: 'i-tabler-history' },
  { label: 'A · Tuning strip', value: 'a' },
  { label: 'B · Side pane', value: 'b' },
  { label: 'C · Summary menu', value: 'c' },
  { label: 'D · Split chip', value: 'd' }
]
const modelTabs: TabsItem[] = [
  { label: 'Opus 5.5', value: 'claude:opus', icon: 'simple-icons:anthropic' },
  { label: 'GPT-5.3 Codex', value: 'openai:codex', icon: 'simple-icons:openai' },
  { label: 'Qwen3 Coder · local', value: 'ollama:qwen', icon: 'simple-icons:ollama' }
]
const widthTabs: TabsItem[] = [
  { label: '340 px', value: 340 },
  { label: '480 px', value: 480 },
  { label: '720 px', value: 720 }
]
const runTabs: TabsItem[] = [
  { label: 'Idle', value: 'idle' },
  { label: 'Running', value: 'running', icon: 'i-tabler-loader-2' }
]
const flowComponent = computed(
  () => ({ today: FlowToday, a: FlowA, b: FlowB, c: FlowC, d: FlowD })[flow.value]
)

interface Note {
  title: string
  tag?: string
  summary: string
  pros: string[]
  cons: string[]
}
const NOTES: Record<string, Note> = {
  today: {
    title: "Today's bar",
    summary:
      'The model, effort, mode, working directory, Ollama context, FAFO, Fresh and Clear are all separate controls. Below 400 px, everything except the model folds into the sliders popover, so effort and mode are two clicks away.',
    pros: ['Every setting is one click away at wide widths.'],
    cons: [
      'It wraps onto two lines at medium widths.',
      'Changing the model and then the effort means two separate menus.'
    ]
  },
  a: {
    title: 'A · Tuning strip',
    tag: 'closest to today',
    summary:
      'The picker you have now, with an Effort and Mode strip pinned under the list. Both are pill UTabs. The trigger becomes a single button with badges for the model, effort and mode. The mode badge keeps its colour, so Plan and Auto stand out.',
    pros: [
      'The smallest change. AgentSelector gains a footer, and ComposerControlsCluster loses two dropdowns.',
      'Switching models disables the unsupported options in place, so you can see why they are off.',
      'The popover is the same size at every panel width, because it is portalled. Only the trigger shrinks.'
    ],
    cons: [
      'Eight effort levels make a crowded tab row. Ultracode and None might belong in an overflow.'
    ]
  },
  b: {
    title: 'B · Side pane',
    summary:
      'A wider popover with a settings column for the selected model. Mode uses URadioGroup cards with their hints. Effort is a radio list with a description for each level. Picking a model updates the column and keeps the popover open.',
    pros: [
      'There is room to explain each option, which helps first-time users.',
      'Easy to extend with more per-model options later.'
    ],
    cons: [
      'At 46 rem it is the heaviest popover.',
      'Picking a model no longer closes it, so you need an extra Esc or click.'
    ]
  },
  c: {
    title: 'C · Summary menu',
    summary:
      'A UDropdownMenu that shows Model, Effort, Context and Mode, with submenus for each. The last-used models are one click away. "Change…" opens the full picker, which has a back button to the summary.',
    pros: [
      'The most compact option, and it is a native Nuxt UI menu with keyboard support.',
      'The recent-models list makes the usual switch a single click.'
    ],
    cons: [
      'Picking a model that is not in the recents list takes two steps.',
      'Submenus are slower than seeing every option at once.'
    ]
  },
  d: {
    title: 'D · Split chip',
    summary:
      'One UFieldGroup that splits into model, effort and mode. The model segment opens the picker, and the effort and mode segments open a small tuning card. In compact mode the effort and mode segments shrink to icons.',
    pros: [
      'Each setting stays one click away, but they read as one control.',
      'The easiest move from what people use today.'
    ],
    cons: [
      'It still has three hit targets and saves only a little width.',
      'The model and its effort live in two separate popovers.'
    ]
  }
}
const note = computed(() => NOTES[flow.value])
</script>
