<template>
  <UContextMenu :items="contextItems">
    <div
      class="flex items-center gap-2 group rounded px-1 cursor-default overflow-hidden hover:bg-elevated/50 focus:outline-none focus-visible:bg-elevated/50 border-l-2 border-transparent"
      :style="[
        { height: rowHeight + 'px' },
        isOnHoveredLane ? { borderLeftColor: commit.color } : {}
      ]"
      :data-lane="commit.lane"
      tabindex="0"
      @mouseenter="onEnter"
      @mouseleave="onLeave"
      @focus="onEnter"
      @blur="onLeave"
    >
      <a
        v-if="hashUrl"
        :href="hashUrl"
        target="_blank"
        class="text-primary shrink-0 font-mono text-xs hover:underline cursor-grab"
        draggable="true"
        @click.prevent="openHash"
        @dragstart="onDragStart"
        >{{ shortHash }}</a
      >
      <span
        v-else
        class="text-primary shrink-0 font-mono text-xs cursor-grab"
        draggable="true"
        @dragstart="onDragStart"
        >{{ shortHash }}</span
      >

      <template
        v-for="(ref, idx) in displayRefs"
        :key="idx"
      >
        <!-- HEAD -> branch: filled primary pill (not clickable) -->
        <UTooltip
          v-if="ref.kind === 'head-branch'"
          :text="'HEAD → ' + ref.name"
        >
          <span
            class="inline-flex items-center gap-0.5 shrink-0 text-[10px] leading-none font-medium px-1.5 py-0.5 rounded-full bg-primary text-inverted"
            :title="'HEAD → ' + ref.name"
          >
            <UIcon
              name="i-lucide-arrow-right"
              class="size-2.5"
            />
            {{ ref.name }}
          </span>
        </UTooltip>
        <!-- HEAD (detached) -->
        <UTooltip
          v-else-if="ref.kind === 'head'"
          text="HEAD (detached)"
        >
          <span
            class="inline-flex items-center shrink-0 text-[10px] leading-none font-medium px-1.5 py-0.5 rounded-full bg-primary text-inverted"
            title="HEAD (detached)"
          >
            HEAD
          </span>
        </UTooltip>
        <!-- Local branch: filled, clickable to checkout -->
        <UTooltip
          v-else-if="ref.kind === 'branch'"
          :text="`Checkout branch ${ref.name}`"
        >
          <button
            type="button"
            class="ref-pill inline-flex items-center shrink-0 text-[10px] leading-none font-medium px-1.5 py-0.5 rounded-full text-inverted cursor-pointer transition-shadow"
            :style="{ backgroundColor: commit.color, '--pill-glow': commit.color + '66' }"
            :title="`Checkout branch ${ref.name}`"
            @click.stop="onPillCheckout(ref.name, null)"
          >
            {{ ref.name }}
          </button>
        </UTooltip>
        <!-- Remote branch: outline, clickable to create local tracking branch -->
        <UTooltip
          v-else-if="ref.kind === 'remote'"
          :text="`Create local tracking branch from ${ref.name} and check out`"
        >
          <button
            type="button"
            class="ref-pill inline-flex items-center shrink-0 text-[10px] leading-none font-medium px-1.5 py-0.5 rounded-full border bg-transparent cursor-pointer transition-shadow"
            :style="{
              borderColor: commit.color,
              color: commit.color,
              '--pill-glow': commit.color + '66'
            }"
            :title="`Create local tracking branch from ${ref.name} and check out`"
            @click.stop="onPillCheckout(stripRemotePrefix(ref.name), ref.name)"
          >
            {{ ref.name }}
          </button>
        </UTooltip>
        <!-- Tag: outline warning (inert) -->
        <UTooltip
          v-else-if="ref.kind === 'tag'"
          :text="'tag: ' + ref.name"
        >
          <span
            class="inline-flex items-center gap-0.5 shrink-0 text-[10px] leading-none font-medium px-1.5 py-0.5 rounded-full border border-warning text-warning bg-transparent"
            :title="'tag: ' + ref.name"
          >
            <UIcon
              name="i-lucide-tag"
              class="size-2.5"
            />
            {{ ref.name }}
          </span>
        </UTooltip>
        <!-- "+N more" overflow pill -->
        <UTooltip
          v-else-if="ref.kind === 'more'"
          :text="ref.allNames.join(', ')"
        >
          <span
            class="inline-flex items-center shrink-0 text-[10px] leading-none font-medium px-1.5 py-0.5 rounded-full border border-default text-muted bg-transparent cursor-help"
            :title="ref.allNames.join(', ')"
          >
            +{{ ref.count }} more
          </span>
        </UTooltip>
      </template>

      <UTooltip :text="commit.subject">
        <span
          class="flex-1 text-xs truncate"
          :title="commit.subject"
          >{{ commit.subject }}</span
        >
      </UTooltip>

      <UTooltip :text="commit.author">
        <span
          class="text-xs text-muted truncate max-w-24 shrink-0 hidden @lg:inline"
          :title="commit.author"
          >{{ commit.author }}</span
        >
      </UTooltip>

      <span class="text-xs text-muted shrink-0 opacity-0 group-hover:opacity-100">{{
        relativeTime(commit.date)
      }}</span>
    </div>
  </UContextMenu>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import type { LaidOutCommit } from '@shared/gitGraph'
