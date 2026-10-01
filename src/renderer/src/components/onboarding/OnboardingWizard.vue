<template>
  <!-- Fixed footprint (clamped to the window) so steps never resize the modal;
       taller steps scroll inside the content pane instead. -->
  <UModal
    :open="onboarding.isOpen"
    :title="currentStep.title"
    :description="currentStep.description"
    :ui="{
      content:
        'w-[min(56rem,calc(100vw-2rem))] max-w-none h-[min(42rem,calc(100dvh-2rem))] divide-y-0'
    }"
    @update:open="onOpenChange"
  >
    <template #content>
      <div class="relative flex h-full min-h-0">
        <!-- Dual brand watermark, echoing the Welcome screen -->
        <Logo
          class="pointer-events-none absolute -top-[24%] -left-[10%] h-[80%] w-auto -rotate-[17.5deg] text-secondary opacity-[0.03] blur-[3px]"
          aria-hidden="true"
        />
        <Logo
          class="pointer-events-none absolute -right-[8%] -bottom-[26%] h-[105%] w-auto -rotate-[17.5deg] text-primary opacity-[0.03] blur-[3px]"
          aria-hidden="true"
        />

        <!-- Sidebar: brand + step navigation -->
        <aside
          class="relative z-10 flex w-60 shrink-0 flex-col gap-8 border-r border-default bg-elevated/40 px-5 py-6"
        >
          <div class="flex items-center gap-2.5">
            <Logo
              width="30"
              height="30"
              class="text-primary"
            />
            <div class="flex flex-col gap-1">
              <span
                class="font-mono text-base leading-none font-semibold tracking-tight text-highlighted"
              >
                Kleron
              </span>
              <span class="type-micro leading-none tracking-widest text-muted uppercase">
                Setup
              </span>
            </div>
          </div>

          <UStepper
            :model-value="stepIndex"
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
            @update:model-value="goTo(Number($event))"
          >
            <template #indicator="{ item }">
              <!-- A step revisited from further ahead keeps a soft "done" tint. -->
              <span
                class="flex size-full items-center justify-center rounded-full"
                :class="{
                  'bg-primary/15 text-primary': isChecked(item.index) && item.index > stepIndex
                }"
              >
                <UIcon
                  :name="isChecked(item.index) ? 'i-lucide-check' : item.icon"
                  class="size-4"
                />
              </span>
            </template>
          </UStepper>

          <p class="type-supporting text-muted">
            Everything here can be changed later in Settings.
          </p>
        </aside>

        <!-- Main pane -->
        <section class="relative z-10 flex min-w-0 flex-1 flex-col">
          <header class="flex items-start gap-4 px-8 pt-7 pb-5">
            <div class="min-w-0 flex-1">
              <p class="type-section-label text-primary">
                Step {{ stepIndex + 1 }} of {{ steps.length }}
              </p>
              <h2 class="mt-2 type-display text-highlighted">{{ currentStep.title }}</h2>
              <p class="mt-1 text-base text-toned">{{ currentStep.description }}</p>
            </div>
            <UButton
              icon="i-lucide-x"
              variant="ghost"
              color="neutral"
              aria-label="Close setup"
              @click="onOpenChange(false)"
            />
          </header>

          <!-- Step content — each step exposes a named slot (`#step-<key>`) so
               callers can override it. Falls back to the step's component, then
               its scaffold copy. -->
          <div class="min-h-0 flex-1 overflow-y-auto px-8 pb-6">
            <Transition
              mode="out-in"
              enter-active-class="transition duration-200 ease-out"
              enter-from-class="translate-y-1 opacity-0"
              leave-active-class="transition duration-100 ease-in"
              leave-to-class="opacity-0"
            >
              <div :key="currentStep.key">
                <slot
                  :name="`step-${currentStep.key}`"
                  :step="currentStep"
                >
                  <component
                    :is="currentStepComponent"
                    v-if="currentStepComponent"
                  />
                  <div
                    v-else
                    class="flex flex-col items-center gap-5 py-12 text-center"
                  >
                    <div
                      class="flex size-16 items-center justify-center rounded-full bg-primary/10 ring-1 ring-primary/25"
                    >
                      <UIcon
                        :name="currentStep.icon"
                        class="size-8 text-primary"
                      />
                    </div>
                    <p class="max-w-sm text-base whitespace-pre-line text-default">
                      {{ currentStep.body }}
                    </p>
                    <p
                      v-if="currentStep.key === 'done' && paletteKbds.length"
                      class="flex items-center gap-2 text-sm text-muted"
                    >
                      Open the command palette anytime with
                      <span class="flex items-center gap-0.5">
                        <UKbd
                          v-for="key in paletteKbds"
                          :key="key"
                          :value="key"
                        />
                      </span>
                    </p>
                  </div>
                </slot>
              </div>
            </Transition>
          </div>

          <footer class="flex items-center justify-between gap-2 border-t border-default px-8 py-4">
            <!-- Skip only on skippable steps (never the mode step or the model/CLI
                 step, which always requires ≥1 agent). Spacer keeps the right group
                 right-aligned. -->
            <UButton
              v-if="currentStep.skippable"
              variant="ghost"
              color="neutral"
              label="Skip"
              @click="skip"
            />
            <span v-else />
            <div class="flex items-center gap-2">
              <UButton
                v-if="stepIndex > 0"
                variant="soft"
                color="neutral"
                icon="i-lucide-arrow-left"
                label="Back"
                @click="back"
              />
              <UTooltip
                v-if="!isLastStep"
                :text="canProceed ? undefined : currentStep.blockedHint"
              >
                <UButton
                  trailing-icon="i-lucide-arrow-right"
                  label="Next"
                  :disabled="!canProceed"
                  @click="next"
                />
              </UTooltip>
              <UButton
                v-else
                color="primary"
                icon="i-lucide-check"
                label="Finish"
                @click="finish"
              />
            </div>
          </footer>
        </section>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, markRaw, ref, watch, type Component } from 'vue'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import { bindingToKbds, useShortcuts } from '@renderer/composables/useShortcuts'
