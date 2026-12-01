<template>
  <div class="flex flex-col h-full min-h-0">
    <div class="flex flex-col gap-1 p-1 shrink-0">
      <UInput
        ref="inputRef"
        v-model="findQuery"
        aria-label="Find in files"
        size="sm"
        class="w-full"
        icon="i-lucide-search"
        placeholder="Find in files…"
        @update:model-value="scheduleFind"
        @keydown.enter="runNow"
        @keydown.escape="onEscape"
      >
        <template #trailing>
          <UTooltip
            v-for="toggle in toggles"
            :key="toggle.label"
            :text="toggle.label"
          >
            <UButton
              size="xs"
              variant="ghost"
              :color="toggle.flag.value ? 'primary' : 'neutral'"
              square
              :icon="toggle.icon"
              :aria-label="toggle.label"
              @mousedown.prevent
              @click="toggleFlag(toggle.flag)"
            />
          </UTooltip>
        </template>
      </UInput>
      <UInput
        v-model="findInclude"
        aria-label="Files to include"
        size="xs"
        class="w-full"
        placeholder="files to include  e.g. src/**"
        @update:model-value="scheduleFind"
      />
      <UInput
        v-model="findExclude"
        aria-label="Files to exclude"
        size="xs"
        class="w-full"
        placeholder="files to exclude  e.g. **/*.test.ts"
        @update:model-value="scheduleFind"
      />
      <div
        v-if="findStatus !== 'idle'"
        class="text-xs text-muted px-1"
      >
        <span
          v-if="findStatus === 'searching'"
          class="inline-flex items-center gap-1"
        >
          <UIcon
            name="i-lucide-loader-circle"
            class="size-3.5 animate-spin"
          />
          Searching…
        </span>
        <span
          v-else-if="findStatus === 'error'"
          class="text-error"
          >{{ findError }}</span
        >
        <template v-else>{{ summary }}</template>
      </div>
    </div>
    <PanelEmpty
      v-if="findStatus === 'idle' && findQuery === ''"
      icon="i-lucide-text-search"
      title="Find in files"
      description="Search every workspace folder. Respects .gitignore."
    />
    <div
      v-else
      class="flex-1 min-h-0 overflow-y-auto"
    >
      <template
        v-for="group in findGroups"
        :key="group.key"
      >
        <button
          type="button"
          class="w-full flex items-center gap-1.5 px-1 py-0.5 text-sm hover:bg-elevated/60 rounded min-w-0 text-left"
          @click="toggleGroup(group.key)"
        >
          <UIcon
            :name="collapsed.has(group.key) ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'"
            class="size-3.5 text-dimmed shrink-0"
          />
          <UIcon
            :name="fileIcon(baseName(group.file))"
            class="size-4 shrink-0"
          />
          <span class="truncate min-w-0">{{ baseName(group.file) }}</span>
          <span
            v-if="groupDir(group)"
            class="text-xs text-dimmed truncate min-w-0"
            >{{ groupDir(group) }}</span
          >
          <UBadge
            size="sm"
            variant="subtle"
            color="neutral"
            class="ml-auto shrink-0"
            >{{ group.matches.length }}</UBadge
          >
        </button>
        <template v-if="!collapsed.has(group.key)">
          <button
            v-for="(match, index) in group.matches"
            :key="`${match.line}:${match.column}:${index}`"
            type="button"
            class="w-full flex gap-2 pl-6 pr-1 py-0.5 text-sm text-left hover:bg-elevated/60 rounded min-w-0"
            @click="openMatch(group.absPath, match, true)"
            @dblclick="openMatch(group.absPath, match, false)"
          >
            <span class="font-mono text-xs text-dimmed tabular-nums w-8 shrink-0 text-right">{{
              match.line
            }}</span>
            <span class="truncate font-mono text-xs min-w-0">
              <template
                v-for="(part, partIndex) in segments(match.preview, match.ranges)"
                :key="partIndex"
              >
                <mark
                  v-if="part.hit"
                  class="bg-warning/25 text-highlighted rounded-sm"
                  >{{ part.text }}</mark
                >
                <template v-else>{{ part.text }}</template>
              </template>
            </span>
          </button>
        </template>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch, type Ref } from 'vue'
