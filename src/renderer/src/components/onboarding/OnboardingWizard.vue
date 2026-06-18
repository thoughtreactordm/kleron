<template>
  <UModal
    :open="onboarding.isOpen"
    :title="currentStep.title"
    :description="currentStep.description"
    :ui="{ content: 'max-w-xl' }"
    @update:open="onOpenChange"
  >
    <template #body>
      <div class="space-y-5">
        <!-- Step progress -->
        <div class="space-y-1.5">
          <UProgress
            :model-value="stepIndex + 1"
            :max="steps.length"
            size="sm"
          />
          <p class="text-xs text-muted">Step {{ stepIndex + 1 }} of {{ steps.length }}</p>
        </div>

        <!-- Step content — each step exposes a named slot (`#step-<key>`) so the
             model/CLI, appearance, and tour cards can fill real content later.
             Falls back to the step's scaffold copy until then. -->
        <div class="min-h-32">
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
              class="flex flex-col items-center gap-3 py-6 text-center"
            >
              <UIcon
                :name="currentStep.icon"
                class="size-8 text-primary"
              />
              <p class="text-sm text-default whitespace-pre-line">{{ currentStep.body }}</p>
            </div>
          </slot>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-between gap-2">
        <!-- Skip only on skippable steps (never the model/CLI step, which always
             requires ≥1 agent). Spacer keeps the right group right-aligned. -->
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
            :text="canProceed ? undefined : 'Connect at least one agent to continue'"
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
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, markRaw, ref, watch, type Component } from 'vue'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { useSettingsStore } from '@renderer/stores/settings'
import ModelCliStep from './steps/ModelCliStep.vue'
import AppearanceEditorStep from './steps/AppearanceEditorStep.vue'

interface OnboardingStep {
  key: string
  title: string
  description: string
  icon: string
  body: string
  /** Whether this step offers a Skip affordance (advance without configuring). */
  skippable?: boolean
}

// Scaffold steps. The model/CLI (WS4-4), appearance (WS4-5), skip-to-defaults
// (WS4-6), and feature tour (WS4-7) cards extend this list and fill the matching
// `#step-<key>` slots; this shell only owns the wrapper, progress, and lifecycle.
const steps: OnboardingStep[] = [
  {
    key: 'welcome',
    title: 'Welcome to Kleron',
    description: 'Your agentic command center',
    icon: 'i-lucide-sparkles',
    body: "Let's get you set up. The next few steps will configure your agents and preferences.\n\nYou can re-run this wizard anytime from the command palette or Settings."
  },
  {
    key: 'agents',
    title: 'Agents & Models',
    description: 'Connect at least one coding agent',
    icon: 'i-lucide-bot',
    body: 'Model and CLI configuration will live here.\n\n(Coming soon — set up later from Settings → AI.)'
  },
  {
    key: 'appearance',
    title: 'Appearance & Editor',
    description: 'Make it yours',
    icon: 'i-lucide-palette',
    body: 'Theme and basic editor preferences will live here.\n\n(Coming soon — adjust later from Settings → Appearance.)',
    skippable: true
  },
  {
    key: 'done',
    title: "You're all set",
    description: 'Ready to build',
    icon: 'i-lucide-rocket',
    body: 'Kleron is ready. Open a project to get started, and reach for the command palette (Ctrl+P) anytime.'
  }
]

// Step key → the component that fills it. Steps without an entry render the
// scaffold copy. An external `#step-<key>` slot still overrides both.
const STEP_COMPONENTS: Record<string, Component> = {
  agents: markRaw(ModelCliStep),
  appearance: markRaw(AppearanceEditorStep)
}

const onboarding = useOnboardingStore()
const settingsStore = useSettingsStore()

const stepIndex = ref(0)
const currentStep = computed(() => steps[stepIndex.value])
const currentStepComponent = computed(() => STEP_COMPONENTS[currentStep.value.key])
const isLastStep = computed(() => stepIndex.value === steps.length - 1)

/** Whether the active step allows advancing (steps gate via the onboarding store). */
const canProceed = computed(() => onboarding.isStepValid(currentStep.value.key))

// Reset to the first step each time the wizard is (re)opened.
watch(
  () => onboarding.isOpen,
  (open) => {
    if (open) stepIndex.value = 0
  }
)

function next(): void {
  if (!canProceed.value) return
  if (stepIndex.value < steps.length - 1) stepIndex.value++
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
  else stepIndex.value++
}

/** Mark onboarding done and close. Used by Finish, Skip, and dismissal. */
function finish(): void {
  // Persist a model chosen in the model/CLI step (WS4-4) on completion.
  if (onboarding.pendingDefaultModel) {
    void settingsStore.set('chat.defaultModel', onboarding.pendingDefaultModel)
  }
  void settingsStore.set('onboarding.completed', true)
  onboarding.close()
  // Hand off to the feature tour once, right after the wizard closes.
  if (!settingsStore.get('onboarding.tourShown')) onboarding.startTour()
}

// Closing via ESC / overlay / X counts as completing — don't nag on next launch.
function onOpenChange(open: boolean): void {
  if (!open) finish()
}
</script>
