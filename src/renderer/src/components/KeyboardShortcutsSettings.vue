<template>
  <div class="space-y-4">
    <!-- Search -->
    <UInput
      v-model="search"
      aria-label="Search shortcuts"
      placeholder="Search by action or binding..."
      icon="i-lucide-search"
      class="w-full"
    />

    <UTable
      :data="filteredRows"
      :columns="columns"
      :get-row-id="(row: ShortcutRow) => row.action"
      :ui="TABLE_UI"
    >
      <template #empty>
        <p class="py-4 text-center text-sm text-muted">No shortcuts match "{{ search }}"</p>
      </template>

      <template #current-cell="{ row }">
        <span
          v-if="recording === row.original.action"
          class="font-mono text-xs px-2 py-1 rounded border border-primary bg-primary/10 text-primary inline-block"
        >
          {{ chordFirstKey ? formatBinding(chordFirstKey) + ' …' : 'Press key combination…' }}
        </span>
        <UButton
          v-else
          size="xs"
          color="neutral"
          variant="outline"
          class="font-mono"
          :class="{ 'opacity-40 italic': !row.original.current }"
          :label="row.original.current ? formatBinding(row.original.current) : 'unbound'"
          @click="startRecording(row.original.action)"
        />
      </template>

      <template #default-cell="{ row }">
        <span
          class="font-mono text-xs text-muted"
          :class="{ 'line-through opacity-40': row.original.isOverridden }"
        >
          {{ formatBinding(row.original.default) }}
        </span>
      </template>

      <template #reset-cell="{ row }">
        <UTooltip
          v-if="row.original.isOverridden"
          text="Reset to default"
        >
          <UButton
            icon="i-lucide-rotate-ccw"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Reset to default"
            @click="resetShortcut(row.original.action)"
          />
        </UTooltip>
      </template>
    </UTable>

    <!-- Editor keybindings — fixed, generated from the CodeMirror registry -->
    <div
      v-if="filteredEditorRows.length"
      class="space-y-2"
    >
      <div class="space-y-0.5">
        <p class="type-section-label text-muted">Editor Commands</p>
        <p class="text-xs text-muted">
          Built into the code editor and active while it has focus. Not rebindable yet — every one
          of them is also searchable in the command palette.
        </p>
      </div>

      <UTable
        :data="filteredEditorRows"
        :columns="editorColumns"
        :get-row-id="(row: EditorRow) => row.id"
        :ui="{ ...TABLE_UI, thead: 'hidden' }"
      >
        <template #binding-cell="{ row }">
          <span class="font-mono text-xs text-muted">{{
            formatBinding(row.original.binding)
          }}</span>
        </template>
      </UTable>
    </div>

    <!-- Conflict confirmation modal -->
    <UModal
      v-model:open="conflictOpen"
      title="Binding conflict"
      :dismissible="false"
      :close="false"
    >
      <template #body>
        <div class="flex items-start gap-3">
          <UIcon
            name="i-lucide-alert-triangle"
            class="size-5 text-warning shrink-0 mt-0.5"
          />
          <div class="space-y-2 text-sm">
            <p class="text-default">
              <span
                class="font-mono text-xs bg-elevated border border-default px-1.5 py-0.5 rounded"
                >{{ formatBinding(pendingBinding?.binding ?? '') }}</span
              >
              is already assigned to
              <strong>{{
                pendingBinding ? actionLabel(pendingBinding.conflictAction) : ''
              }}</strong>.
            </p>
            <p class="text-muted">
              Assign it to
              <strong>{{ pendingBinding ? actionLabel(pendingBinding.action) : '' }}</strong> and
              unbind
              <strong>{{
                pendingBinding ? actionLabel(pendingBinding.conflictAction) : ''
              }}</strong>?
            </p>
          </div>
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton
            variant="ghost"
            color="neutral"
            @click="cancelConflict"
            >Cancel</UButton
          >
          <UButton
            color="primary"
            @click="confirmConflict"
            >Override</UButton
          >
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onUnmounted } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import { useSettingsStore } from '@renderer/stores/settings'
import { SHORTCUT_DEFAULTS, type ShortcutAction } from '@shared/shortcuts'
import { EDITOR_COMMANDS, editorCommandBinding } from '@renderer/codemirror/commandRegistry'

