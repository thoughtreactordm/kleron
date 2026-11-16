<template>
  <article
    :class="[
      'group/msg relative -mx-3 px-3 py-0.5 hover:bg-elevated/40',
      lead ? 'mt-3 pt-1.5' : '',
      entranceClass
    ]"
    :data-ask="ask || undefined"
    :data-card-id="id"
  >
    <!-- Off screen, the browser skips this message's style, layout and paint, as
         chat does (.chat-msg-root in chat-markdown.css). Contained here and not on
         the article, because containment clips: the hover toolbar sits above the
         article's edge. The -m-1 p-1 pair leaves room for focus rings. -->
    <div class="-m-1 flex gap-3 p-1 [contain-intrinsic-size:auto_96px] [content-visibility:auto]">
      <!-- The gutter: Familiar's face on the first of a run, the time on hover after -->
      <div :class="['flex shrink-0 justify-center', compact ? 'w-8' : 'w-18']">
        <FamiliarAvatar
          v-if="lead"
          :expression="expression"
          :size="compact ? 32 : 72"
          class="mt-0.5"
        />
        <span
          v-else
          class="type-micro mt-1 text-dimmed tabular-nums opacity-0 group-hover/msg:opacity-100"
          >{{ clockTime }}</span
        >
      </div>

      <div class="min-w-0 flex-1">
        <p
          v-if="lead"
          class="flex items-baseline gap-2"
        >
          <span
            class="text-sm font-semibold"
            :style="{ color: nameColor }"
            >{{ familiar.name }}</span
          >
          <UTooltip :text="fullTime">
            <span class="text-xs text-dimmed tabular-nums">{{ clockTime }}</span>
          </UTooltip>
        </p>

        <FamiliarMarkdown
          :text="text"
          :run-id="runId"
          :class="quiet ? 'text-sm text-muted' : 'type-voice'"
        />
        <p
          v-if="note && !open"
          class="mt-0.5 line-clamp-2 text-sm text-muted"
        >
          {{ note }}
        </p>

        <slot />

        <div
          v-if="$slots.actions"
          class="mt-2 flex flex-wrap items-center gap-1.5"
        >
          <slot name="actions" />
        </div>

        <!-- The deep dive, opened from the toolbar or the link. One rhythm for
             every card: FamiliarFacts / FamiliarDetailsSection labels, text-sm
             text-default values, chat-markdown-compact bodies. -->
        <UCollapsible
          v-if="$slots.details"
          v-model:open="open"
          class="mt-0.5"
        >
          <UButton
            :label="open ? 'Hide details' : 'Details'"
            color="neutral"
            variant="link"
            size="xs"
            trailing-icon="i-lucide-chevron-down"
            class="group p-0 text-muted hover:text-default"
            :ui="COLLAPSE_BUTTON_UI"
          />
          <template #content>
            <div
              class="mt-1.5 max-w-xl space-y-3 rounded-lg bg-elevated/50 px-3 py-2.5 text-sm text-default"
            >
              <slot name="details" />
            </div>
          </template>
        </UCollapsible>
      </div>
    </div>

    <!-- Hover toolbar, like a chat app's message actions -->
    <div
      v-if="$slots.tools"
      class="absolute -top-3 right-2 z-10 hidden items-center gap-0.5 rounded-md bg-default p-0.5 shadow-sm ring ring-default group-focus-within/msg:flex group-hover/msg:flex"
    >
      <slot name="tools" />
    </div>
  </article>
</template>

<script setup lang="ts">
/**
 * One thing Familiar tells you in the Summary feed, laid out like a message in
 * a team chat: the first of a run carries Familiar's face (wearing the
 * expression of what it says), its name in its own colour and the time; the
 * text says it in the first person; an embed below carries the run, chain,
 * PR or approval it's about, with your replies. Quieter controls sit in a
 * toolbar that shows on hover, and Details opens the deep dive.
 */
import { computed, inject } from 'vue'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useMountEntrance } from '@renderer/composables/useMountEntrance'
import FamiliarAvatar from './avatar/FamiliarAvatar.vue'
import FamiliarMarkdown from './FamiliarMarkdown.vue'
import { lookAccent } from './avatar/accent'
import { COLLAPSE_BUTTON_UI, FAMILIAR_COMPACT } from './familiarFormat'
import type { FamiliarExpression } from './avatar/kit'

const props = withDefaults(
  defineProps<{
    id: string
    /** Short markdown, first person. */
    text: string
    at: number
    /** The face it wears: what the message says. */
    expression?: FamiliarExpression
    /** The author's own words, previewed until the details open. */
    note?: string
    /** Waits on you; the thread points back at it when it's out of view. */
    ask?: boolean
    /** First of a run of messages: shows the face, name and time. */
    lead?: boolean
    /** Already settled: said quietly. */
    quiet?: boolean
    /** The run it's about, for the text's delegate job chips. */
    runId?: string
  }>(),
  { expression: 'idle', note: '', runId: undefined }
)

const familiar = useFamiliarStore()
const compact = inject(FAMILIAR_COMPACT, false)
const entranceClass = useMountEntrance()
/** Details open: the toolbar's Details button toggles it from the card. */
const open = defineModel<boolean>('open', { default: false })
const nameColor = computed(() => lookAccent(familiar.look))

const clockTime = computed(() =>
  new Date(props.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
)
const fullTime = computed(() =>
  new Date(props.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
)
</script>
