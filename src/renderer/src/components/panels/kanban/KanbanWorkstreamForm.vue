<template>
  <div class="space-y-3 p-3">
    <div class="grid grid-cols-2 gap-3">
      <UFormField
        label="Name"
        required
        :class="mode === 'create' ? '' : 'col-span-2'"
      >
        <UInput
          v-model="form.name"
          autofocus
          placeholder="e.g. Authentication"
          class="w-full"
        />
      </UFormField>
      <UFormField
        v-if="mode === 'create'"
        label="Tag"
        :help="`Auto: ${nextTagPreview}`"
      >
        <UInput
          v-model="form.tag"
          :placeholder="nextTagPreview"
          class="w-full"
        />
      </UFormField>
    </div>
    <UFormField label="Description">
      <UTextarea
        v-model="form.description"
        :rows="2"
        autoresize
        placeholder="What this covers (optional)"
        class="w-full"
      />
    </UFormField>
    <UFormField label="Color">
      <div
        class="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label="Color"
      >
        <UTooltip text="No color">
          <UButton
            size="xs"
            square
            color="neutral"
            icon="i-tabler-ban"
            :variant="form.color === '' ? 'solid' : 'outline'"
            aria-label="No color"
            :aria-pressed="form.color === ''"
            :ui="{ base: 'rounded-full' }"
            @click="form.color = ''"
          />
        </UTooltip>
        <UTooltip
          v-for="color in WORKSTREAM_COLORS"
          :key="color"
          :text="workstreamColorName(color)"
        >
          <UButton
            size="xs"
            square
            :color="color"
            :variant="form.color === color ? 'solid' : 'soft'"
            :icon="form.color === color ? 'i-tabler-check' : 'i-tabler-circle'"
            :aria-label="workstreamColorName(color)"
            :aria-pressed="form.color === color"
            :ui="{ base: 'rounded-full' }"
            @click="form.color = color"
          />
        </UTooltip>
      </div>
    </UFormField>
    <UFormField
      label="Ticket key"
      description="External Story or issue key (optional)"
    >
      <UInput
        v-model="form.ticketKey"
        icon="i-tabler-ticket"
        placeholder="e.g. PROJ-123"
        class="w-full"
      />
    </UFormField>
    <UFormField
      label="Spec"
      description="The wiki doc this work implements. Its cards cite sections of it."
    >
      <SpecDocInput v-model="form.spec" />
    </UFormField>
    <UFormField
      label="Depends on"
      :description="dependsOnHint"
    >
      <USelectMenu
        v-model="form.dependsOn"
        :items="dependsOnItems"
        value-key="value"
        :filter-fields="['label', 'description', 'value']"
        multiple
        :disabled="dependsOnItems.length === 0"
        :search-input="{ placeholder: 'Search…' }"
        :ui="{ viewport: 'max-h-60' }"
        placeholder="None"
        class="w-full"
      >
        <template #item-leading="{ item }">
          <span
            class="size-2.5 rounded-full ring-1 ring-inset ring-default"
            :style="workstreamDotStyle(item.color)"
          />
        </template>
      </USelectMenu>
    </UFormField>
    <UFormField
      label="Integration branch"
      description="Familiars branch this workstream's cards from it. Merging their finished work into it is up to you."
    >
      <UInput
        v-model="form.integrationBranch"
        icon="i-tabler-git-merge"
        placeholder="e.g. ws37/integration (optional)"
        class="w-full"
      />
    </UFormField>
    <div class="flex items-center justify-end gap-2">
      <UButton
        variant="ghost"
        color="neutral"
        size="xs"
        label="Cancel"
        @click="emit('cancel')"
      />
      <UButton
        size="xs"
        :label="mode === 'create' ? 'Create' : 'Save'"
        :disabled="!form.name.trim()"
        :loading="saving"
        @click="submitForm"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type { Workstream } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { WORKSTREAM_COLORS, workstreamDotStyle } from '@renderer/utils/workstreamColor'