const settingsStore = useSettingsStore()

// ── Label utilities ────────────────────────────────────────────────────────

/** Convert a camelCase identifier segment to Title Case words. */
function camelToWords(str: string): string {
  return str
    .replace(/([A-Z])/g, ' $1')
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

/** Derive a human-readable label from an action ID. */
function actionLabel(action: string): string {
  const dot = action.indexOf('.')
  if (dot === -1) return camelToWords(action)
  const namespace = action.slice(0, dot)
  const rest = action.slice(dot + 1)
  return `${camelToWords(namespace)}: ${camelToWords(rest)}`
}

/** Convert internal binding to display format. Handles chords (space-separated). */
function formatBinding(binding: string): string {
  if (!binding) return ''
  return binding
    .split(' ')
    .map((part) => part.split('_').join('+'))
    .join(' ')
}

// ── Row data ───────────────────────────────────────────────────────────────

const actions = Object.keys(SHORTCUT_DEFAULTS) as ShortcutAction[]

const rows = computed(() => {
  const overrides = settingsStore.get('shortcuts') as Record<string, string>
  return actions.map((action) => {
    const hasOverride = Object.prototype.hasOwnProperty.call(overrides, action)
    const current = hasOverride ? overrides[action] : SHORTCUT_DEFAULTS[action]
    return {
      action,
      label: actionLabel(action),
      current,
      default: SHORTCUT_DEFAULTS[action],
      isOverridden: hasOverride
    }
  })
})

type ShortcutRow = (typeof rows.value)[number]
type EditorRow = (typeof editorRows.value)[number]

const TABLE_UI = {
  root: 'rounded-lg ring ring-default text-sm',
  th: 'px-4 py-2.5 type-section-label text-muted bg-elevated',
  td: 'px-4 py-2.5 text-sm text-default whitespace-normal'
}

const columns: TableColumn<ShortcutRow>[] = [
  { accessorKey: 'label', header: 'Action', meta: { class: { th: 'w-[40%]' } } },
  { id: 'current', header: 'Binding', meta: { class: { th: 'w-[28%]' } } },
  { id: 'default', header: 'Default', meta: { class: { th: 'w-[28%]' } } },
  { id: 'reset', header: '', meta: { class: { th: 'w-10' } } }
]

const editorColumns: TableColumn<EditorRow>[] = [
  { accessorKey: 'label', header: 'Command', meta: { class: { td: 'w-[40%]' } } },
  {
    accessorKey: 'category',
    header: 'Category',
    meta: { class: { td: 'w-[28%] text-muted' } }
  },
  { id: 'binding', header: 'Binding' }
]

// ── Search ─────────────────────────────────────────────────────────────────

const search = ref('')

const filteredRows = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return rows.value
  return rows.value.filter(
    (r) => r.label.toLowerCase().includes(q) || formatBinding(r.current).toLowerCase().includes(q)
  )
})

// ── Editor keybindings (read-only) ─────────────────────────────────────────

// Generated from the CodeMirror command registry rather than `SHORTCUT_DEFAULTS`
// — these bindings live inside the editor's own keymap, so the recorder above
// cannot rebind them. Listing them here keeps the settings page an honest
// inventory of what the keyboard does.
const editorRows = computed(() =>
  EDITOR_COMMANDS.flatMap((command) => {
    if (command.unavailable) return []
    const binding = editorCommandBinding(command)
    return binding
      ? [{ id: command.id, label: command.label, category: command.category, binding }]
      : []
  })
)

const filteredEditorRows = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return editorRows.value
  return editorRows.value.filter(
    (r) => r.label.toLowerCase().includes(q) || formatBinding(r.binding).toLowerCase().includes(q)
  )
})

// ── Key recording (supports single and chord bindings) ────────────────────