import type { ContextCard } from '@shared/contextCards'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import { useContextCardsStore } from '@renderer/stores/contextCards'

interface Props {
  commit: LaidOutCommit
  githubBase?: string | null
  rowHeight?: number
  hoveredLane?: number | null
  showRemoteRefs?: boolean
  dirtyFileCount?: number
}

const props = withDefaults(defineProps<Props>(), {
  githubBase: null,
  rowHeight: 24,
  hoveredLane: null,
  showRemoteRefs: true,
  dirtyFileCount: 0
})

interface CheckoutRequest {
  localBranch: string
  trackRemote: string | null
}

const emit = defineEmits<{
  (e: 'hover-lane', lane: number | null): void
  (e: 'checkout', payload: CheckoutRequest): void
}>()

const contextCardsStore = useContextCardsStore()

const shortHash = computed(() => props.commit.hash.slice(0, 7))

const hashUrl = computed(() =>
  props.githubBase ? `${props.githubBase}/commit/${props.commit.hash}` : null
)

const isOnHoveredLane = computed(
  () => props.hoveredLane !== null && props.hoveredLane === props.commit.lane
)

type DisplayRef =
  | { kind: 'head' | 'head-branch' | 'branch' | 'remote' | 'tag'; name: string }
  | { kind: 'more'; count: number; allNames: string[] }

const MAX_VISIBLE_REFS = 3
const OVERFLOW_VISIBLE = 2

const displayRefs = computed<DisplayRef[]>(() => {
  const refs = props.commit.refs.filter((r) => props.showRemoteRefs || r.type !== 'remote')
  const out: DisplayRef[] = []
  const hasHead = refs.some((r) => r.type === 'head')
  const branchForHead = refs.find((r) => r.type === 'branch')

  if (hasHead && branchForHead) {
    out.push({ kind: 'head-branch', name: branchForHead.name })
  } else if (hasHead) {
    out.push({ kind: 'head', name: 'HEAD' })
  }

  for (const r of refs) {
    if (r.type === 'head') continue
    if (hasHead && branchForHead && r === branchForHead) continue
    if (r.type === 'branch') out.push({ kind: 'branch', name: r.name })
    else if (r.type === 'remote') out.push({ kind: 'remote', name: r.name })
    else if (r.type === 'tag') out.push({ kind: 'tag', name: r.name })
  }

  if (out.length > MAX_VISIBLE_REFS) {
    const visible = out.slice(0, OVERFLOW_VISIBLE)
    const hidden = out.slice(OVERFLOW_VISIBLE)
    const allNames = hidden.map((r) => (r.kind === 'more' ? '' : r.name)).filter(Boolean)
    visible.push({ kind: 'more', count: hidden.length, allNames })
    return visible
  }
  return out
})

function relativeTime(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const m = Math.floor(diff / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  if (d < 30) return `${d}d ago`
  return `${Math.floor(d / 30)}mo ago`
}

function buildCard(): ContextCard {
  const c = props.commit
  return {
    id: crypto.randomUUID(),
    type: 'git-diff',
    title: `${shortHash.value} — ${c.subject}`,
    summary: `Commit ${c.hash}`,
    content: `${shortHash.value} ${c.subject}`,
    source: {
      panelId: 'git-panel',
      metadata: {
        commitHash: c.hash,
        commitMessage: c.subject,
        date: c.date
      }
    },
    pinned: true,
    createdAt: Date.now()
  }
}

function openHash(): void {
  if (hashUrl.value) window.open(hashUrl.value, '_blank')
}

function onDragStart(event: DragEvent): void {
  if (!event.dataTransfer) return
  const card = buildCard()
  event.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
  event.dataTransfer.setData('text/plain', `${shortHash.value} ${props.commit.subject}`)
  event.dataTransfer.effectAllowed = 'copy'
}

function pinToChat(): void {
  contextCardsStore.add(buildCard())
}

function onEnter(): void {
  emit('hover-lane', props.commit.lane)
}

function onLeave(): void {
  emit('hover-lane', null)
}

/**
 * Multi-remote setups (e.g. `upstream/main`) work because we strip everything
 * up to and including the first slash, not just `origin/`. Tracking-branch
 * creation still defaults to whatever remote git resolves the ref against.
 */
function stripRemotePrefix(remoteName: string): string {
  const slash = remoteName.indexOf('/')
  return slash >= 0 ? remoteName.slice(slash + 1) : remoteName
}

function onPillCheckout(localBranch: string, trackRemote: string | null): void {
  emit('checkout', { localBranch, trackRemote })
}

const contextItems = computed<ContextMenuItem[][]>(() => [
  [
    {
      label: 'Pin to Chat',
      icon: 'i-lucide-pin',
      onSelect: () => pinToChat()
    }
  ]
])
</script>

<style scoped>
.ref-pill {
  box-shadow: 0 0 0 0 transparent;
}
.ref-pill:hover {
  box-shadow: 0 0 0 2px var(--pill-glow);
}
</style>
