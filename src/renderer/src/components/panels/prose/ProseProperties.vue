<template>
  <UCollapsible
    v-if="block.present"
    v-model:open="open"
    class="shrink-0 max-h-[40%] overflow-y-auto border-b border-default px-3 py-1.5"
  >
    <UButton
      label="Properties"
      icon="i-tabler-info-circle"
      trailing-icon="i-tabler-chevron-down"
      size="xs"
      color="neutral"
      variant="ghost"
      :ui="{ trailingIcon: 'transition-transform group-data-[state=open]:rotate-180' }"
      class="group"
    />

    <template #content>
      <UAlert
        v-if="block.readOnlyReason"
        color="neutral"
        variant="subtle"
        icon="i-tabler-lock"
        orientation="horizontal"
        :description="`${block.readOnlyReason}, so it's read-only here to keep them intact.`"
        :actions="[editInSourceAction]"
        class="my-1"
      />

      <div
        class="grid grid-cols-[minmax(5rem,10rem)_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-1"
      >
        <template
          v-for="(entry, i) in block.entries"
          :key="`${i}:${revision}`"
        >
          <div class="min-w-0">
            <UInput
              v-if="editable"
              :ref="(el) => (keyInputs[i] = el as KeyInput | null)"
              :model-value="entry.key"
              size="xs"
              variant="ghost"
              :aria-label="`Property name: ${entry.key}`"
              :ui="{ base: 'text-dimmed' }"
              @change="(e: Event) => rename(i, (e.target as HTMLInputElement).value)"
              @keydown.enter="(e: KeyboardEvent) => (e.target as HTMLInputElement).blur()"
            />
            <span
              v-else
              class="type-supporting text-dimmed truncate block px-2"
            >
              {{ entry.key }}
            </span>
          </div>

          <div class="min-w-0">
            <template v-if="!editable || entry.kind === 'complex'">
              <div class="flex items-center gap-2 px-2">
                <FrontmatterValue :entry="entry" />
                <UButton
                  v-if="editable"
                  label="Edit in source"
                  size="xs"
                  variant="link"
                  color="neutral"
                  @click="editInSource"
                />
              </div>
            </template>
            <UInputTags
              v-else-if="entry.kind === 'list'"
              :aria-label="entry.key || 'Property value'"
              :model-value="entry.items ?? []"
              size="xs"
              variant="ghost"
              placeholder="Add…"
              add-on-blur
              add-on-paste
              delimiter=","
              class="w-full"
              @update:model-value="(items: string[]) => patch(i, { items })"
            />
            <USwitch
              v-else-if="entry.kind === 'boolean'"
              :aria-label="entry.key || 'Property value'"
              :model-value="entry.value === 'true'"
              size="sm"
              class="px-2"
              @update:model-value="(on: boolean) => patch(i, { value: String(on) })"
            />
            <UInputNumber
              v-else-if="entry.kind === 'number'"
              :aria-label="entry.key || 'Property value'"
              :model-value="Number(entry.value)"
              size="xs"
              variant="ghost"
              :increment="false"
              :decrement="false"
              :format-options="{ useGrouping: false, maximumFractionDigits: 20 }"
              class="w-full"
              @update:model-value="
                (n: number | null | undefined) => patch(i, { value: n == null ? '' : String(n) })
              "
            />
            <UInput
              v-else-if="entry.kind === 'date'"
              :aria-label="entry.key || 'Property value'"
              type="date"
              :model-value="entry.value"
              size="xs"
              variant="ghost"
              @update:model-value="(v: string | number) => patch(i, { value: String(v) })"
            />
            <UInput
              v-else
              :aria-label="entry.key || 'Property value'"
              :model-value="entry.value"
              size="xs"
              variant="ghost"
              placeholder="Empty"
              class="w-full"
              @update:model-value="(v: string | number) => patch(i, { value: String(v) })"
            />
          </div>

          <UButton
            v-if="editable"
            icon="i-tabler-x"
            size="xs"
            color="neutral"
            variant="ghost"
            :aria-label="`Remove ${entry.key}`"
            @click="remove(i)"
          />
          <span v-else />
        </template>
      </div>

      <UDropdownMenu
        v-if="editable"
        :items="addItems"
      >
        <UButton
          label="Add property"
          icon="i-tabler-plus"
          size="xs"
          color="neutral"
          variant="ghost"
          class="mb-1"
        />
      </UDropdownMenu>
    </template>
  </UCollapsible>
