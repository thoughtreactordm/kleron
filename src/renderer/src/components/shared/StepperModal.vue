<template>
  <!-- Fixed footprint (clamped to the window) so steps never resize the modal;
       taller steps scroll inside the content pane instead. -->
  <UModal
    :open="open"
    :title="current.title"
    :description="current.description"
    :ui="{
      content:
        'w-[min(56rem,calc(100vw-2rem))] max-w-none h-[min(42rem,calc(100dvh-2rem))] divide-y-0'
    }"
    @update:open="emit('update:open', $event)"
    @after:leave="emit('after:leave')"
  >
    <template #content>
      <div class="relative flex h-full min-h-0">
        <slot name="backdrop" />

        <!-- Sidebar: brand + step navigation -->
        <aside
          class="relative z-10 flex w-60 shrink-0 flex-col gap-8 border-r border-default bg-elevated/40 px-5 py-6"
        >
          <slot name="brand" />

          <UStepper
            :model-value="step"
            :items="stepperItems"
            orientation="vertical"
            size="sm"
            :linear="false"
            class="flex-1 items-center"
            :ui="{
              header: 'gap-5',
              separator: '-bottom-[14px]',
              wrapper: 'mt-1',
              title:
                'text-sm font-medium text-muted group-data-[state=active]:text-highlighted group-data-[state=completed]:text-default',
              description: 'type-supporting'
            }"
            @update:model-value="emit('select', Number($event))"
          >
            <template #indicator="{ item }">
              <!-- A step revisited from further ahead keeps a soft "done" tint. -->
              <span
                class="flex size-full items-center justify-center rounded-full"
                :class="{
                  'bg-error/15 text-error': item.error,
                  'bg-primary/15 text-primary': !item.error && item.completed && item.index > step
                }"
              >
                <UIcon
                  :name="
                    item.error
                      ? 'i-lucide-circle-alert'
                      : item.completed
                        ? 'i-lucide-check'
                        : item.icon
                  "
                  class="size-4"
                />
              </span>
            </template>
          </UStepper>

          <slot name="sidebar-footer" />
        </aside>

        <!-- Main pane -->
        <section class="relative z-10 flex min-w-0 flex-1 flex-col">
          <header class="flex items-start gap-4 px-8 pt-7 pb-5">
            <div class="min-w-0 flex-1">
              <p class="type-section-label text-primary">
                Step {{ step + 1 }} of {{ steps.length }}
              </p>
              <h2 class="mt-2 type-display text-highlighted">{{ current.title }}</h2>
              <p class="mt-1 text-base text-toned">{{ current.description }}</p>
            </div>
            <UButton
              icon="i-lucide-x"
              variant="ghost"
              color="neutral"
              :aria-label="closeLabel"
              @click="emit('update:open', false)"
            />
          </header>

          <div class="min-h-0 flex-1 overflow-y-auto px-8 pb-6">
            <Transition
              mode="out-in"
              enter-active-class="transition duration-200 ease-out"
              enter-from-class="translate-y-1 opacity-0"
              leave-active-class="transition duration-100 ease-in"
              leave-to-class="opacity-0"
            >
              <div :key="current.key">
                <slot :step="current" />
              </div>
            </Transition>
          </div>

          <footer class="flex items-center justify-between gap-2 border-t border-default px-8 py-4">
            <slot name="footer" />
          </footer>
        </section>
      </div>
    </template>
  </UModal>
</template>

<script lang="ts">
export interface StepperModalStep {
  key: string
  /** Short name for the sidebar stepper. */
  label: string
  title: string
  description: string
  icon: string
}

/** Per-step sidebar state the caller derives (reachability, checkmarks, errors). */
export interface StepperModalStepState {
  disabled?: boolean
  completed?: boolean
  error?: boolean
}
</script>

<script setup lang="ts">
/**
 * StepperModal: the Setup Wizard's modal shell (sidebar stepper, step header,
 * scrolling content, footer). Callers own navigation: `select` asks to jump to a
 * step and the caller decides whether to move `step`.
 */
import { computed } from 'vue'

const props = defineProps<{
  open: boolean
  steps: StepperModalStep[]
  /** Index of the step being shown. */
  step: number
  /** Sidebar state per step, by index. */
  stepState?: (index: number) => StepperModalStepState
  closeLabel: string
}>()

const emit = defineEmits<{
  'update:open': [open: boolean]
  select: [index: number]
  /** The close animation ended; `useOverlay` unmounts a caller it opened on this. */
  'after:leave': []
}>()

defineSlots<{
  default(props: { step: StepperModalStep }): unknown
  backdrop(): unknown
  brand(): unknown
  'sidebar-footer'(): unknown
  footer(): unknown
}>()

const current = computed(() => props.steps[props.step])

const stepperItems = computed(() =>
  props.steps.map((step, index) => {
    const state = props.stepState?.(index) ?? {}
    return {
      index,
      title: step.label,
      description: step.description,
      icon: step.icon,
      disabled: state.disabled,
      completed: state.completed,
      error: state.error
    }
  })
)
</script>
