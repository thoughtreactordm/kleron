<template>
  <div class="flex min-w-0 flex-1 gap-3">
    <div class="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto">
      <!-- A running job: an ordinary chat in its space, with a job header -->
      <section
        class="flex min-h-0 flex-col overflow-hidden rounded-xl border border-default bg-default"
      >
        <header class="flex items-center gap-2.5 border-b border-default px-3 py-2">
          <FamiliarAvatar
            :look="VIVI.look"
            expression="working"
            :size="26"
            :badge="false"
          />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="truncate text-sm font-semibold text-highlighted"
                >WS9-4 · Dock tabs keep their width</span
              >
              <UBadge
                label="Running · 14m"
                color="success"
                variant="subtle"
                size="sm"
              />
            </div>
            <div class="type-micro flex items-center gap-1.5 text-muted">
              <span>Vivi's job in Kleron</span>
              <span class="text-dimmed">·</span>
              <UIcon
                name="i-tabler-git-branch"
                class="size-3"
              />
              <span class="font-mono">vivi/ws9-4-dock-tabs</span>
              <span class="text-dimmed">·</span>
              <span>worktree · unattended</span>
            </div>
          </div>
          <UButton
            label="Take over"
            icon="i-tabler-hand-stop"
            size="xs"
            color="neutral"
            variant="soft"
          />
          <UButton
            icon="i-tabler-square"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="Stop"
          />
          <UButton
            icon="i-tabler-layout-kanban"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="Open card"
          />
        </header>

        <div class="flex flex-col gap-2.5 px-4 py-3">
          <UCollapsible>
            <UButton
              label="Job brief: playbook, card, 3 memory entries"
              icon="i-tabler-file-text"
              color="neutral"
              variant="ghost"
              size="xs"
              trailing-icon="i-tabler-chevron-down"
              class="text-muted"
            />
            <template #content>
              <div class="type-supporting mt-1 rounded-md bg-elevated p-2.5 text-muted">
                Playbook: keep main green… · Card WS9-4 (acceptance: widths survive reload and
                re-dock) · Memory: “dock widths live in layout store”, “run test:run before PR”,
                “you prefer one PR per card”
              </div>
            </template>
          </UCollapsible>

          <div class="flex gap-2.5">
            <FamiliarAvatar
              :look="VIVI.look"
              expression="working"
              :size="24"
            />
            <div class="rounded-lg bg-elevated px-3 py-2 text-sm text-default">
              The width resets because the panel restore reads the default size before the stored
              one. I'll read the stored size first and add a layout test.
            </div>
          </div>

          <div class="ms-8 flex flex-col gap-1">
            <div
              v-for="step in steps"
              :key="step.text"
              class="type-supporting flex items-center gap-2 text-muted"
            >
              <UIcon
                :name="step.icon"
                class="size-3.5 shrink-0"
                :class="step.cls"
              />
              <span class="truncate font-mono text-xs">{{ step.text }}</span>
            </div>
          </div>

          <!-- Hand-off (R32): filed, not messaged -->
          <div
            class="ms-8 flex items-center gap-2 rounded-md border border-default bg-muted px-2.5 py-1.5"
          >
            <UIcon
              name="i-tabler-paw"
              class="size-3.5 shrink-0 text-primary"
            />
            <span class="type-supporting min-w-0 flex-1 text-default">
              Filed <b>WS9-8 · Acceptance criteria for dock tab overflow</b> into Agent To Do
            </span>
            <UBadge
              label="Routed to Cid"
              color="neutral"
              variant="soft"
              size="sm"
            />
          </div>

          <!-- A hard line met (R14): refused in the job, handed back to you -->
          <div
            class="ms-8 flex items-center gap-2 rounded-md border border-warning/30 bg-warning/5 px-2.5 py-1.5"
          >
            <UIcon
              name="i-tabler-hand-stop"
              class="size-3.5 shrink-0 text-warning"
            />
            <span class="type-supporting min-w-0 flex-1 text-default">
              <span class="font-mono text-xs">gh pr comment 409</span> waits for you: posting as
              you. The draft is in Needs you.
            </span>
          </div>

          <div class="flex gap-2.5">
            <FamiliarAvatar
              :look="VIVI.look"
              expression="working"
              :size="24"
            />
            <div class="rounded-lg bg-elevated px-3 py-2 text-sm text-default">
              Checks pass locally. Opening the PR now.
            </div>
          </div>

          <!-- You can steer a running job -->
          <div class="max-w-md self-end rounded-lg bg-accented px-3 py-2 text-sm text-default">
            Also keep the width when a tab is popped out and back.
          </div>
          <div class="ms-8 type-supporting flex items-center gap-2 text-muted">
            <UIcon
              name="i-tabler-corner-down-right"
              class="size-3.5"
            />
            Vivi read this at its next step.
          </div>
        </div>
        <div class="border-t border-default p-3">
          <UInput
            placeholder="Steer Vivi… it reads this at its next step"
            size="md"
            class="w-full"
          >
            <template #trailing>
              <UButton
                icon="i-tabler-arrow-up"
                size="xs"
                aria-label="Send"
              />
            </template>
          </UInput>
        </div>
      </section>

      <!-- The stuck ending -->
      <section class="flex flex-col overflow-hidden rounded-xl border border-warning/30 bg-default">
        <header class="flex items-center gap-2.5 border-b border-default px-3 py-2">
          <FamiliarAvatar
            :look="VIVI.look"
            expression="failed"
            :size="26"
            :badge="false"
          />
          <span class="flex-1 truncate text-sm font-semibold text-highlighted"
            >WS9-7 · Folder tabs: overflow menu</span
          >
          <UBadge
            label="Stuck"
            color="warning"
            variant="subtle"
            size="sm"
          />
        </header>
        <div class="flex flex-col gap-2.5 px-4 py-3">
          <div class="flex gap-2.5">
            <FamiliarAvatar
              :look="VIVI.look"
              expression="failed"
              :size="24"
            />
            <div class="rounded-lg bg-elevated px-3 py-2 text-sm text-default">
              The overflow test passes locally but fails on CI's Windows runner, and I can't
              reproduce it here. I've stopped after three tries. The branch has my work so far; the
              card is back in Agent To Do.
            </div>
          </div>
          <div class="ms-8 flex flex-wrap gap-1.5">
            <UButton
              label="Give a hint and retry"
              icon="i-tabler-bulb"
              size="xs"
            />
            <UButton
              label="Take over"
              icon="i-tabler-hand-stop"
              size="xs"
              color="neutral"
              variant="soft"
            />
            <UButton
              label="Move to To Do (yours)"
              icon="i-tabler-user"
              size="xs"
              color="neutral"
              variant="soft"
            />
          </div>
        </div>
      </section>
      <!-- After Take over (U14): the same chat, now yours -->
      <section class="flex flex-col overflow-hidden rounded-xl border border-default bg-default">
        <header class="flex items-center gap-2.5 border-b border-default px-3 py-2">
          <UIcon
            name="i-tabler-message-circle"
            class="size-4 text-muted"
          />
          <span class="flex-1 truncate text-sm font-semibold text-highlighted"
            >WS9-7 · Folder tabs: overflow menu</span
          >
          <UBadge
            label="Your chat"
            color="neutral"
            variant="subtle"
            size="sm"
          />
          <span class="type-micro font-mono text-muted">vivi/ws9-7-folder-tabs</span>
        </header>
        <div class="flex flex-col gap-2.5 px-4 py-3">
          <div
            class="type-supporting flex items-center gap-2 rounded-md border border-default bg-muted px-2.5 py-1.5 text-muted"
          >
            <FamiliarAvatar
              :look="VIVI.look"
              expression="idle"
              :size="16"
            />
            You took over from Vivi at 11:20. The card is In Progress under you, and the worktree
            and branch stay. Pick your agent and carry on.
          </div>
        </div>
        <div class="border-t border-default p-3">
          <UInput
            placeholder="Message Claude…"
            size="md"
            class="w-full"
          >
            <template #trailing>
              <UButton
                icon="i-tabler-arrow-up"
                size="xs"
                aria-label="Send"
              />
            </template>
          </UInput>
        </div>
      </section>
    </div>
    <QuestionsPanel
      :questions="questions"
      :decided="decided"
    />
  </div>
</template>

<script setup lang="ts">
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { VIVI } from '../squad/fixtures'
import QuestionsPanel from './QuestionsPanel.vue'

const steps = [
  { icon: 'i-tabler-file-search', cls: '', text: 'Read src/renderer/src/stores/layout.ts' },
  { icon: 'i-tabler-file-pencil', cls: 'text-info', text: 'Edit layout.ts (+14 −6)' },
  {
    icon: 'i-tabler-file-plus',
    cls: 'text-info',
    text: 'Write __tests__/dockWidths.test.ts'
  },
  {
    icon: 'i-tabler-circle-check',
    cls: 'text-success',
    text: 'npm run test:run · 312 passed'
  }
]

const decided = [
  'U14 · Take over stops the Familiar, card to In Progress under you, worktree stays, and the job chat becomes your ordinary chat (bottom).',
  'U15 · Steer from the job chat and from the thread.',
  'U16 · The job brief stays, collapsed, carrying relevant context.',
  'U17 · Stuck after 3 failed tries, with these three ways out.'
]

const questions: { t: string; d: string }[] = []
</script>