const recording = ref<ShortcutAction | null>(null)
const chordFirstKey = ref<string | null>(null)
let chordRecordTimeout: ReturnType<typeof setTimeout> | null = null

function buildBinding(e: KeyboardEvent): string {
  const key = e.key.toLowerCase()
  if (['control', 'shift', 'alt', 'meta'].includes(key)) return ''
  const parts: string[] = []
  if (e.ctrlKey) parts.push('ctrl')
  if (e.shiftKey) parts.push('shift')
  if (e.altKey) parts.push('alt')
  if (e.metaKey) parts.push('meta')
  parts.push(key === ' ' ? 'space' : key)
  return parts.join('_')
}

function findConflict(binding: string, excludeAction: ShortcutAction): ShortcutAction | null {
  const overrides = settingsStore.get('shortcuts') as Record<string, string>
  for (const action of actions) {
    if (action === excludeAction) continue
    const hasOverride = Object.prototype.hasOwnProperty.call(overrides, action)
    const resolved = hasOverride ? overrides[action] : SHORTCUT_DEFAULTS[action]
    if (resolved === binding) return action
  }
  return null
}

function startRecording(action: ShortcutAction): void {
  stopRecording()
  recording.value = action
  document.addEventListener('keydown', onKeyDown, { capture: true })
}

function stopRecording(): void {
  recording.value = null
  chordFirstKey.value = null
  if (chordRecordTimeout !== null) {
    clearTimeout(chordRecordTimeout)
    chordRecordTimeout = null
  }
  document.removeEventListener('keydown', onKeyDown, { capture: true })
}

function commitBinding(action: ShortcutAction, binding: string): void {
  const conflict = findConflict(binding, action)
  if (conflict) {
    pendingBinding.value = { action, binding, conflictAction: conflict }
    conflictOpen.value = true
  } else {
    saveOverride(action, binding)
  }
}

function onKeyDown(e: KeyboardEvent): void {
  e.preventDefault()
  e.stopPropagation()
  e.stopImmediatePropagation()

  if (e.key === 'Escape') {
    stopRecording()
    return
  }

  const action = recording.value
  if (!action) return

  const binding = buildBinding(e)
  if (!binding) return

  if (chordFirstKey.value) {
    const fullBinding = `${chordFirstKey.value} ${binding}`
    stopRecording()
    commitBinding(action, fullBinding)
    return
  }

  chordFirstKey.value = binding
  chordRecordTimeout = setTimeout(() => {
    chordFirstKey.value = null
    chordRecordTimeout = null
    stopRecording()
    commitBinding(action, binding)
  }, 2000)
}

function saveOverride(action: ShortcutAction, binding: string): void {
  const overrides = { ...(settingsStore.get('shortcuts') as Record<string, string>) }
  overrides[action] = binding
  settingsStore.set('shortcuts', overrides)
}

// ── Reset ──────────────────────────────────────────────────────────────────

function resetShortcut(action: ShortcutAction): void {
  const overrides = { ...(settingsStore.get('shortcuts') as Record<string, string>) }
  delete overrides[action]
  settingsStore.set('shortcuts', overrides)
}

// ── Conflict dialog ────────────────────────────────────────────────────────

const conflictOpen = ref(false)
const pendingBinding = ref<{
  action: ShortcutAction
  binding: string
  conflictAction: ShortcutAction
} | null>(null)

function cancelConflict(): void {
  conflictOpen.value = false
  pendingBinding.value = null
}

function confirmConflict(): void {
  if (!pendingBinding.value) return
  const { action, binding, conflictAction } = pendingBinding.value
  const overrides = { ...(settingsStore.get('shortcuts') as Record<string, string>) }
  overrides[action] = binding
  overrides[conflictAction] = '' // explicitly unbound
  settingsStore.set('shortcuts', overrides)
  conflictOpen.value = false
  pendingBinding.value = null
}

// ── Cleanup ────────────────────────────────────────────────────────────────

onUnmounted(() => {
  document.removeEventListener('keydown', onKeyDown, { capture: true })
  if (chordRecordTimeout !== null) clearTimeout(chordRecordTimeout)
})
</script>
