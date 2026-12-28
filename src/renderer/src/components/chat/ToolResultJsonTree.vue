<template>
  <UTree
    v-if="items.length > 0"
    :items="items"
    :get-key="(item) => item.path"
    size="xs"
    color="neutral"
    collapsed-icon="i-tabler-chevron-right"
    expanded-icon="i-tabler-chevron-down"
    :ui="{
      link: 'py-0.5 font-mono text-xs',
      linkLeadingIcon: 'size-3 text-dimmed',
      linkTrailing: 'hidden'
    }"
  >
    <template #item-label="{ item }">
      <span class="text-muted">{{ item.label }}</span>
      <span
        v-if="item.preview !== undefined"
        class="ml-1.5"
        :class="item.children ? 'text-dimmed' : VALUE_CLASS[item.valueType]"
      >
        {{ item.preview }}
      </span>
    </template>
  </UTree>
  <span
    v-else
    class="font-mono text-xs"
    :class="VALUE_CLASS[typeOf(value)]"
  >
    {{ formatPrimitive(value) }}
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'

type ValueType = 'string' | 'number' | 'boolean' | 'null' | 'object' | 'array'

interface JsonTreeItem {
  path: string
  label: string
  preview?: string
  valueType: ValueType
  icon?: string
  defaultExpanded?: boolean
  children?: JsonTreeItem[]
  onSelect?: (e: Event) => void
}

const props = defineProps<{ value: unknown }>()

/** Keep big arrays/objects from rendering thousands of rows. */
const MAX_CHILDREN = 100
/** Auto-open the first levels when they're small enough to scan. */
const AUTO_EXPAND_DEPTH = 1
const AUTO_EXPAND_MAX_CHILDREN = 12

const VALUE_CLASS: Record<ValueType, string> = {
  string: 'text-success',
  number: 'text-info',
  boolean: 'text-warning',
  null: 'text-dimmed italic',
  object: 'text-dimmed',
  array: 'text-dimmed'
}

/** The tree is read-only — a click toggles, it never selects. */
const preventSelect = (e: Event): void => e.preventDefault()

function typeOf(v: unknown): ValueType {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  if (typeof v === 'object') return 'object'
  if (typeof v === 'string') return 'string'
  if (typeof v === 'number') return 'number'
  if (typeof v === 'boolean') return 'boolean'
  return 'null'
}

/** Also draws an empty object or array, which has no rows: `{}`, not "[object Object]". */
function formatPrimitive(v: unknown): string {
  return typeof v === 'string' || (typeof v === 'object' && v !== null)
    ? JSON.stringify(v)
    : String(v)
}

function buildItems(value: unknown, parentPath: string, depth: number): JsonTreeItem[] {
  const entries: Array<[string, unknown]> = Array.isArray(value)
    ? value.map((v, i) => [String(i), v])
    : Object.entries(value as Record<string, unknown>)
  const items = entries.slice(0, MAX_CHILDREN).map(([key, v]): JsonTreeItem => {
    const path = `${parentPath}/${key}`
    const valueType = typeOf(v)
    if (valueType === 'object' || valueType === 'array') {
      const size = Array.isArray(v) ? v.length : Object.keys(v as object).length
      return {
        path,
        label: key,
        valueType,
        preview: valueType === 'array' ? `[${size}]` : `{${size}}`,
        defaultExpanded: depth < AUTO_EXPAND_DEPTH && size <= AUTO_EXPAND_MAX_CHILDREN,
        children: size > 0 ? buildItems(v, path, depth + 1) : undefined,
        onSelect: preventSelect
      }
    }
    return {
      path,
      label: key,
      valueType,
      preview: formatPrimitive(v),
      icon: 'i-tabler-point',
      onSelect: preventSelect
    }
  })
  if (entries.length > MAX_CHILDREN) {
    items.push({
      path: `${parentPath}/…`,
      label: `… ${entries.length - MAX_CHILDREN} more`,
      valueType: 'null',
      icon: 'i-tabler-point',
      onSelect: preventSelect
    })
  }
  return items
}

const items = computed<JsonTreeItem[]>(() => {
  const t = typeOf(props.value)
  return t === 'object' || t === 'array' ? buildItems(props.value, '', 0) : []
})
</script>
