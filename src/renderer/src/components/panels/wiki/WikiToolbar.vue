<template>
  <PanelHeader>
    <div class="flex min-w-0 flex-1 items-center gap-1">
      <!-- Back / forward history -->
      <UButtonGroup size="xs">
        <UTooltip text="Back">
          <UButton
            icon="i-tabler-arrow-left"
            color="neutral"
            variant="ghost"
            :disabled="!canGoBack"
            aria-label="Back"
            @click="emit('back')"
          />
        </UTooltip>
        <UTooltip text="Forward">
          <UButton
            icon="i-tabler-arrow-right"
            color="neutral"
            variant="ghost"
            :disabled="!canGoForward"
            aria-label="Forward"
            @click="emit('forward')"
          />
        </UTooltip>
      </UButtonGroup>

      <!-- Breadcrumb of the current doc path, relative to `.kleron/` -->
      <div class="flex items-center gap-1 min-w-0 flex-1 px-1 type-supporting text-dimmed">
        <template
          v-for="(seg, i) in breadcrumb"
          :key="i"
        >
          <UIcon
            v-if="i > 0"
            name="i-tabler-chevron-right"
            class="size-3 shrink-0 opacity-60"
          />
          <span :class="['truncate', i === breadcrumb.length - 1 ? 'text-muted' : '']">{{
            seg
          }}</span>
        </template>
      </div>

      <!-- Search (B3 wires WikiSearchPopover into this trigger) -->
      <UTooltip text="Search wiki">
        <UButton
          icon="i-tabler-search"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Search wiki"
          @click="emit('open-search')"
        />
      </UTooltip>

      <!-- Frontmatter metadata toggle (left-rail key/value aside) -->
      <UTooltip text="Toggle metadata">
        <UButton
          icon="i-tabler-info-circle"
          size="xs"
          :color="metaVisible ? 'primary' : 'neutral'"
          variant="ghost"
          aria-label="Toggle metadata"
          @click="emit('toggle-meta')"
        />
      </UTooltip>

      <!-- TOC toggle (B2 read-view table of contents) -->
      <UTooltip text="Toggle table of contents">
        <UButton
          icon="i-tabler-list"
          size="xs"
          :color="tocVisible ? 'primary' : 'neutral'"
          variant="ghost"
          aria-label="Toggle table of contents"
          @click="emit('toggle-toc')"
        />
      </UTooltip>

      <!-- Open in EditorPanel, when the doc exists on disk -->
      <UTooltip text="Open in Editor">
        <UButton
          icon="i-tabler-external-link"
          size="xs"
          color="neutral"
          variant="ghost"
          :disabled="!currentPath"
          aria-label="Open in Editor"
          @click="openInEditor"
        />
      </UTooltip>

      <!-- Save (edit mode only) -->
      <UTooltip
        v-if="mode === 'edit'"
        text="Save"
        :kbds="['meta', 's']"
      >
        <UButton
          icon="i-tabler-device-floppy"
          size="xs"
          :color="isDirty ? 'primary' : 'neutral'"
          variant="ghost"
          :disabled="!isDirty"
          aria-label="Save document"
          @click="emit('save')"
        />
      </UTooltip>

      <!-- Read ⇄ Edit toggle -->
      <UTooltip :text="mode === 'read' ? 'Edit' : 'Read'">
        <UButton
          :icon="mode === 'read' ? 'i-tabler-pencil' : 'i-tabler-book'"
          size="xs"
          :color="mode === 'edit' ? 'primary' : 'neutral'"
          variant="ghost"
          :aria-label="mode === 'read' ? 'Switch to edit mode' : 'Switch to read mode'"
          @click="emit('toggle-mode')"
        />
      </UTooltip>
    </div>
  </PanelHeader>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import PanelHeader from '../_shared/PanelHeader.vue'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import type { WikiMode } from '@renderer/types/wiki'

const props = defineProps<{
  currentPath: string
  mode: WikiMode
  canGoBack: boolean
  canGoForward: boolean
  /** Whether the active tab has unsaved edits (drives the Save button). */
  isDirty?: boolean
  /** Whether the read-view TOC rail is currently shown (B2). */
  tocVisible?: boolean
  /** Whether the read-view frontmatter metadata rail is currently shown. */
  metaVisible?: boolean
}>()

const emit = defineEmits<{
  back: []
  forward: []
  save: []
  'toggle-mode': []
  'toggle-toc': []
  'toggle-meta': []
  'open-search': []
}>()

const editorPanel = useEditorPanel()

/** Path segments after the `.kleron/` root (falls back to "Untitled"). */
const breadcrumb = computed<string[]>(() => {
  if (!props.currentPath) return ['Untitled']
  const norm = props.currentPath.replace(/\\/g, '/').replace(/\.md$/i, '')
  const idx = norm.indexOf('/.kleron/')
  const rel = idx >= 0 ? norm.slice(idx + '/.kleron/'.length) : norm
  return rel.split('/').filter(Boolean)
})

function openInEditor(): void {
  if (props.currentPath) editorPanel.openFile(props.currentPath, { pin: true })
}
</script>
