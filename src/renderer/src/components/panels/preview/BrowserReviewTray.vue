<template>
  <aside
    aria-label="Browser Review Tray"
    class="size-full flex flex-col min-w-0 min-h-0 overflow-hidden bg-default border-l border-default"
    data-testid="browser-review-tray"
  >
    <!-- Header -->
    <div
      class="shrink-0 flex items-center justify-between gap-1.5 px-2.5 py-1.5 border-b border-default bg-elevated/60"
    >
      <div class="flex items-center gap-1.5 min-w-0">
        <UIcon
          name="i-lucide-clipboard-list"
          class="size-3.5 text-muted shrink-0"
        />
        <span class="type-label font-medium truncate">Review Tray</span>
        <UBadge
          v-if="items.length > 0"
          :label="String(items.length)"
          size="xs"
          color="primary"
          variant="subtle"
          class="tabular-nums shrink-0"
          data-testid="review-tray-count"
        />
      </div>

      <div class="flex items-center gap-0.5 shrink-0">
        <IconButton
          v-if="items.length > 0"
          label="Clear all annotations"
          icon="i-lucide-trash-2"
          size="xs"
          variant="ghost"
          color="neutral"
          data-testid="review-tray-clear"
          @click="emit('clear')"
        />
        <IconButton
          label="Close Review Tray"
          icon="i-lucide-x"
          size="xs"
          variant="ghost"
          color="neutral"
          data-testid="review-tray-close"
          @click="emit('close')"
        />
      </div>
    </div>

    <!-- Body -->
    <div class="flex-1 min-h-0 overflow-y-auto p-2 space-y-2">
      <div
        v-if="items.length === 0"
        class="h-full flex flex-col items-center justify-center text-center px-3 py-6 gap-2.5"
        data-testid="review-tray-empty"
      >
        <UIcon
          name="i-lucide-highlighter"
          class="size-6 text-muted"
        />
        <p class="type-supporting text-muted">
          Pin multiple DOM nodes or highlight text to bundle notes for Chat or Kanban.
        </p>
        <div class="flex flex-wrap items-center justify-center gap-1.5">
          <UButton
            label="Pin DOM"
            icon="i-lucide-crosshair"
            size="xs"
            variant="soft"
            color="primary"
            :disabled="!hasActiveSession"
            data-testid="review-tray-start-dom"
            @click="emit('start-mode', 'dom')"
          />
          <UButton
            label="Highlight Text"
            icon="i-lucide-highlighter"
            size="xs"
            variant="soft"
            color="warning"
            :disabled="!hasActiveSession"
            data-testid="review-tray-start-text"
            @click="emit('start-mode', 'text')"
          />
        </div>
      </div>

      <article
        v-for="item in items"
        :key="item.id"
        class="rounded-md border p-2 space-y-1.5 transition-colors bg-elevated/40"
        :class="
          item.id === activeItemId || item.id === targetItemId
            ? 'border-primary ring-1 ring-primary/30'
            : 'border-default'
        "
        data-testid="review-tray-item"
        @mouseenter="emit('hover-item', item.id)"
        @mouseleave="emit('hover-item', null)"
        @focusin="emit('hover-item', item.id)"
        @focusout="emit('hover-item', null)"
      >
        <!-- Item header -->
        <div class="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            class="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-primary rounded-xs"
            @click="emit('select-item', item.id)"
          >
            <UBadge
              :label="`#${item.index}`"
              size="xs"
              :color="item.kind === 'text-highlight' ? 'warning' : 'primary'"
              variant="solid"
              class="tabular-nums shrink-0"
            />
            <span class="type-micro font-medium text-default truncate">
              {{ itemTitle(item) }}
            </span>
            <UBadge
              v-if="item.kind === 'dom-nodes' && item.a11y"
              :label="item.a11y.impact"
              size="xs"
              :color="impactColor(item.a11y.impact)"
              variant="subtle"
              class="shrink-0"
            />
            <UTooltip
              v-if="isOtherPage(item)"
              :text="`Captured on ${item.pageUrl ?? 'another tab'}`"
            >
              <UBadge
                label="Other page"
                size="xs"
                color="neutral"
                variant="subtle"
                class="shrink-0"
              />
            </UTooltip>
          </button>

          <div class="ml-auto flex items-center gap-0.5 shrink-0">
            <UButton
              v-if="item.kind === 'dom-nodes'"
              label="+ Node"
              size="xs"
              :variant="targetItemId === item.id ? 'soft' : 'ghost'"
              :color="targetItemId === item.id ? 'primary' : 'neutral'"
              :aria-pressed="targetItemId === item.id"
              data-testid="review-item-add-node"
              @click.stop="emit('toggle-target', item.id)"
            />
            <IconButton
              v-if="item.kind !== 'micro-recording'"
              label="Locate on page"
              icon="i-lucide-crosshair"
              size="xs"
              variant="ghost"
              color="neutral"
              :disabled="!hasActiveSession"
              data-testid="review-item-locate"
              @click.stop="emit('locate-item', item)"
            />
            <IconButton
              label="Remove annotation"
              icon="i-lucide-x"
              size="xs"
              variant="ghost"
              color="neutral"
              data-testid="review-item-delete"
              @click.stop="emit('delete-item', item.id)"
            />
          </div>
        </div>

        <!-- DOM nodes body -->
        <div
          v-if="item.kind === 'dom-nodes'"
          class="space-y-1"
        >
          <div
            v-for="(node, nodeIdx) in item.nodes"
            :key="`${item.id}-${nodeIdx}-${node.selector}`"
            class="rounded border border-default/70 bg-default px-1.5 py-1 space-y-0.5"
          >
            <div class="flex items-center gap-1 min-w-0">
              <span
                v-if="item.nodes.length > 1"
                class="type-micro font-semibold text-primary tabular-nums shrink-0"
              >
                {{ item.index }}.{{ nodeIdx + 1 }}
              </span>
              <code class="type-micro text-default truncate min-w-0 flex-1">
                {{ node.selector }}
              </code>
              <IconButton
                v-if="item.nodes.length > 1"
                label="Remove node from group"
                icon="i-lucide-minus"
                size="xs"
                variant="ghost"
                color="neutral"
                @click.stop="emit('delete-node', item.id, nodeIdx)"
              />
            </div>

            <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <button
                v-if="node.sourceBinding"
                type="button"
                class="inline-flex items-center gap-1 type-micro text-primary hover:underline truncate max-w-full text-left"
                data-testid="review-item-source-link"
                @click.stop="emit('jump-source', node.sourceBinding)"
              >
                <UIcon
                  name="i-lucide-file-code"
                  class="size-3 shrink-0"
                />
                <span class="truncate">{{ formatSourceBindingRef(node.sourceBinding) }}</span>
              </button>
              <span
                v-if="formatAnnotationRect(node.rect)"
                class="type-micro text-muted tabular-nums"
              >
                {{ formatAnnotationRect(node.rect) }}
              </span>
            </div>

            <pre
              v-if="node.htmlSnippet"
              class="type-micro text-muted overflow-hidden text-ellipsis whitespace-nowrap font-mono"
              >{{ node.htmlSnippet }}</pre>
          </div>
        </div>

        <!-- Text highlight body -->
        <div
          v-else-if="item.kind === 'text-highlight'"
          class="space-y-1"
        >
          <blockquote
            class="border-l-2 border-warning pl-2 py-0.5 type-supporting text-default bg-warning/5 rounded-r whitespace-pre-wrap break-words"
          >
            {{ item.quote }}
          </blockquote>
          <code class="block type-micro text-muted truncate">{{ item.selector }}</code>
          <button
            v-if="item.sourceBinding"
            type="button"
            class="inline-flex items-center gap-1 type-micro text-primary hover:underline truncate max-w-full text-left"
            data-testid="review-item-source-link"
            @click.stop="emit('jump-source', item.sourceBinding)"
          >
            <UIcon
              name="i-lucide-file-code"
              class="size-3 shrink-0"
            />
            <span class="truncate">{{ formatSourceBindingRef(item.sourceBinding) }}</span>
          </button>
        </div>

        <!-- Micro-recording summary, keyframe thumbnails & correlated events (WS66-5) -->
        <div
          v-else
          class="space-y-1.5"
        >
          <div class="flex flex-wrap items-center gap-1.5 type-micro text-muted">
            <span class="tabular-nums">
              {{ (item.durationMs / 1000).toFixed(1) }}s @ {{ item.fps }} fps · {{ item.scope }}
            </span>
            <UBadge
              v-if="item.scope === 'region' && item.cropRect"
              :label="`${Math.round(item.cropRect.w)}×${Math.round(item.cropRect.h)}`"
              size="xs"
              color="neutral"
              variant="subtle"
              class="tabular-nums"
            />
          </div>

          <div
            v-if="item.annotatedFrames.length > 0"
            class="flex items-start gap-1.5 overflow-x-auto pb-0.5"
          >
            <button
              v-for="frame in item.annotatedFrames"
              :key="frame.frameIndex"
              type="button"
              class="group shrink-0 w-24 space-y-0.5 text-left rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer"
              :title="`Open ${frame.caption || `frame #${frame.frameIndex + 1}`} in Media panel`"
              :aria-label="`Open ${frame.caption || `frame #${frame.frameIndex + 1}`} in Media panel`"
              data-testid="review-recording-frame-preview"
              @click.stop="emit('preview-recording-frame', item, frame)"
            >
              <div
                class="relative h-12 w-24 rounded border border-default overflow-hidden bg-elevated/40 group-hover:border-primary/70 transition-colors"
              >
                <img
                  v-if="frame.thumbDataUri"
                  :src="frame.thumbDataUri"
                  :alt="frame.caption || `Frame ${frame.frameIndex + 1}`"
                  class="size-full object-cover block"
                />
                <div
                  v-else
                  class="size-full flex items-center justify-center type-micro text-muted"
                >
                  #{{ frame.frameIndex + 1 }}
                </div>
                <span
                  class="absolute top-0.5 right-0.5 size-4 rounded bg-inverted/75 text-inverted flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity"
                  aria-hidden="true"
                >
                  <UIcon
                    name="i-lucide-maximize-2"
                    class="size-2.5"
                  />
                </span>
              </div>
              <div class="type-micro text-muted font-mono tabular-nums truncate">
                #{{ frame.frameIndex + 1 }} · +{{ frame.timestampMs }}ms
              </div>
              <div class="type-micro text-default truncate">
                {{ frame.caption || 'Key frame' }}
              </div>
            </button>
          </div>

          <div
            v-if="item.correlatedEvents.length > 0"
            class="space-y-0.5 pt-0.5"
          >
            <div
              v-for="(ev, idx) in item.correlatedEvents.slice(0, 3)"
              :key="idx"
              class="flex items-center gap-1 min-w-0 type-micro"
            >
              <UBadge
                :label="ev.source"
                size="xs"
                :color="ev.source === 'network' ? 'warning' : 'error'"
                variant="subtle"
                class="shrink-0"
              />
              <span class="font-mono text-muted tabular-nums shrink-0"
                >+{{ ev.timestampMs }}ms</span
              >
              <span class="text-muted truncate">{{ ev.summary }}</span>
            </div>
            <UBadge
              v-if="item.correlatedEvents.length > 3"
              :label="`+${item.correlatedEvents.length - 3} more events`"
              size="xs"
              color="neutral"
              variant="subtle"
            />
          </div>
        </div>

        <!-- Inline note editor -->
        <UTextarea
          :model-value="item.note"
          aria-label="Annotation note"
          placeholder="Add note…"
          size="xs"
          color="neutral"
          variant="outline"
          autoresize
          :rows="2"
          :maxrows="5"
          class="w-full"
          data-testid="review-item-note"
          @click.stop
          @update:model-value="(val) => emit('update-note', item.id, String(val ?? ''))"
        />
      </article>
    </div>

    <!-- Footer dispatch actions -->
    <div class="shrink-0 p-2 border-t border-default bg-elevated/60 flex items-center gap-1.5">
      <UButton
        label="Send to Chat"
        icon="i-lucide-send"
        size="xs"
        color="primary"
        variant="solid"
        class="flex-1 justify-center"
        :disabled="items.length === 0 || sendingToChat"
        :loading="sendingToChat"
        data-testid="review-tray-send-chat"
        @click="emit('send-to-chat')"
      />
      <UButton
        label="Kanban Card"
        icon="i-lucide-kanban"
        size="xs"
        color="neutral"
        variant="outline"
        class="flex-1 justify-center"
        :disabled="items.length === 0 || !canCreateKanban || creatingKanban"
        :loading="creatingKanban"
        data-testid="review-tray-create-kanban"
        @click="emit('create-kanban')"
      />
    </div>
  </aside>
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import type {
  BrowserAnnotateMode,
  BrowserAnnotationFrame,
  BrowserAnnotationItem,
  BrowserAnnotationMicroRecordingItem,
  BrowserAnnotationSourceBinding
} from '@shared/preview/annotations'
import type { A11yImpact } from '@shared/preview/insights'
import {
  formatAnnotationRect,
  formatSourceBindingRef,
  normalizeUrlForPinMatch
} from '@shared/preview/reviewFormat'

