<template>
  <div
    class="flex items-center gap-2 pr-3 text-xs hover:bg-elevated/50"
    :style="{ height: `${rowHeight}px`, paddingLeft: `${indent}px` }"
    @pointerenter="arm"
    @focusin="arm"
  >
    <a
      v-if="commitUrl"
      :href="commitUrl"
      target="_blank"
      class="font-mono text-primary shrink-0 hover:underline cursor-grab"
      draggable="true"
      @click.prevent="openExternal(commitUrl)"
      @dragstart="onDragStart"
      >{{ shortHash }}</a
    >
    <span
      v-else
      class="font-mono text-primary shrink-0 cursor-grab"
      draggable="true"
      @dragstart="onDragStart"
      >{{ shortHash }}</span
    >

    <UBadge
      v-for="badge in badges.visible"
      :key="badge.key"
      size="sm"
      :color="badge.color"
      :variant="badge.variant"
      :icon="badge.icon"
      :label="badge.label"
      class="shrink-0 max-w-48"
      :ui="{ label: 'truncate' }"
    >
      <template
        v-if="badge.laneDot"
        #leading
      >
        <span
          class="size-1.5 rounded-full shrink-0"
          :style="{ background: commit.color }"
        />
      </template>
    </UBadge>
    <UTooltip
      v-if="badges.hidden.length"
      :text="badges.hidden.join(', ')"
    >
      <UBadge
        size="sm"
        color="neutral"
        variant="outline"
        :label="`+${badges.hidden.length}`"
        class="shrink-0"
      />
    </UTooltip>

    <LazyTooltip
      :active="armed"
      :text="commit.subject"
    >
      <span class="flex-1 min-w-0 truncate">{{ commit.subject }}</span>
    </LazyTooltip>
    <LazyTooltip
      :active="armed"
      :text="commit.author"
    >
      <span class="hidden @lg:inline shrink-0 max-w-32 truncate text-muted">{{
        commit.author
      }}</span>
    </LazyTooltip>
    <LazyTooltip
      :active="armed"
      :text="new Date(commit.date).toLocaleString()"
    >
      <time
        :datetime="commit.date"
        class="shrink-0 w-14 text-right text-muted tabular-nums"
        >{{ timeAgo(commit.date) }}</time
      >
    </LazyTooltip>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { BadgeProps } from '@nuxt/ui'
import type { LaidOutCommit } from '@shared/gitGraph'
import { timeAgo } from '@renderer/utils/timeAgo'
import { setCommitDragData } from '@renderer/utils/commitContextCard'
import LazyTooltip from '@renderer/components/shared/LazyTooltip.vue'

const MAX_BADGES = 3

const props = defineProps<{
  commit: LaidOutCommit
  rowHeight: number
  /** Left padding that clears the graph column. */
  indent: number
  commitUrl: string | null
}>()

const shortHash = computed(() => props.commit.hash.slice(0, 7))

// History is a long virtual list; tooltips mount on first hover (see LazyTooltip).
const armed = ref(false)
function arm(): void {
  armed.value = true
}

interface Badge {
  key: string
  label: string
  color: BadgeProps['color']
  variant: BadgeProps['variant']
  icon?: string
  laneDot?: boolean
}

const badges = computed(() => {
  const all: Badge[] = []
  const refs = props.commit.refs
  refs.forEach((ref, i) => {
    if (ref.type === 'head') {
      // `HEAD -> branch` is followed by that branch; a lone HEAD is detached.
      if (refs[i + 1]?.type !== 'branch') {
        all.push({ key: 'HEAD', label: 'HEAD', color: 'primary', variant: 'solid' })
      }
      return
    }
    const key = `${ref.type}:${ref.name}`
    if (ref.type === 'branch' && refs[i - 1]?.type === 'head') {
      all.push({ key, label: ref.name, color: 'primary', variant: 'solid' })
    } else if (ref.type === 'branch') {
      all.push({ key, label: ref.name, color: 'neutral', variant: 'outline', laneDot: true })
    } else if (ref.type === 'remote') {
      all.push({
        key,
        label: ref.name,
        color: 'neutral',
        variant: 'soft',
        icon: 'i-tabler-cloud'
      })
    } else {
      all.push({
        key,
        label: ref.name,
        color: 'warning',
        variant: 'subtle',
        icon: 'i-tabler-tag'
      })
    }
  })
  return {
    visible: all.slice(0, MAX_BADGES),
    hidden: all.slice(MAX_BADGES).map((b) => b.label)
  }
})

function openExternal(url: string): void {
  window.open(url, '_blank')
}

function onDragStart(event: DragEvent): void {
  setCommitDragData(
    event,
    { fullHash: props.commit.hash, message: props.commit.subject, date: props.commit.date },
    'history'
  )
}
</script>
