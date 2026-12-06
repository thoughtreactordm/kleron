<template>
  <!-- Groups: a nested object, or a repeatable list of them (§7.3, depth ≤ 2). -->
  <fieldset
    v-if="field.kind === 'object'"
    class="flex flex-col gap-3 rounded-md border border-default p-3"
  >
    <legend class="type-supporting px-1 text-muted">{{ field.label }}</legend>
    <InspectorField
      v-for="child in field.children"
      :key="child.name"
      :field="child"
      :prefix="prefix"
    />
  </fieldset>

  <fieldset
    v-else-if="field.kind === 'object-array'"
    class="flex flex-col gap-2 rounded-md border border-default p-3"
  >
    <legend class="type-supporting px-1 text-muted">{{ field.label }}</legend>
    <div
      v-for="(_, index) in items"
      :key="index"
      class="flex items-start gap-2"
    >
      <div class="flex flex-1 flex-col gap-3 rounded-md bg-elevated/50 p-2">
        <InspectorField
          v-for="child in field.children"
          :key="child.name"
          :field="child"
          :prefix="`${name}.${index}.`"
        />
      </div>
      <UButton
        icon="i-lucide-trash-2"
        size="xs"
        color="neutral"
        variant="ghost"
        :aria-label="`Remove ${field.label} item ${index + 1}`"
        :disabled="disabled"
        @click="removeItem(index)"
      />
    </div>
    <UButton
      icon="i-lucide-plus"
      label="Add item"
      size="xs"
      color="neutral"
      variant="soft"
      class="self-start"
      :disabled="disabled"
      @click="addItem"
    />
  </fieldset>

  <UFormField
    v-else
    :name="name"
    :label="field.label"
    :description="field.description"
    :required="field.required"
    :error-pattern="errorPattern"
  >
    <div class="flex items-start gap-1">
      <div class="min-w-0 flex-1">
        <UBadge
          v-if="field.kind === 'const'"
          color="neutral"
          variant="subtle"
          :label="String(field.constValue)"
        />
        <UInput
          v-else-if="field.kind === 'id'"
          :model-value="String(value ?? '')"
          disabled
          class="w-full"
        />
        <UTextarea
          v-else-if="field.kind === 'textarea'"
          v-model="text"
          autoresize
          :rows="3"
          :maxrows="12"
          class="w-full"
        />
        <UInput
          v-else-if="field.kind === 'date'"
          v-model="text"
          type="date"
          class="w-full"
        />
        <UInput
          v-else-if="field.kind === 'datetime'"
          v-model="localDateTime"
          type="datetime-local"
          step="1"
          class="w-full"
        />
        <UInputNumber
          v-else-if="field.kind === 'number' || field.kind === 'integer'"
          v-model="numberValue"
          :step="1"
          :step-snapping="field.kind === 'integer'"
          :format-options="{ useGrouping: false, maximumFractionDigits: 20 }"
          :min="field.minimum"
          :max="field.maximum"
          class="w-full"
        />
        <USwitch
          v-else-if="field.kind === 'boolean'"
          v-model="boolValue"
        />
        <USelect
          v-else-if="field.kind === 'enum'"
          v-model="enumValue"
          :items="enumItems"
          placeholder="Choose…"
          class="w-full"
        />
        <UInputTags
          v-else-if="field.kind === 'tags'"
          v-model="stringList"
          class="w-full"
        />
        <USelectMenu
          v-else-if="field.kind === 'multi-enum'"
          v-model="enumList"
          :items="enumItems"
          value-key="value"
          multiple
          class="w-full"
        />
        <USelectMenu
          v-else-if="field.kind === 'relation' || field.kind === 'relation-multi'"
          v-model="relationValue"
          :items="relationItems"
          value-key="value"
          :multiple="field.kind === 'relation-multi'"
          :loading="relationLoading"
          :placeholder="`Choose ${field.relation}…`"
          class="w-full"
        />
        <MarkdownEditor
          v-else-if="field.kind === 'markdown'"
          v-model="text"
          class="h-64 overflow-hidden rounded-md border border-default"
        />
        <InspectorJsonField
          v-else-if="field.kind === 'json'"
          v-model="value"
          :schema="jsonSchemaFor"
          :disabled="disabled"
        />
        <UInput
          v-else
          v-model="text"
          :type="field.kind === 'email' ? 'email' : field.kind === 'url' ? 'url' : 'text'"
          class="w-full"
        />
      </div>
      <UTooltip
        v-if="field.nullable && value !== null && !disabled"
        text="Set to null"
      >
        <UButton
          icon="i-lucide-circle-slash"
          size="xs"
          color="neutral"
          variant="ghost"
          :aria-label="`Set ${field.label} to null`"
          @click="value = null"
        />
      </UTooltip>
    </div>
  </UFormField>
</template>

<script setup lang="ts">
import { computed, inject, onMounted, ref } from 'vue'
import { queryAllRecords } from '@renderer/composables/useProjectModel'
import { getPath, setPath, type FieldSpec } from '@renderer/utils/inspectorSchema'
import { swallowTransient } from '@shared/errorStrategy'
import MarkdownEditor from '@renderer/components/shared/markdown/MarkdownEditor.vue'
import InspectorJsonField from './InspectorJsonField.vue'
import { INSPECTOR_FORM } from './inspectorForm'

