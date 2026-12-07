<template>
  <UModal
    :title="step === 'form' ? formTitle : `Create “${draft?.manifest.name}”?`"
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

        <template v-if="!artifact">
          <UFormField label="Template">
            <URadioGroup
              v-model="template"
              :items="templateItems"
            />
          </UFormField>
          <UFormField
            label="Records"
            :help="types.length ? 'The model type the widget reads.' : undefined"
          >
            <USelect
              v-if="types.length"
              v-model="typeId"
              :items="typeItems"
              placeholder="Choose a type…"
              class="w-full"
            />
            <p
              v-else
              class="text-sm text-muted"
            >
              {{ typesMessage }}
            </p>
          </UFormField>
        </template>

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
// "New widget" (WS3-22, spec-widget-sdk-inspectors §4.6): one flow for making
// an artifact a widget, ejecting an inspector view and starting from a
// template. The form drafts the widget in main; the consent step shows what it
// will be allowed to do, and creating it is the consent, so it runs at once.
// Opened through `useOverlay` by useWidgetCreation.
import { computed, onMounted, ref, shallowRef } from 'vue'
import type { ModelType } from '@shared/projectModel'
import {
  WIDGET_TEMPLATES,
  type WidgetScaffoldDraft,
  type WidgetScaffoldRequest,
  type WidgetScaffoldResult,
  type WidgetScaffoldScope,
  type WidgetTemplateId
} from '@shared/widgetScaffold'
import { errorMessage } from '@shared/errorStrategy'
import WidgetPermissionList from '@renderer/components/settings/WidgetPermissionList.vue'

const props = defineProps<{
  /** Set when making an artifact a widget; the template and type are then hidden. */
  artifact?: { id: string; title: string; version?: number }
  template?: WidgetTemplateId
  typeId?: string
  /** "Customize view": ejecting an inspector's view (§4.6 item 2). */
  customize?: boolean
  name?: string
  scope?: WidgetScaffoldScope
  /** The space it goes into and whose model and artifacts are read. */
  spaceId?: string
}>()

const emit = defineEmits<{
  close: [result: WidgetScaffoldResult | null]
}>()

const step = ref<'form' | 'consent'>('form')
const name = ref(props.name ?? props.artifact?.title ?? '')
const template = ref<WidgetTemplateId>(props.template ?? 'table')
const typeId = ref<string | undefined>(props.typeId)
const scope = ref<WidgetScaffoldScope>(props.scope ?? 'project')
const busy = ref(false)
const error = ref<string | null>(null)
const draft = shallowRef<WidgetScaffoldDraft | null>(null)
const types = shallowRef<ModelType[]>([])
const typesMessage = ref('Reading the project model…')

const formTitle = computed(() =>
  props.artifact ? 'Make this a widget' : props.customize ? 'Customize view' : 'New widget'
)
const formDescription = computed(() => {
  if (props.artifact) {
    return `“${props.artifact.title}” becomes a panel widget you can keep open next to your work.`
  }
  return props.customize
    ? 'Make a widget of this view that reads the same records, then change it however you like.'
    : 'Start from a template that reads your project’s records, then change it to fit.'
})
const consentDescription = computed(() => {
  const d = draft.value
  if (!d) return ''
  const where = `It goes in ${d.location} and runs sandboxed.`
  return d.grants.length ? `${where} Creating it allows it to:` : where
})

const templateItems = WIDGET_TEMPLATES.map((t) => ({
  label: t.label,
  description: t.description,
  value: t.id
}))

const typeItems = computed(() => types.value.map((t) => ({ label: t.label, value: t.id })))

const scopeItems = [
  {
    label: 'This project',
    description: '.kleron/widgets, shared through the repo',
    value: 'project'
  },
  { label: 'Every project', description: '~/.kleron/widgets, on this machine', value: 'global' }
]

const canContinue = computed(
  () => !!name.value.trim() && (!!props.artifact || !!typeId.value) && !busy.value
)

onMounted(async () => {
  if (props.artifact) return
  try {
    const state = await window.api.modelState(props.spaceId)
    types.value = state.types
    if (!typeId.value && state.types.length === 1) typeId.value = state.types[0].id
    const preset = state.types.find((t) => t.id === typeId.value)
    if (preset && !name.value) name.value = `${preset.label} view`
    typesMessage.value = state.declared
      ? 'This project’s model has no types yet.'
      : 'This project has no .kleron/model.json yet. Templates read the records of a model type, so add one first.'
  } catch (err) {
    typesMessage.value = `Couldn't read the project model: ${errorMessage(err)}`
  }
})

function request(): WidgetScaffoldRequest {
  return {
    name: name.value.trim(),
    scope: scope.value,
    spaceId: props.spaceId,
    source: props.artifact
      ? { kind: 'artifact', artifactId: props.artifact.id, version: props.artifact.version }
      : { kind: 'template', template: template.value, typeId: typeId.value ?? '' }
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
