<template>
  <!-- Build config environment (WS45-5 PV6): KEY = value rows. Values of secret-looking
       keys are masked with a show/hide toggle; blank keys are dropped on save. -->
  <div class="space-y-2">
    <div
      v-for="(row, i) in rows"
      :key="row.uid"
      class="flex items-center gap-2"
    >
      <UInput
        :model-value="row.key"
        placeholder="NAME"
        aria-label="Variable name"
        class="w-48 shrink-0"
        :ui="{ base: 'font-mono uppercase' }"
        @update:model-value="setKey(i, String($event))"
      />
      <span class="text-dimmed font-mono">=</span>
      <UInput
        :model-value="row.value"
        :type="isSecret(row) && !row.shown ? 'password' : 'text'"
        placeholder="value"
        aria-label="Variable value"
        autocomplete="off"
        class="min-w-0 flex-1"
        :ui="{ base: 'font-mono', trailing: 'pe-1' }"
        @update:model-value="setValue(i, String($event))"
      >
        <template
          v-if="isSecret(row)"
          #trailing
        >
          <UButton
            :icon="row.shown ? 'i-lucide-eye-off' : 'i-lucide-eye'"
            :aria-label="row.shown ? 'Hide value' : 'Show value'"
            variant="link"
            color="neutral"
            size="sm"
            @click="row.shown = !row.shown"
          />
        </template>
      </UInput>
      <UButton
        icon="i-lucide-x"
        aria-label="Remove variable"
        variant="ghost"
        color="neutral"
        size="sm"
        @click="remove(i)"
      />
    </div>
    <UButton
      icon="i-lucide-plus"
      label="Add variable"
      variant="ghost"
      color="neutral"
      size="sm"
      class="-ml-2"
      @click="add"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { SECRET_ENV_KEY, cleanEnv } from '@shared/previewConfig'

const props = defineProps<{ modelValue?: Record<string, string> }>()
const emit = defineEmits<{ 'update:modelValue': [env: Record<string, string> | undefined] }>()

interface Row {
  uid: number
  key: string
  value: string
  shown: boolean
}

let nextUid = 0
const toRows = (env: Record<string, string> = {}): Row[] =>
  Object.entries(env).map(([key, value]) => ({ uid: nextUid++, key, value, shown: false }))

// Local rows, so a half-typed row with no name yet survives the save that drops it.
const rows = ref<Row[]>(toRows(props.modelValue))

// Follow outside changes (Undo, another window) that the local rows don't already say.
watch(
  () => props.modelValue,
  (env) => {
    if (JSON.stringify(env ?? {}) !== JSON.stringify(cleanEnv(rows.value))) {
      rows.value = toRows(env)
    }
  }
)

const isSecret = (row: Row): boolean => SECRET_ENV_KEY.test(row.key)

function save(): void {
  const env = cleanEnv(rows.value)
  emit('update:modelValue', Object.keys(env).length ? env : undefined)
}

function setKey(i: number, key: string): void {
  rows.value[i].key = key.toUpperCase().replace(/\s/g, '_')
  save()
}

function setValue(i: number, value: string): void {
  rows.value[i].value = value
  save()
}

function add(): void {
  rows.value.push({ uid: nextUid++, key: '', value: '', shown: true })
}

function remove(i: number): void {
  rows.value.splice(i, 1)
  save()
}
</script>
