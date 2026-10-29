<template>
  <div
    v-if="attachments.length"
    class="mt-2 flex max-w-2xl flex-col gap-1.5"
  >
    <!-- Artifacts, links, files and videos: a row each -->
    <div
      v-for="row in rows"
      :key="row.key"
      draggable="true"
      @dragstart="onDragStart($event, row.attachment)"
    >
      <ChatArtifactCard
        v-if="row.attachment.kind === 'artifact'"
        :artifact-id="row.attachment.artifactId"
        :artifact-type="row.attachment.artifactType"
        :title="row.attachment.title"
        :version="row.attachment.version"
      />
      <UCard
        v-else
        variant="subtle"
        :ui="ROW_UI"
      >
        <div class="flex items-start gap-2.5">
          <div
            v-if="row.thumb"
            class="relative w-24 shrink-0 overflow-hidden rounded-md border border-default bg-elevated"
          >
            <img
              :src="row.thumb"
              alt=""
              class="block aspect-video w-full object-cover"
              loading="lazy"
            />
            <UIcon
              v-if="row.video"
              name="i-lucide-circle-play"
              class="absolute inset-0 m-auto size-6 rounded-full bg-default/70 text-highlighted"
            />
          </div>
          <UIcon
            v-else
            :name="row.video ? ICONS.video : ICONS[row.attachment.kind]"
            class="mt-0.5 size-4 shrink-0 text-muted"
          />
          <div class="min-w-0 flex-1">
            <UButton
              :label="row.title"
              color="neutral"
              variant="link"
              size="sm"
              class="max-w-full p-0 font-medium"
              :ui="{ label: 'truncate' }"
              @click="open(row.attachment)"
            />
            <p
              v-if="row.where && row.where !== row.title"
              class="truncate text-xs text-muted"
            >
              {{ row.where }}
            </p>
            <p
              v-if="row.attachment.kind === 'link' && row.attachment.note"
              class="line-clamp-2 text-xs text-muted"
            >
              {{ row.attachment.note }}
            </p>
          </div>
        </div>
      </UCard>
    </div>

    <!-- Images, from their local copies -->
    <div
      v-if="images.length"
      class="flex flex-wrap gap-2"
    >
      <figure
        v-for="image in images"
        :key="image.path"
        draggable="true"
        class="overflow-hidden rounded-lg border border-default bg-elevated"
        @dragstart="onDragStart($event, image)"
      >
        <img
          v-if="media[image.path]"
          :src="media[image.path]!"
          :alt="image.caption || 'Image'"
          class="block max-h-64 max-w-full object-contain"
          loading="lazy"
        />
        <div
          v-else
          class="flex h-24 w-40 items-center justify-center gap-1.5 text-xs text-muted"
        >
          <UIcon
            :name="media[image.path] === null ? 'i-lucide-image-off' : 'i-lucide-image'"
            class="size-4"
          />
          {{ media[image.path] === null ? 'Image unavailable' : 'Loading…' }}
        </div>
        <figcaption
          v-if="image.caption"
          class="border-t border-default px-3 py-1.5 text-xs text-muted"
        >
          {{ image.caption }}
        </figcaption>
      </figure>
    </div>

    <!-- Cards and wiki docs: chips -->
    <div
      v-if="chips.length"
      class="flex flex-wrap gap-1.5"
    >
      <UButton
        v-for="chip in chips"
        :key="attachmentKey(chip)"
        draggable="true"
        :icon="ICONS[chip.kind]"
        :label="chip.kind === 'card' ? `${chip.taskId} · ${chip.title}` : chip.title"
        color="neutral"
        variant="soft"
        size="xs"
        class="max-w-72"
        :ui="{ label: 'truncate' }"
        @click="open(chip)"
        @dragstart="onDragStart($event, chip)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * What one of Familiar's cards carries besides words (spec-familiar-sidekick
 * SK9, §4.7): artifacts as chat's artifact card, links, files and videos as
 * rows, images from their local copies, kanban cards and wiki docs as chips.
 * Each one drags into a chat as a context card. With link previews on, a link
 * or web video row shows its page's title and thumbnail.
 */
import { computed, reactive, watch } from 'vue'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import {
  attachmentKey,
  webVideoOf,
  type FamiliarAttachment,
  type LinkPreview
} from '@shared/familiar/types'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { setPillDragImage } from '@renderer/utils/dragImage'
import { notifyError } from '@renderer/utils/notifyError'
import { buildKanbanContextCard } from '@renderer/utils/kanbanContextCard'
import { attachmentContextCard, attachmentTitle } from '@renderer/utils/familiarAttachmentCard'
import ChatArtifactCard from '@renderer/components/chat/ChatArtifactCard.vue'

const props = defineProps<{ attachments: FamiliarAttachment[] }>()

type Kind = FamiliarAttachment['kind']
type Of<K extends Kind> = Extract<FamiliarAttachment, { kind: K }>

const ICONS: Readonly<Record<Kind, string>> = {
  artifact: 'i-lucide-shapes',
  image: 'i-lucide-image',
  link: 'i-lucide-link',
  file: 'i-lucide-file',
  card: 'i-lucide-square-kanban',
  doc: 'i-lucide-book-open',
  video: 'i-lucide-video'
}
const ROW_UI = { body: 'px-3 py-2 sm:px-3 sm:py-2' }

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const { openFile } = useFileOpen()
const { openCard } = useKanbanSidePanel()
const { openDoc } = useWikiPanel()

type RowAttachment = Of<'artifact'> | Of<'link'> | Of<'file'> | Of<'video'>
const ROW_KINDS: ReadonlySet<Kind> = new Set(['artifact', 'link', 'file', 'video'])