import ExperienceModeStep from './steps/ExperienceModeStep.vue'
import ModelCliStep from './steps/ModelCliStep.vue'
import AppearanceEditorStep from './steps/AppearanceEditorStep.vue'
import Logo from '@renderer/components/layout/Logo.vue'

interface OnboardingStep {
  key: string
  /** Short name for the sidebar stepper. */
  label: string
  title: string
  description: string
  icon: string
  body: string
  /** Whether this step offers a Skip affordance (advance without configuring). */
  skippable?: boolean
  /** Next-button tooltip while the step blocks proceeding. */
  blockedHint?: string
}

// Scaffold steps. The model/CLI (WS4-4), appearance (WS4-5), skip-to-defaults
// (WS4-6), and feature tour (WS4-7) cards extend this list and fill the matching
// `#step-<key>` slots; this shell only owns the wrapper, progress, and lifecycle.
const steps: OnboardingStep[] = [
  {
    key: 'mode',
    label: 'Experience',
    title: 'Welcome to Kleron',
    description: 'Choose your experience mode',
    icon: 'i-lucide-sparkles',
    body: '',
    blockedHint: 'Choose a mode to continue'
  },
  {
    key: 'agents',
    label: 'Agents',
    title: 'Agents & Models',
    description: 'Connect at least one coding agent',
    icon: 'i-lucide-bot',
    body: 'Model and CLI configuration will live here.\n\n(Coming soon — set up later from Settings → Agent Runtimes.)',
    blockedHint: 'Connect at least one agent to continue'
  },
  {
    key: 'appearance',
    label: 'Appearance',
    title: 'Appearance & Editor',
    description: 'Make it yours',
    icon: 'i-lucide-palette',
    body: 'Theme and basic editor preferences will live here.\n\n(Coming soon — adjust later from Settings → Appearance.)',
    skippable: true
  },
  {
    key: 'done',
    label: 'Finish',
    title: "You're all set",
    description: 'Ready to build',
    icon: 'i-lucide-rocket',
    body: 'Kleron is ready. Open a project to get started.'
  }
]

// Step key → the component that fills it. Steps without an entry render the
// scaffold copy. An external `#step-<key>` slot still overrides both.
const STEP_COMPONENTS: Record<string, Component> = {
  mode: markRaw(ExperienceModeStep),
  agents: markRaw(ModelCliStep),
  appearance: markRaw(AppearanceEditorStep)
}