const props = withDefaults(
  defineProps<{
    items: readonly BrowserAnnotationItem[]
    annotateMode: BrowserAnnotateMode
    targetItemId: string | null
    activeItemId: string | null
    activeTabId?: string | null
    activePageUrl?: string | null
    hasActiveSession: boolean
    canCreateKanban: boolean
    sendingToChat?: boolean
    creatingKanban?: boolean
  }>(),
  {
    activeTabId: null,
    activePageUrl: null,
    sendingToChat: false,
    creatingKanban: false
  }
)

const emit = defineEmits<{
  close: []
  clear: []
  'start-mode': [mode: 'dom' | 'text']
  'update-note': [id: string, note: string]
  'delete-item': [id: string]
  'delete-node': [id: string, nodeIndex: number]
  'toggle-target': [id: string]
  'hover-item': [id: string | null]
  'select-item': [id: string]
  'locate-item': [item: BrowserAnnotationItem]
  'jump-source': [binding: BrowserAnnotationSourceBinding]
  'preview-recording-frame': [
    item: BrowserAnnotationMicroRecordingItem,
    frame: BrowserAnnotationFrame
  ]
  'send-to-chat': []
  'create-kanban': []
}>()

function itemTitle(item: BrowserAnnotationItem): string {
  if (item.kind === 'dom-nodes') {
    if (item.a11y) return item.a11y.ruleId
    return item.nodes.length > 1 ? `DOM Nodes (${item.nodes.length})` : 'DOM Pin'
  }
  if (item.kind === 'text-highlight') return 'Highlighted Text'
  return 'Micro-Recording'
}

function impactColor(impact: A11yImpact): 'error' | 'warning' | 'info' | 'neutral' {
  switch (impact) {
    case 'critical':
      return 'error'
    case 'serious':
      return 'warning'
    case 'moderate':
      return 'info'
    default:
      return 'neutral'
  }
}

function isOtherPage(item: BrowserAnnotationItem): boolean {
  if (props.activeTabId && item.tabId && item.tabId !== props.activeTabId) return true
  if (props.activePageUrl && item.pageUrl) {
    const a = normalizeUrlForPinMatch(props.activePageUrl)
    const b = normalizeUrlForPinMatch(item.pageUrl)
    if (a && b && a !== b) return true
  }
  return false
}
</script>
