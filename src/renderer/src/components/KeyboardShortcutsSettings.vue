<template>
  <div class="space-y-4">
    <!-- Search + actions bar -->
    <div class="flex flex-wrap items-center gap-2">
      <UInput
        v-model="search"
        aria-label="Search shortcuts"
        placeholder="Search by action, scope, or binding..."
        icon="i-lucide-search"
        class="min-w-56 flex-1"
      />

      <UButton
        v-if="totalConflictingActions > 0 || conflictFilter"
        size="sm"
        :color="conflictFilter ? 'warning' : 'neutral'"
        :variant="conflictFilter ? 'soft' : 'outline'"
        icon="i-lucide-alert-triangle"
        :label="
          conflictFilter
            ? 'Clear conflict filter'
            : `${totalConflictingActions} conflict${totalConflictingActions === 1 ? '' : 's'}`
        "
        @click="toggleConflictFilter"
      />

      <UButton
        size="sm"
        color="neutral"
        variant="outline"
        icon="i-lucide-rotate-ccw"
        label="Reset to platform defaults"
        :disabled="overriddenCount === 0"
        @click="resetAllOpen = true"
      />
    </div>

    <!-- Active conflict filter banner -->
    <div
      v-if="conflictFilter"
      class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs"
    >
      <div class="flex flex-wrap items-center gap-2 text-default">
        <UIcon
          name="i-lucide-alert-triangle"
          class="size-4 shrink-0 text-warning"
        />
        <span v-if="conflictFilter.kind === 'binding'">
          Showing conflicting {{ SHORTCUT_SCOPE_LABELS[conflictFilter.scope] }} bindings for
        </span>
        <span v-else>Showing all conflicting shortcuts</span>
        <span
          v-if="conflictFilter.kind === 'binding'"
          class="inline-flex items-center gap-1.5"
        >
          <span
            v-for="(seg, si) in formatShortcutKeycaps(conflictFilter.binding)"
            :key="si"
            class="inline-flex items-center gap-0.5"
          >
            <UKbd
              v-for="(cap, ci) in seg"
              :key="ci"
              :value="cap"
              size="sm"
              variant="subtle"
            />
          </span>
        </span>
      </div>
      <UButton
        size="xs"
        color="neutral"
        variant="ghost"
        label="Show all"
        @click="clearConflictFilter"
      />
    </div>

    <UTable
      :data="filteredRows"
      :columns="columns"
      :get-row-id="(row: ShortcutRow) => row.action"
      :ui="TABLE_UI"
    >
      <template #empty>
        <p class="py-4 text-center text-sm text-muted">
          <template v-if="conflictFilter">No conflicting shortcuts remain.</template>
          <template v-else>No shortcuts match "{{ search }}"</template>
        </p>
      </template>

      <template #label-cell="{ row }">
        <div class="flex flex-wrap items-center gap-2">
          <span>{{ row.original.label }}</span>
          <UBadge
            v-if="row.original.scope !== 'global'"
            :label="SHORTCUT_SCOPE_LABELS[row.original.scope]"
            color="neutral"
            variant="subtle"
            size="sm"
          />
          <button
            v-if="row.original.conflicts.length > 0"
            type="button"
            class="inline-flex cursor-pointer items-center focus-visible:outline-2 focus-visible:outline-primary rounded"
            :aria-label="`Filter conflicting bindings for ${row.original.label}`"
            @click="filterByConflict(row.original)"
          >
            <UBadge
              color="warning"
              variant="subtle"
              size="sm"
              icon="i-lucide-alert-triangle"
              :label="conflictBadgeLabel(row.original.conflicts)"
            />
          </button>
        </div>
      </template>

      <template #current-cell="{ row }">
        <span
          v-if="recording === row.original.action"
          class="inline-flex items-center gap-1.5 rounded border border-primary bg-primary/10 px-2 py-1 text-xs text-primary"
        >
          <template v-if="chordFirstKey">
            <span
              v-for="(seg, si) in formatShortcutKeycaps(chordFirstKey)"
              :key="si"
              class="inline-flex items-center gap-0.5"
            >
              <UKbd
                v-for="(cap, ci) in seg"
                :key="ci"
                :value="cap"
                size="sm"
                variant="subtle"
              />
            </span>
            <span>…</span>
          </template>
          <span
            v-else
            class="font-mono"
            >Press key combination…</span
          >
        </span>
        <UButton
          v-else
          size="xs"
          :color="row.original.conflicts.length > 0 ? 'warning' : 'neutral'"
          variant="outline"
          @click="startRecording(row.original.action)"
        >
          <span
            v-if="row.original.current"
            class="inline-flex items-center gap-2"
          >
            <span
              v-for="(seg, si) in formatShortcutKeycaps(row.original.current)"
              :key="si"
              class="inline-flex items-center gap-0.5"
            >
              <UKbd
                v-for="(cap, ci) in seg"
                :key="ci"
                :value="cap"
                size="sm"
                variant="subtle"
              />
            </span>
          </span>
          <span
            v-else
            class="font-mono italic opacity-40"
            >unbound</span
          >
        </UButton>
      </template>

      <template #default-cell="{ row }">
        <span
          v-if="row.original.default"
          class="inline-flex items-center gap-2 text-muted"
          :class="{ 'line-through opacity-40': row.original.isOverridden }"
        >
          <span
            v-for="(seg, si) in formatShortcutKeycaps(row.original.default)"
            :key="si"
            class="inline-flex items-center gap-0.5"
          >
            <UKbd
              v-for="(cap, ci) in seg"
              :key="ci"
              :value="cap"
              size="sm"
              variant="outline"
            />
          </span>
        </span>
        <span
          v-else
          class="text-xs text-muted opacity-40"
          >—</span
        >
      </template>

      <template #reset-cell="{ row }">
        <UTooltip
          v-if="row.original.isOverridden"
          text="Reset to platform default"
        >
          <UButton
            icon="i-lucide-rotate-ccw"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Reset to platform default"
            @click="resetShortcut(row.original.action)"
          />
        </UTooltip>
      </template>
    </UTable>

    <!-- Editor keybindings — fixed, generated from the CodeMirror registry -->
    <div
      v-if="filteredEditorRows.length && !conflictFilter"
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
          <span class="inline-flex items-center gap-2 text-muted">
            <span
              v-for="(seg, si) in formatShortcutKeycaps(row.original.binding)"
              :key="si"
              class="inline-flex items-center gap-0.5"
            >
              <UKbd
                v-for="(cap, ci) in seg"
                :key="ci"
                :value="cap"
                size="sm"
                variant="outline"
              />
            </span>
          </span>
        </template>
      </UTable>
    </div>

    <!-- Conflict confirmation modal (when recording a colliding binding) -->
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
            class="size-5 shrink-0 text-warning mt-0.5"
          />
          <div class="space-y-2 text-sm">
            <p class="text-default flex flex-wrap items-center gap-1.5">
              <span class="inline-flex items-center gap-1">
                <span
                  v-for="(seg, si) in formatShortcutKeycaps(pendingBinding?.binding ?? '')"
                  :key="si"
                  class="inline-flex items-center gap-0.5"
                >
                  <UKbd
                    v-for="(cap, ci) in seg"
                    :key="ci"
                    :value="cap"
                    size="sm"
                    variant="subtle"
                  />
                </span>
              </span>
              <span>is already assigned to</span>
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

    <!-- Reset all confirmation modal -->
    <UModal
      v-model:open="resetAllOpen"
      title="Reset to platform defaults?"
    >
      <template #body>
        <div class="flex items-start gap-3">
          <UIcon
            name="i-lucide-rotate-ccw"
            class="size-5 shrink-0 text-warning mt-0.5"
          />
          <p class="text-sm text-default">
            This will clear {{ overriddenCount }} custom shortcut override{{
              overriddenCount === 1 ? '' : 's'
            }}
            and restore the default {{ platformLabel }} keybindings.
          </p>
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton
            variant="ghost"
            color="neutral"
            @click="resetAllOpen = false"
            >Cancel</UButton
          >
          <UButton
            color="warning"
            @click="confirmResetAll"
            >Reset to platform defaults</UButton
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
import { currentPlatform } from '@shared/platform'
import {
  SHORTCUT_DEFAULTS,
  SHORTCUT_SCOPE_LABELS,
  formatShortcut,
  formatShortcutKeycaps,
  getDefaultShortcut,
  getShortcutScope,
  normalizeShortcut,
  type ShortcutAction,
  type ShortcutScope
} from '@shared/shortcuts'
import { keyboardEventToBinding } from '@renderer/utils/shortcutMatch'
import { EDITOR_COMMANDS, editorCommandBinding } from '@renderer/codemirror/commandRegistry'