</template>

<script lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import {
  newFrontmatterEntry,
  readFrontmatter,
  type FrontmatterEntry,
  type FrontmatterKind
} from '@renderer/utils/frontmatter'
import { useProseStore } from '@renderer/stores/prose'
import type { ProseTab } from '@renderer/types'

const PROPERTY_TYPES: { kind: Exclude<FrontmatterKind, 'complex'>; label: string; icon: string }[] =
  [
    { kind: 'text', label: 'Text', icon: 'i-tabler-typography' },
    { kind: 'list', label: 'List / tags', icon: 'i-tabler-tags' },
    { kind: 'number', label: 'Number', icon: 'i-tabler-hash' },
    { kind: 'boolean', label: 'Checkbox', icon: 'i-tabler-square-check' },
    { kind: 'date', label: 'Date', icon: 'i-tabler-calendar' }
  ]

/** "Add property" menu for `tab`: appends a typed property, creating the block if needed. */
export function addPropertyItems(tab: ProseTab, onAdded?: () => void): DropdownMenuItem[] {
  return PROPERTY_TYPES.map(({ kind, label, icon }) => ({
    label,
    icon,
    onSelect: () => {
      const { entries } = readFrontmatter(tab.content)
      const added = newFrontmatterEntry(
        kind,
        entries.map((e) => e.key)
      )
      useProseStore().updateFrontmatter(tab.id, [...entries, added] as FrontmatterEntry[])
      onAdded?.()
    }
  }))
}
</script>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { FRONTMATTER_KEY_RE, renameFrontmatterEntry } from '@renderer/utils/frontmatter'
import { notifyError } from '@renderer/utils/notifyError'
import FrontmatterValue from '../_shared/FrontmatterValue.vue'

/**
 * Editable YAML frontmatter above a WYSIWYG doc (WS27-10). Each edit rewrites
 * only the changed entry; untouched lines, and the body, stay byte-identical.
 */
const props = defineProps<{ tab: ProseTab }>()

const proseStore = useProseStore()
const open = ref(true)

const block = computed(() => readFrontmatter(props.tab.content))
const editable = computed(() => !block.value.readOnlyReason)

/** Bumped to reset key inputs after a rejected rename. */
const revision = ref(0)

interface KeyInput {
  inputRef?: HTMLInputElement | null
}
const keyInputs: (KeyInput | null)[] = []

function commit(entries: FrontmatterEntry[]): void {
  proseStore.updateFrontmatter(props.tab.id, entries)
}

/** Change entry `i`; it is re-serialized, every other entry keeps its lines. */
function patch(i: number, change: Partial<FrontmatterEntry>): void {
  commit(block.value.entries.map((e, j) => (j === i ? { ...e, ...change, raw: undefined } : e)))
}

function remove(i: number): void {
  commit(block.value.entries.filter((_, j) => j !== i))
}

function rename(i: number, input: string): void {
  const entries = block.value.entries
  const key = input.trim()
  if (key === entries[i].key) return
  const problem = !FRONTMATTER_KEY_RE.test(key)
    ? 'Use letters, numbers, and . _ - $ only, without spaces.'
    : entries.some((e, j) => j !== i && e.key === key)
      ? `This doc already has a "${key}" property.`
      : null
  if (problem) {
    notifyError({ title: `Can't rename property to "${key}"`, description: problem })
    revision.value++
    return
  }
  commit(entries.map((e, j) => (j === i ? renameFrontmatterEntry(e, key) : e)))
}

function editInSource(): void {
  proseStore.setMode(props.tab.id, 'source')
}

const editInSourceAction = {
  label: 'Edit in source',
  color: 'neutral' as const,
  variant: 'outline' as const,
  size: 'xs' as const,
  onClick: editInSource
}

/** New properties open with their name selected, ready to type over. */
const addItems = computed(() =>
  addPropertyItems(props.tab, () => {
    void nextTick(() => keyInputs[block.value.entries.length - 1]?.inputRef?.select())
  })
)
</script>
