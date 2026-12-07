<template>
  <UModal
    :title="step === 'form' ? 'Make this a widget' : `Create “${draft?.manifest.name}”?`"
    :description="step === 'form' ? formDescription : consentDescription"
    :dismissible="!busy"
  >
    <template #body>
      <div
        v-if="step === 'form'"
        class="space-y-4"
      >
        <UFormField
          label="Name"
          required
        >
          <UInput
            v-model="name"
            autofocus
            class="w-full"
            placeholder="My widget"
            @keydown.enter.prevent="next"
          />
        </UFormField>

        <UFormField label="Where it goes">
          <URadioGroup
            v-model="scope"
            :items="scopeItems"
            orientation="horizontal"
          />
        </UFormField>

        <UAlert
          v-if="error"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :description="error"
        />
      </div>

      <div
        v-else-if="draft"
        class="space-y-4"
      >
        <WidgetPermissionList :grants="draft.grants" />
        <UAlert
          v-if="draft.warnings.length"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="Not everything carries over"
        >
          <template #description>
            <ul class="list-disc space-y-1 pl-4">
              <li
                v-for="warning in draft.warnings"
                :key="warning"
              >
                {{ warning }}
              </li>
            </ul>
          </template>
        </UAlert>
        <p class="text-xs text-muted">Writes {{ draft.files.join(', ') }}.</p>
        <UAlert
          v-if="error"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :description="error"
        />
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          v-if="step === 'consent'"
          variant="ghost"
          color="neutral"
          label="Back"
          class="mr-auto"
          :disabled="busy"
          @click="back"
        />
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          :disabled="busy"
          @click="emit('close', null)"
        />
        <UButton
          v-if="step === 'form'"
          label="Continue"
          :loading="busy"
          :disabled="!canContinue"
          @click="next"
        />
        <UButton
          v-else
          :label="draft?.spaceName ? 'Trust and create' : 'Create and turn on'"
          :loading="busy"
          @click="create"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
// "Make this a widget" (WS3-22): turns an HTML artifact into a panel widget.
// The form drafts the widget in main; the consent step shows what it will be
// allowed to do, and creating it is the consent, so it runs at once.
// Opened through `useOverlay` by useWidgetCreation.
import { computed, ref, shallowRef } from 'vue'
import type {
  WidgetScaffoldDraft,
  WidgetScaffoldRequest,
  WidgetScaffoldResult,
  WidgetScaffoldScope
} from '@shared/widgetScaffold'
import { errorMessage } from '@shared/errorStrategy'
import WidgetPermissionList from '@renderer/components/settings/WidgetPermissionList.vue'

const props = defineProps<{
  artifact: { id: string; title: string; version?: number }
  name?: string
  scope?: WidgetScaffoldScope
  /** The space it goes into and whose artifacts are read. */
  spaceId?: string
}>()

const emit = defineEmits<{
  close: [result: WidgetScaffoldResult | null]
}>()

const step = ref<'form' | 'consent'>('form')
const name = ref(props.name ?? props.artifact.title)
const scope = ref<WidgetScaffoldScope>(props.scope ?? 'project')
const busy = ref(false)
const error = ref<string | null>(null)
const draft = shallowRef<WidgetScaffoldDraft | null>(null)
const formDescription = computed(
  () => `“${props.artifact.title}” becomes a panel widget you can keep open next to your work.`
)
const consentDescription = computed(() => {
  const d = draft.value
  if (!d) return ''
  const where = `It goes in ${d.location} and runs sandboxed.`
  return d.grants.length ? `${where} Creating it allows it to:` : where
})

const scopeItems = [
  {
    label: 'This project',
    description: '.kleron/widgets, shared through the repo',
    value: 'project'
  },
  { label: 'Every project', description: '~/.kleron/widgets, on this machine', value: 'global' }
]

const canContinue = computed(() => !!name.value.trim() && !busy.value)

function request(): WidgetScaffoldRequest {
  return {
    name: name.value.trim(),
    scope: scope.value,
    spaceId: props.spaceId,
    source: { kind: 'artifact', artifactId: props.artifact.id, version: props.artifact.version }
  }
}

async function next(): Promise<void> {
  if (!canContinue.value) return
  busy.value = true
  error.value = null
  try {
    const result = await window.api.widgetsDraft(request())
    if (result.exists) {
      error.value = `A widget folder named “${result.folder}” is already in ${result.location.replace(/\/[^/]+$/, '')}. Pick another name.`
      return
    }
    draft.value = result
    step.value = 'consent'
  } catch (err) {
    error.value = errorMessage(err)
  } finally {
    busy.value = false
  }
}

function back(): void {
  error.value = null
  step.value = 'form'
}

async function create(): Promise<void> {
  if (!draft.value) return
  busy.value = true
  error.value = null
  try {
    emit('close', await window.api.widgetsCreate(request(), [...draft.value.grants]))
  } catch (err) {
    error.value = errorMessage(err)
  } finally {
    busy.value = false
  }
}
</script>