const settingsStore = useSettingsStore()

const platformLabel = computed(() => {
  const p = currentPlatform()
  if (p === 'darwin') return 'macOS'
  if (p === 'win32') return 'Windows'
  return 'Linux'
})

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

function conflictBadgeLabel(conflicts: ShortcutAction[]): string {
  if (conflicts.length === 1) return `Conflict · ${actionLabel(conflicts[0])}`
  return `${conflicts.length} conflicts`
}

// ── Row data & same-scope conflict detection ───────────────────────────────

const actions = Object.keys(SHORTCUT_DEFAULTS) as ShortcutAction[]

const baseRows = computed(() => {
  const overrides = settingsStore.get('shortcuts') as Record<string, string>
  return actions.map((action) => {
    const hasOverride = Object.prototype.hasOwnProperty.call(overrides, action)
    const defaultBinding = getDefaultShortcut(action)
    const current = hasOverride ? overrides[action] : defaultBinding
    return {
      action,
      label: actionLabel(action),
      scope: getShortcutScope(action),
      current,
      normalizedCurrent: normalizeShortcut(current),
      default: defaultBinding,
      isOverridden: hasOverride
    }
  })
})

const conflictsByAction = computed(() => {
  const byScopeAndKey = new Map<string, ShortcutAction[]>()
  for (const row of baseRows.value) {
    if (!row.normalizedCurrent) continue
    const bucketKey = `${row.scope}::${row.normalizedCurrent}`
    let bucket = byScopeAndKey.get(bucketKey)
    if (!bucket) {
      bucket = []
      byScopeAndKey.set(bucketKey, bucket)
    }
    bucket.push(row.action)
  }

  const map = new Map<ShortcutAction, ShortcutAction[]>()
  for (const bucket of byScopeAndKey.values()) {
    if (bucket.length < 2) continue
    for (const action of bucket) {
      map.set(
        action,
        bucket.filter((other) => other !== action)
      )
    }
  }
  return map
})