import {
  pluralizeTypeName,
  previewNextWorkstreamTag,
  reportWorkstreamError,
  workstreamColorName
} from '@renderer/utils/workstreamLabel'
import SpecDocInput from './SpecDocInput.vue'

const props = defineProps<{
  mode: 'create' | 'edit'
  workstream: Workstream | null
}>()

const emit = defineEmits<{
  cancel: []
  saved: [workstream: Workstream]
}>()

const kanban = useKanbanStore()
const saving = ref(false)

const form = reactive<{
  name: string
  tag: string
  description: string
  color: string
  dependsOn: string[]
  integrationBranch: string
  spec: string
  ticketKey: string
}>({
  name: '',
  tag: '',
  description: '',
  color: '',
  dependsOn: [],
  integrationBranch: '',
  spec: '',
  ticketKey: ''
})

const typeName = computed(() => kanban.workstreamConfig.typeName || 'Workstream')
const pluralLower = computed(() => pluralizeTypeName(typeName.value).toLowerCase())

const nextTagPreview = computed(() =>
  previewNextWorkstreamTag(
    kanban.workstreamConfig.typeInitial,
    kanban.workstreamConfig.numberingModel,
    kanban.workstreams.map((w) => w.tag),
    kanban.workstreamSnapshot?.nextOrdinal
  )
)

const dependsOnItems = computed(() =>
  kanban.workstreams
    .filter((ws) => ws.tag !== props.workstream?.tag)
    .map((ws) => {
      const meta: string[] = []
      if (ws.integrationBranch) meta.push(ws.integrationBranch)
      if (ws.description) meta.push(ws.description)
      return {
        label: `${ws.tag} · ${ws.name}`,
        description: meta.join(' · ') || undefined,
        value: ws.tag,
        color: ws.color
      }
    })
)

const dependsOnHint = computed(() =>
  dependsOnItems.value.length > 0
    ? `Other ${pluralLower.value}`
    : `No other ${pluralLower.value} yet`
)

function fill(ws: Workstream | null): void {
  if (props.mode === 'edit' && ws) {
    form.name = ws.name
    form.tag = ws.tag
    form.description = ws.description ?? ''
    form.color = ws.color ?? ''
    form.dependsOn = [...(ws.dependsOn ?? [])]
    form.integrationBranch = ws.integrationBranch ?? ''
    form.spec = ws.spec ?? ''
    form.ticketKey = ws.ticketKey ?? ''
    return
  }
  form.name = ''
  form.tag = ''
  form.description = ''
  form.color = ''
  form.dependsOn = []
  form.integrationBranch = ''
  form.spec = ''
  form.ticketKey = ''
}

watch(
  () => [props.mode, props.workstream?.tag] as const,
  () => fill(props.workstream),
  { immediate: true }
)

async function submitForm(): Promise<void> {
  const name = form.name.trim()
  if (!name || saving.value) return
  saving.value = true
  try {
    const dependsOn = form.dependsOn.filter((tag) => tag && tag !== props.workstream?.tag)
    const saved =
      props.mode === 'create'
        ? await window.api.workstreamCreate({
            name,
            tag: form.tag.trim() || undefined,
            description: form.description.trim() || undefined,
            color: form.color || undefined,
            dependsOn,
            integrationBranch: form.integrationBranch.trim() || undefined,
            spec: form.spec.trim() || undefined,
            ticketKey: form.ticketKey.trim() || undefined
          })
        : props.workstream
          ? await window.api.workstreamUpdate(props.workstream.tag, {
              name,
              description: form.description.trim(),
              color: form.color,
              dependsOn,
              integrationBranch: form.integrationBranch.trim(),
              spec: form.spec.trim(),
              ticketKey: form.ticketKey.trim()
            })
          : null
    if (!saved) return
    await kanban.loadWorkstreams()
    emit('saved', saved)
  } catch (error) {
    reportWorkstreamError(
      `Could not save this ${typeName.value.toLowerCase()}`,
      error,
      'Check the name and tag, then try again.'
    )
  } finally {
    saving.value = false
  }
}
</script>
