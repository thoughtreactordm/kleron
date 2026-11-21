<template>
  <div class="flex min-w-0 flex-1 gap-3">
    <div class="relative flex min-w-0 flex-1 rounded-xl border border-default bg-default/60">
      <div class="absolute bottom-3 left-2">
        <MockFamiliarPopover
          :familiar="RYDIA"
          status="Idle"
          expression="idle"
        >
          <!-- What changed and why: the weekly digest -->
          <div class="flex gap-2">
            <FamiliarAvatar
              :look="RYDIA.look"
              expression="idle"
              :size="22"
            />
            <div
              class="flex min-w-0 flex-col gap-1.5 rounded-lg bg-elevated px-2.5 py-2 text-sm text-default"
            >
              <span class="font-semibold text-highlighted"
                >What changed and why · week of 17 Nov</span
              >
              <div
                v-for="d in digest"
                :key="d.what"
                class="flex flex-col"
              >
                <span>{{ d.what }}</span>
                <span class="type-supporting text-muted">Why: {{ d.why }}</span>
                <span class="type-micro text-dimmed">{{ d.src }}</span>
              </div>
              <ULink class="type-supporting text-primary">Full digest in the wiki</ULink>
            </div>
          </div>

          <!-- A spaced quiz question -->
          <div class="flex gap-2">
            <FamiliarAvatar
              :look="RYDIA.look"
              expression="idle"
              :size="22"
            />
            <div
              class="flex min-w-0 flex-col gap-2 rounded-lg bg-elevated px-2.5 py-2 text-sm text-default"
            >
              <span class="type-micro text-dimmed">Quiz · 1 of 2 today</span>
              <span>Why does a card in Agent To Do get its Familiar from Jev, not from rules?</span>
              <div class="flex flex-col gap-1">
                <UButton
                  v-for="(o, i) in options"
                  :key="o"
                  :label="o"
                  size="xs"
                  :color="i === 1 ? 'success' : 'neutral'"
                  :variant="i === 1 ? 'soft' : 'outline'"
                  :icon="i === 1 ? 'i-lucide-check' : undefined"
                  class="justify-start text-start"
                  :ui="{ label: 'whitespace-normal' }"
                />
              </div>
              <span class="type-supporting text-muted">
                Right. Up-front rules were the old design's foot-gun (R6); domains carry no
                permissions, so a wrong pick only costs an attempt.
              </span>
              <span class="type-micro text-dimmed"
                >spec-familiar-squad R6, R9 · next review in 4 days</span
              >
            </div>
          </div>
        </MockFamiliarPopover>
      </div>
    </div>
    <QuestionsPanel
      :questions="questions"
      :decided="decided"
    />
  </div>
</template>

<script setup lang="ts">
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import MockFamiliarPopover from './MockFamiliarPopover.vue'
import QuestionsPanel from './QuestionsPanel.vue'
import { RYDIA } from './fixtures2'

const digest = [
  {
    what: 'Policy page work stopped; Familiar became a squad.',
    why: 'Guardrails-first design had caused most of the complexity.',
    src: 'spec-familiar-squad · Why'
  },
  {
    what: 'Familiar tiles copy space tiles (chip, dot, peek).',
    why: 'One visual language in the strip; no custom rings.',
    src: 'U1, U6 · mock 1'
  }
]

const options = [
  'Jev is cheaper than rule matching',
  'Rules were up-front config, and domains carry no permissions',
  'Rules can’t read the card body'
]

const decided = [
  'R35 · Professor is a built-in domain, off by default; its output is for you.',
  'R36 · Rydia, an emerald fox. Quizzes: multiple choice and graded open questions, spaced.',
  'R36 · Digests: short in the thread, full as a weekly wiki doc.'
]

const questions: { t: string; d: string }[] = []
</script>
