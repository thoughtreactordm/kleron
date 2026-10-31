<template>
  <!-- eslint-disable-next-line vue/no-v-html -- markdown-it with html off -->
  <div
    v-bind="$attrs"
    @click="onClick"
    @keydown.enter="onKey"
    @keydown.space="onKey"
    @dragstart="onDragStart"
    v-html="html"
  />
  <!-- A file chip's preview, as chat's (useFileRefPreview); fixed, so it escapes the feed's overflow -->
  <Teleport to="body">
    <div
      v-if="activeFileRef"
      class="fixed z-50 flex flex-col"
      :style="fileRefOverlayStyle"
    >
      <ChatFileReference
        :file-path="activeFileRef.filePath"
        :line="activeFileRef.line"
        @close="closePreview"
      />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * Familiar's markdown (spec-familiar-sidekick §4.7): the one renderer for the
 * feed, request threads, run cards, run summaries and the brief. The things it
 * names (files, `[[docs]]`, cards, artifacts, delegate jobs, runs, requests,
 * tools) are icon chips; a click opens the object and a drag pins it in a chat.
 */
import { computed } from 'vue'
import type { FamiliarAttachment } from '@shared/familiar/types'
import { useChatFileRoots } from '@renderer/composables/chatFileRoots'
import { useArtifactPanel } from '@renderer/composables/useArtifactPanel'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { useFileRefPreview } from '@renderer/composables/useFileRefPreview'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useKanbanStore } from '@renderer/stores/kanban'
import { renderFamiliarMarkdown } from '@renderer/utils/markdown'
import type { ObjectRefKind } from '@renderer/utils/markdownObjectRef'
import { attachmentContextCard, setContextCardDrag } from '@renderer/utils/familiarAttachmentCard'
import { buildKanbanContextCard } from '@renderer/utils/kanbanContextCard'
import { notifyError } from '@renderer/utils/notifyError'
import { currentTheme } from '@renderer/utils/shiki'
import ChatFileReference from '@renderer/components/chat/ChatFileReference.vue'
import { useObjectRefs } from './useObjectRefs'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  /** Markdown, as Familiar wrote it. */
  text: string
  /** The run the text is about: a delegate job chip opens it, since its Timeline holds the job. */
  runId?: string
}>()

const familiar = useFamiliarStore()
const kanban = useKanbanStore()
const refs = useObjectRefs()
const { activeFileRef, fileRefOverlayStyle, onMarkdownClick, closePreview } = useFileRefPreview()
const { openChatFile } = useFileOpen()
const fileRoots = useChatFileRoots()
const { openArtifact } = useArtifactPanel()
const { openCard } = useKanbanSidePanel()
const { openDoc } = useWikiPanel()

/** The theme is a dependency so a switch re-highlights code blocks, as chat's does. */
const html = computed(() => {
  void currentTheme.value
  return renderFamiliarMarkdown(props.text, {
    objectRefs: refs.index.value,
    ...(props.runId && { runId: props.runId })
  })
})

interface Chip {
  kind: ObjectRefKind
  target: string
  line?: number
}

function chipAt(target: EventTarget | null): Chip | null {
  const el = (target as HTMLElement | null)?.closest<HTMLElement>('[data-ref-kind]')
  const kind = el?.dataset.refKind as ObjectRefKind | undefined
  const ref = el?.dataset.refTarget
  if (!kind || !ref) return null
  const line = el?.dataset.line ? parseInt(el.dataset.line, 10) : undefined
  return { kind, target: ref, ...(line ? { line } : {}) }
}

function onClick(event: MouseEvent): void {
  const chip = chipAt(event.target)
  // Files (with their preview toggle) and web links take chat's path.
  if (!chip || chip.kind === 'file') {
    onMarkdownClick(event)
    return
  }
  event.preventDefault()
  event.stopPropagation()
  void open(chip)
}

function onKey(event: KeyboardEvent): void {
  const chip = chipAt(event.target)
  if (!chip || (event.target as HTMLElement).getAttribute('role') !== 'button') return
  event.preventDefault()
  event.stopPropagation()
  void open(chip)
}

async function open(chip: Chip): Promise<void> {
  switch (chip.kind) {
    case 'file':
      await openChatFile(chip.target, { line: chip.line, roots: fileRoots() })
      return
    case 'doc':
      openDoc(chip.target)
      return
    case 'card': {
      const card = refs.cardFor(chip.target)
      if (card) openCard(card.taskId)
      else
        notifyError({
          title: `Couldn't find ${chip.target}`,
          description: "It isn't on this project's board. Search the board for it.",
          icon: 'i-lucide-square-kanban'
        })
      return
    }
    case 'artifact':
      try {
        await openArtifact(chip.target)
      } catch (error) {
        notifyError({
          title: "Couldn't open the artifact",
          error,
          description: 'Check it still exists, then open it from the Artifacts panel.',
          icon: 'i-lucide-shapes'
        })
      }
      return
    case 'delegate':
      if (props.runId) familiar.showRun(props.runId)
      return
    case 'run':
      familiar.showRun(chip.target)
      return
    case 'request':
      familiar.showRequest(chip.target)
      return
    case 'tool':
      return
  }
}

/** What a dragged chip pins in a chat; null when there's nothing to pin. */
function attachmentFor(chip: Chip): FamiliarAttachment | null {
  switch (chip.kind) {
    case 'file':
      return { kind: 'file', path: chip.target }
    case 'doc':
      return { kind: 'doc', name: chip.target, title: chip.target }
    case 'card':
      return { kind: 'card', taskId: chip.target, title: chip.target }
    case 'artifact': {
      const meta = refs.artifactFor(chip.target)
      if (!meta) return null
      return {
        kind: 'artifact',
        artifactId: meta.id,
        artifactType: meta.type,
        title: meta.title,
        version: meta.versions.at(-1)?.version ?? 1
      }
    }
    default:
      return null
  }
}

function onDragStart(event: DragEvent): void {
  const chip = chipAt(event.target)
  if (!chip || !event.dataTransfer) return
  const onBoard = chip.kind === 'card' ? refs.cardFor(chip.target) : undefined
  const attachment = attachmentFor(chip)
  const card = onBoard
    ? buildKanbanContextCard(onBoard, kanban.columnTitle(onBoard.status))
    : attachment && attachmentContextCard(attachment)
  if (card) setContextCardDrag(event.dataTransfer, card)
  else event.preventDefault()
}
</script>