const rows = computed(() =>
  baseRows.value.map((row) => ({
    ...row,
    conflicts: conflictsByAction.value.get(row.action) ?? []
  }))
)

const totalConflictingActions = computed(() => conflictsByAction.value.size)

const overriddenCount = computed(() => baseRows.value.filter((r) => r.isOverridden).length)

type ShortcutRow = (typeof rows.value)[number]
type EditorRow = (typeof editorRows.value)[number]

const TABLE_UI = {
  root: 'rounded-lg ring ring-default text-sm',
  th: 'px-4 py-2.5 type-section-label text-muted bg-elevated',
  td: 'px-4 py-2.5 text-sm text-default whitespace-normal'
}

const columns: TableColumn<ShortcutRow>[] = [
  { id: 'label', accessorKey: 'label', header: 'Action', meta: { class: { th: 'w-[44%]' } } },
  { id: 'current', header: 'Binding', meta: { class: { th: 'w-[26%]' } } },
  { id: 'default', header: 'Default', meta: { class: { th: 'w-[24%]' } } },
  { id: 'reset', header: '', meta: { class: { th: 'w-10' } } }
]

const editorColumns: TableColumn<EditorRow>[] = [
  { accessorKey: 'label', header: 'Command', meta: { class: { td: 'w-[44%]' } } },
  {
    accessorKey: 'category',
    header: 'Category',
    meta: { class: { td: 'w-[26%] text-muted' } }
  },
  { id: 'binding', header: 'Binding' }
]

// ── Search & conflict filter ───────────────────────────────────────────────

type ConflictFilter = { kind: 'all' } | { kind: 'binding'; scope: ShortcutScope; binding: string }

const search = ref('')
const conflictFilter = ref<ConflictFilter | null>(null)

function filterByConflict(row: ShortcutRow): void {
  if (!row.normalizedCurrent) return
  search.value = ''
  conflictFilter.value = {
    kind: 'binding',
    scope: row.scope,
    binding: row.normalizedCurrent
  }
}

function toggleConflictFilter(): void {
  if (conflictFilter.value) {
    conflictFilter.value = null
  } else {
    search.value = ''
    conflictFilter.value = { kind: 'all' }
  }
}

function clearConflictFilter(): void {
  conflictFilter.value = null
}

const filteredRows = computed(() => {
  let list = rows.value
  const cf = conflictFilter.value
  if (cf) {
    if (cf.kind === 'all') {
      list = list.filter((r) => r.conflicts.length > 0)
    } else {
      list = list.filter((r) => r.scope === cf.scope && r.normalizedCurrent === cf.binding)
    }
  }
  const q = search.value.trim().toLowerCase()
  if (!q) return list
  return list.filter(
    (r) =>
      r.label.toLowerCase().includes(q) ||
      SHORTCUT_SCOPE_LABELS[r.scope].toLowerCase().includes(q) ||
      formatShortcut(r.current).toLowerCase().includes(q) ||
      r.current.toLowerCase().includes(q)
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
    (r) =>
      r.label.toLowerCase().includes(q) ||
      formatShortcut(r.binding).toLowerCase().includes(q) ||
      r.binding.toLowerCase().includes(q)
  )
})

// ── Key recording (supports single, raw_ctrl, Option dead keys, and chords) ─

const recording = ref<ShortcutAction | null>(null)
const chordFirstKey = ref<string | null>(null)
let chordRecordTimeout: ReturnType<typeof setTimeout> | null = null

function findConflict(binding: string, excludeAction: ShortcutAction): ShortcutAction | null {
  const normalized = normalizeShortcut(binding)
  if (!normalized) return null
  const scope = getShortcutScope(excludeAction)
  const overrides = settingsStore.get('shortcuts') as Record<string, string>
  for (const action of actions) {
    if (action === excludeAction) continue
    if (getShortcutScope(action) !== scope) continue
    const hasOverride = Object.prototype.hasOwnProperty.call(overrides, action)
    const resolved = hasOverride ? overrides[action] : getDefaultShortcut(action)
    if (normalizeShortcut(resolved) === normalized) return action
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

  const binding = keyboardEventToBinding(e)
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

// ── Reset (single row & reset all to platform defaults) ────────────────────

const resetAllOpen = ref(false)

function resetShortcut(action: ShortcutAction): void {
  const overrides = { ...(settingsStore.get('shortcuts') as Record<string, string>) }
  delete overrides[action]
  settingsStore.set('shortcuts', overrides)
}

function confirmResetAll(): void {
  settingsStore.set('shortcuts', {})
  resetAllOpen.value = false
  conflictFilter.value = null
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