const onboarding = useOnboardingStore()
const settingsStore = useSettingsStore()
const { resolve: resolveShortcut } = useShortcuts()

/** The palette binding as kbd keys, honoring user overrides. */
const paletteKbds = computed(() => bindingToKbds(resolveShortcut('commandPalette.toggle')))

const stepIndex = ref(0)
/** Furthest step reached this run — the sidebar can jump anywhere up to it. */
const maxReached = ref(0)
const currentStep = computed(() => steps[stepIndex.value])
const currentStepComponent = computed(() => STEP_COMPONENTS[currentStep.value.key])
const isLastStep = computed(() => stepIndex.value === steps.length - 1)

/** Whether the active step allows advancing (steps gate via the onboarding store). */
const canProceed = computed(() => onboarding.isStepValid(currentStep.value.key))

/**
 * Whether the sidebar may jump to `index`: any earlier step, or a step already
 * reached as long as every step in between still passes its gate.
 */
function isReachable(index: number): boolean {
  if (index <= stepIndex.value) return true
  if (index > maxReached.value) return false
  return steps.slice(stepIndex.value, index).every((s) => onboarding.isStepValid(s.key))
}

/** Steps already passed (checked off), other than the one being shown. */
function isChecked(index: number): boolean {
  return index < maxReached.value && index !== stepIndex.value
}

const stepperItems = computed(() =>
  steps.map((step, index) => ({
    index,
    title: step.label,
    description: step.description,
    icon: step.icon,
    disabled: !isReachable(index)
  }))
)

// Reset to the first step each time the wizard is (re)opened.
watch(
  () => onboarding.isOpen,
  (open) => {
    if (open) stepIndex.value = maxReached.value = 0
  }
)

function advanceTo(index: number): void {
  stepIndex.value = index
  maxReached.value = Math.max(maxReached.value, index)
}

async function next(): Promise<void> {
  if (!canProceed.value) return
  if (currentStep.value.key === 'mode' && !(await applyPendingMode())) return
  if (stepIndex.value < steps.length - 1) advanceTo(stepIndex.value + 1)
}

/** Sidebar navigation. Jumping forward runs the same mode write as Next. */
async function goTo(index: number): Promise<void> {
  if (index === stepIndex.value || !isReachable(index)) return
  if (index > stepIndex.value && currentStep.value.key === 'mode' && !(await applyPendingMode()))
    return
  advanceTo(index)
}

/**
 * Write the picked mode as the mode step is left, not at Finish, so the gate
 * lifts even if the later steps are dismissed. False keeps the wizard on the step.
 */
async function applyPendingMode(): Promise<boolean> {
  const mode = onboarding.pendingMode
  if (!mode) return false
  if (settingsStore.mode === mode) return true
  try {
    await settingsStore.set('experience.mode', mode)
    return true
  } catch (error) {
    notifyError({
      title: "Couldn't save your experience mode",
      error,
      actions: [{ label: 'Retry', onClick: () => void next() }]
    })
    return false
  }
}

function back(): void {
  if (stepIndex.value > 0) stepIndex.value--
}

/**
 * Skip the current (skippable) step: advance without configuring it. Settings
 * are left untouched (defaults persist unless the user changed something). Only
 * rendered on skippable steps, so this never bypasses the model/CLI gate.
 */
function skip(): void {
  if (!currentStep.value.skippable) return
  if (isLastStep.value) finish()
  else advanceTo(stepIndex.value + 1)
}

/** Mark onboarding done and close. Used by Finish, Skip, and dismissal. */
function finish(): void {
  // Persist a model chosen in the model/CLI step (WS4-4) on completion.
  if (onboarding.pendingDefaultModel) {
    void settingsStore.set('chat.defaultModel', onboarding.pendingDefaultModel)
  }
  void settingsStore.set('onboarding.completed', true)
  onboarding.close()
}

// Closing via ESC / overlay / X counts as completing once a mode is picked —
// don't nag on next launch. Without a mode it only closes: the gate stays up and
// the wizard reopens next launch.
function onOpenChange(open: boolean): void {
  if (open) return
  if (settingsStore.mode === 'unset') onboarding.close()
  else finish()
}
</script>