const props = withDefaults(defineProps<{ field: FieldSpec; prefix?: string }>(), { prefix: '' })

const form = inject(INSPECTOR_FORM)!

const name = computed(() => `${props.prefix}${props.field.name}`)
const disabled = computed(() => form.disabled.value)

const value = computed<unknown>({
  get: () => getPath(form.state.value, name.value),
  set: (next) => setPath(form.state.value, name.value, next)
})

/** Item errors (`tags.1`) and nested JSON errors land on the one control. */
const errorPattern = computed(() =>
  ['tags', 'multi-enum', 'relation-multi', 'json'].includes(props.field.kind)
    ? new RegExp(`^${name.value.replace(/[.$]/g, '\\$&')}(\\..*)?$`)
    : undefined
)

/** Strings: an emptied optional field leaves the record rather than storing "". */
const text = computed<string>({
  get: () => (typeof value.value === 'string' ? value.value : ''),
  set: (next) => {
    value.value = next === '' && !props.field.required ? undefined : next
  }
})

const numberValue = computed<number | undefined>({
  get: () => (typeof value.value === 'number' ? value.value : undefined),
  set: (next) => {
    value.value = typeof next === 'number' && !Number.isNaN(next) ? next : undefined
  }
})

const boolValue = computed<boolean>({
  get: () => value.value === true,
  set: (next) => {
    value.value = next
  }
})

const stringList = computed<string[]>({
  get: () => (Array.isArray(value.value) ? value.value.map(String) : []),
  set: (next) => {
    value.value = next.length || props.field.required ? next : undefined
  }
})

/** `datetime-local` speaks local wall time; the record keeps an ISO string. */
const localDateTime = computed<string>({
  get: () => {
    if (typeof value.value !== 'string') return ''
    const date = new Date(value.value)
    if (Number.isNaN(date.getTime())) return ''
    const offset = date.getTimezoneOffset() * 60_000
    return new Date(date.getTime() - offset).toISOString().slice(0, 19)
  },
  set: (next) => {
    if (!next) {
      value.value = props.field.required ? '' : undefined
      return
    }
    value.value = new Date(next).toISOString().replace('.000Z', 'Z')
  }
})

type EnumValue = string | number | boolean

const enumValue = computed<EnumValue | undefined>({
  get: () => {
    const v = value.value
    return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : undefined
  },
  set: (next) => {
    value.value = next
  }
})

const enumList = computed<EnumValue[]>({
  get: () => (Array.isArray(value.value) ? (value.value as EnumValue[]) : []),
  set: (next) => {
    value.value = next.length || props.field.required ? next : undefined
  }
})

// Reka's select can't hold '' or null, so those enum members aren't offered;
// null is the clear button's job.
const enumItems = computed(() =>
  (props.field.options ?? [])
    .filter((v) => v !== '' && v !== null)
    .map((v) => ({ label: String(v), value: v as string | number | boolean }))
)

// ── Relations: the target type's records, title shown and id stored (§7.3) ──
const relationOptions = ref<{ label: string; value: string }[]>([])
const relationLoading = ref(false)

const relationValue = computed<string | string[] | undefined>({
  get: () => {
    const v = value.value
    if (props.field.kind === 'relation-multi') return Array.isArray(v) ? v.map(String) : []
    return typeof v === 'string' && v ? v : undefined
  },
  set: (next) => {
    if (Array.isArray(next)) value.value = next.length || props.field.required ? next : undefined
    else value.value = next ?? (props.field.nullable ? null : undefined)
  }
})

/** Known records, plus any stored id that doesn't resolve, shown as unresolved (§7.1). */
const relationItems = computed(() => {
  const known = new Set(relationOptions.value.map((o) => o.value))
  const current = relationValue.value
  const ids = Array.isArray(current) ? current : current ? [current] : []
  const unresolved = ids
    .filter((id) => !known.has(id))
    .map((id) => ({ label: `${id} (unresolved)`, value: id }))
  return [...relationOptions.value, ...unresolved]
})

onMounted(() => {
  const target = props.field.relation
  if (!target) return
  relationLoading.value = true
  // Every target record, not one page: a vault's cast outgrows a page (WS3-19).
  queryAllRecords({ typeId: target }, form.spaceId())
    .then(({ records }) => {
      relationOptions.value = records
        .map((r) => ({
          label: r.title === r.ref.recordId ? r.title : `${r.title} (${r.ref.recordId})`,
          value: r.ref.recordId
        }))
        .sort((a, b) => a.label.localeCompare(b.label))
    })
    // The picker still shows and keeps stored ids as unresolved; the type's own
    // problems show on its inspector.
    .catch(swallowTransient(undefined, `relation options for ${target}`))
    .finally(() => {
      relationLoading.value = false
    })
})

const jsonSchemaFor = computed(() => {
  const root = form.rootSchema()
  return {
    ...props.field.schema,
    ...(root.$defs ? { $defs: root.$defs } : {}),
    ...(root.definitions ? { definitions: root.definitions } : {})
  }
})

const items = computed(() => (Array.isArray(value.value) ? value.value : []))

function addItem(): void {
  value.value = [...items.value, {}]
}

function removeItem(index: number): void {
  const next = items.value.filter((_, i) => i !== index)
  value.value = next.length || props.field.required ? next : undefined
}
</script>