/** Where a row points, under its title. */
function whereOf(a: RowAttachment): string {
  if (a.kind === 'link') return a.url
  if (a.kind === 'file') return a.path
  if (a.kind === 'video') return a.url ?? a.path ?? ''
  return ''
}

/** The web page a row points at, which may have a preview: a link, or a video by URL. */
function urlOf(a: RowAttachment): string | null {
  return a.kind === 'link' ? a.url : a.kind === 'video' ? (a.url ?? null) : null
}

const previewsOn = computed(() => settingsStore.get('familiar.linkPreviews.enabled') === true)

/**
 * Each link's preview by URL: undefined while it loads, null when there is
 * none. Its title is the page's own text, so it is only shown here: a dragged
 * row carries the attachment's title, never the page's (D19).
 */
const previews = reactive<Record<string, LinkPreview | null | undefined>>({})

const rows = computed(() =>
  props.attachments
    .filter((a): a is RowAttachment => ROW_KINDS.has(a.kind))
    .map((attachment) => {
      const url = urlOf(attachment)
      const preview = url && previewsOn.value ? previews[url] : undefined
      const thumbPath =
        preview?.thumbPath ?? (attachment.kind === 'video' ? attachment.thumbPath : undefined)
      const ownTitle =
        attachment.kind === 'link' || attachment.kind === 'video' ? attachment.title : undefined
      return {
        key: attachmentKey(attachment),
        attachment,
        where: whereOf(attachment),
        title: ownTitle ?? preview?.title ?? attachmentTitle(attachment),
        thumb: thumbPath ? (media[thumbPath] ?? null) : null,
        video: attachment.kind === 'video' || (url !== null && webVideoOf(url) !== null)
      }
    })
)
const images = computed(() => props.attachments.filter((a): a is Of<'image'> => a.kind === 'image'))
const chips = computed(() =>
  props.attachments.filter(
    (a): a is Of<'card'> | Of<'doc'> => a.kind === 'card' || a.kind === 'doc'
  )
)

/** Each image's data URI by path: undefined while it loads, null when it can't. */
const media = reactive<Record<string, string | null | undefined>>({})

/** Read one of Familiar's media files into `media`, once. */
function loadMedia(path: string): void {
  if (path in media) return
  media[path] = undefined
  window.api
    .familiarMedia(path)
    .then((uri) => (media[path] = uri))
    .catch(() => (media[path] = null))
}

watch(
  images,
  (list) => {
    for (const { path } of list) loadMedia(path)
  },
  { immediate: true }
)

// Video thumbnails the attachment already carries.
watch(
  () => props.attachments,
  (list) => {
    for (const a of list) if (a.kind === 'video' && a.thumbPath) loadMedia(a.thumbPath)
  },
  { immediate: true }
)

// Previews are fetched only while the setting is on (SK9). A failed fetch is
// transient (errorStrategy): it stays quiet and the row stays a plain link.
watch(
  [() => props.attachments, previewsOn],
  ([list, on]) => {
    if (!on) return
    for (const a of list) {
      if (a.kind !== 'link' && a.kind !== 'video') continue
      const url = a.url
      if (!url || url in previews) continue
      previews[url] = undefined
      window.api
        .familiarLinkPreview(url)
        .then((preview) => {
          previews[url] = preview
          if (preview?.thumbPath) loadMedia(preview.thumbPath)
        })
        .catch(() => (previews[url] = null))
    }
  },
  { immediate: true }
)

async function open(attachment: FamiliarAttachment): Promise<void> {
  switch (attachment.kind) {
    case 'link':
      await openUrl(attachment.url)
      return
    // A web video opens out, never embedded (OQ2); a local one plays in MediaPanel.
    case 'video':
      if (attachment.url) await openUrl(attachment.url)
      else if (attachment.path) await openPath(attachment.path)
      return
    case 'file':
      await openPath(attachment.path)
      return
    case 'card':
      openCard(attachment.taskId)
      return
    case 'doc':
      openDoc(attachment.name)
      return
  }
}

/** A local file, routed by type: a video or image to MediaPanel, code to the editor. */
async function openPath(path: string): Promise<void> {
  try {
    await openFile(path)
  } catch (error) {
    notifyError({
      title: `Couldn't open ${path.split(/[\\/]/).pop() ?? path}`,
      error,
      description: 'Check the file still exists, then open it from the Explorer.',
      icon: 'i-lucide-file-x'
    })
  }
}

async function openUrl(url: string): Promise<void> {
  try {
    await window.api.openExternal(url)
  } catch (error) {
    notifyError({
      title: `Couldn't open ${url}`,
      error,
      description: 'Copy the link from the card and open it in your browser.',
      icon: 'i-lucide-link-2-off'
    })
  }
}

function onDragStart(e: DragEvent, attachment: FamiliarAttachment): void {
  if (!e.dataTransfer) return
  const onBoard = attachment.kind === 'card' ? kanban.cardByTaskId(attachment.taskId) : undefined
  const card = onBoard
    ? buildKanbanContextCard(onBoard, kanban.columnTitle(onBoard.status))
    : attachmentContextCard(attachment, {
        dataUri: attachment.kind === 'image' ? (media[attachment.path] ?? undefined) : undefined
      })
  if (!card) return
  e.dataTransfer.effectAllowed = 'copy'
  e.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
  e.dataTransfer.setData('text/plain', card.summary)
  setPillDragImage(e.dataTransfer, card.title, { tone: 'neutral', offsetX: 0, offsetY: 0 })
}
</script>