import { useDebounceFn } from '@vueuse/core'
import {
  clearFind,
  findCaseSensitive,
  findError,
  findExclude,
  findFocusRequest,
  findGroups,
  findInclude,
  findIsRegex,
  findQuery,
  findStatus,
  findTotals,
  findWholeWord,
  runFind,
  type FindFileGroup
} from '@renderer/composables/useFindInFiles'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { fileIcon } from '@renderer/utils/fileIcon'
import type { SearchMatch } from '@shared/search'
import PanelEmpty from '@renderer/components/panels/_shared/PanelEmpty.vue'

const { openFile } = useFileOpen()
const inputRef = ref<{ inputRef?: { focus: () => void } | null } | null>(null)
const collapsed = ref(new Set<string>())
const runFindDebounced = useDebounceFn(() => void runFind(), 250)
const scheduleFind = (): void => void runFindDebounced()
const toggles = [
  { label: 'Match Case', icon: 'i-lucide-case-sensitive', flag: findCaseSensitive },
  { label: 'Match Whole Word', icon: 'i-lucide-whole-word', flag: findWholeWord },
  { label: 'Use Regular Expression', icon: 'i-lucide-regex', flag: findIsRegex }
]
const multiRoot = computed(() => new Set(findGroups.value.map((group) => group.rootId)).size > 1)
const summary = computed(() => {
  const { matches, files, truncated } = findTotals.value
  if (matches === 0) return 'No results'
  const text = `${matches} result${matches === 1 ? '' : 's'} in ${files} file${files === 1 ? '' : 's'}`
  return truncated ? `${text} — showing the first ${matches}. Refine the search to see more.` : text
})

watch(findFocusRequest, () => void nextTick(() => inputRef.value?.inputRef?.focus()))

function runNow(): void {
  runFindDebounced.cancel()
  void runFind()
}
function toggleFlag(flag: Ref<boolean>): void {
  flag.value = !flag.value
  runNow()
}
function onEscape(): void {
  runFindDebounced.cancel()
  clearFind()
  findQuery.value = ''
}
function toggleGroup(key: string): void {
  const next = new Set(collapsed.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  collapsed.value = next
}
function baseName(file: string): string {
  return file.slice(file.lastIndexOf('/') + 1)
}
function groupDir(group: FindFileGroup): string {
  const slash = group.file.lastIndexOf('/')
  const dir = slash === -1 ? '' : group.file.slice(0, slash)
  if (!multiRoot.value) return dir
  const root = group.rootPath.split(/[/\\]/).filter(Boolean).at(-1) ?? ''
  return dir ? `${root}/${dir}` : root
}
function segments(
  preview: string,
  ranges: SearchMatch['ranges']
): { text: string; hit: boolean }[] {
  const merged: { start: number; end: number }[] = []
  for (const range of [...ranges].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const start = Math.max(0, Math.min(range.start, preview.length))
    const end = Math.max(start, Math.min(range.end, preview.length))
    const last = merged[merged.length - 1]
    if (end <= start) continue
    if (last && start <= last.end) last.end = Math.max(last.end, end)
    else merged.push({ start, end })
  }
  const out: { text: string; hit: boolean }[] = []
  let cursor = 0
  for (const { start, end } of merged) {
    if (start > cursor) out.push({ text: preview.slice(cursor, start), hit: false })
    out.push({ text: preview.slice(start, end), hit: true })
    cursor = end
  }
  if (cursor < preview.length) out.push({ text: preview.slice(cursor), hit: false })
  return out
}
function openMatch(absPath: string, match: SearchMatch, preview: boolean): void {
  void openFile(absPath, { preview, reveal: { line: match.line, column: match.column } })
}
</script>
