<template>
  <!-- A per-space "Familiars work here" switch (follow-up to ws37/skip-non-git-spaces).
       Left: the Hub's Active space cards, markup from HubSpacesColumn.vue, with the
       switch in each card's menu. Right: the Squad box naming the spaces it skips. -->
  <div class="flex gap-10 p-8">
    <nav
      aria-label="Spaces"
      class="flex w-75 flex-col gap-4 px-1 py-3"
    >
      <header class="flex items-center gap-2 px-2">
        <h2 class="flex-1 text-sm font-semibold text-highlighted">Spaces</h2>
      </header>
      <div class="flex flex-col gap-1.5 px-2">
        <p class="type-section-label text-muted">Active</p>
        <div
          v-for="row in rows"
          :key="row.space.id"
          class="group relative"
        >
          <UButton
            color="neutral"
            variant="ghost"
            class="w-full flex-col items-stretch gap-1 rounded-xl border border-default bg-default px-3 py-2.5 pe-9 text-start transition-colors hover:bg-elevated/60"
          >
            <span class="flex items-center gap-2">
              <SpaceMark
                :space="row.space"
                size="sm"
                class="text-xs text-toned"
              />
              <span class="flex min-w-0 flex-1 items-center gap-2">
                <span class="truncate text-sm font-semibold text-highlighted">
                  {{ row.space.name }}
                </span>
              </span>
              <span
                class="size-2 shrink-0 rounded-full bg-success"
                aria-hidden="true"
              />
            </span>
            <!-- 2: where it runs, which branch, and whether Familiars run here -->
            <span class="flex min-w-0 items-center gap-1.5 text-xs text-muted">
              <UIcon
                name="i-lucide-laptop"
                class="size-3.5 shrink-0"
              />
              <span class="shrink-0">{{ row.space.location }}</span>
              <template v-if="row.space.branch">
                <UIcon
                  name="i-lucide-git-branch"
                  class="ms-1 size-3.5 shrink-0"
                />
                <span class="truncate font-mono">{{ row.space.branch }}</span>
              </template>
              <UTooltip
                v-if="skipReason(row)"
                :text="skipReason(row)!"
              >
                <span class="ms-auto flex shrink-0 items-center gap-1 text-dimmed">
                  <UIcon
                    name="i-lucide-paw-print"
                    class="size-3.5"
                  />
                  <span>{{ row.git ? 'Off' : 'No git' }}</span>
                </span>
              </UTooltip>
            </span>
            <span class="flex min-w-0 items-center gap-1.5 text-xs text-toned">
              <span class="truncate">{{ row.activity }}</span>
            </span>
          </UButton>
          <UDropdownMenu
            :items="menuItems(row)"
            :content="{ align: 'end' }"
            :modal="false"
            :default-open="row.space.id === 'sp-hypr'"
            size="sm"
          >
            <UButton
              icon="i-lucide-ellipsis"
              :aria-label="`Actions for ${row.space.name}`"
              color="neutral"
              variant="ghost"
              size="xs"
              class="absolute end-1.5 bottom-1.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
            />
          </UDropdownMenu>
        </div>
      </div>
    </nav>

    <!-- The Squad box, trimmed to the lines around the new one (HubSquadBox.vue). -->
    <section
      class="flex h-fit w-80 shrink-0 flex-col gap-3 rounded-xl border border-default bg-default px-3 py-2.5"
      aria-label="Squad"
    >
      <div class="flex items-center gap-2">
        <UIcon
          name="i-lucide-paw-print"
          class="size-4 shrink-0 text-muted"
        />
        <h2 class="flex-1 text-sm font-semibold text-highlighted">Squad</h2>
      </div>
      <ul class="flex flex-col gap-1.5">
        <li
          v-for="f in familiars"
          :key="f.name"
          class="flex items-center gap-2"
        >
          <FamiliarAvatar
            :look="f.look"
            expression="idle"
            :size="20"
            :badge="false"
          />
          <span class="text-sm font-medium text-highlighted">{{ f.name }}</span>
          <span class="type-supporting min-w-0 flex-1 truncate text-muted">{{ f.doing }}</span>
        </li>
      </ul>
      <div class="type-supporting flex items-center gap-2 text-toned">
        <UIcon
          name="i-lucide-calendar-clock"
          class="size-3.5 shrink-0 text-dimmed"
        />
        <span class="min-w-0 truncate">Next: Cid · Board sweep, tomorrow 09:00</span>
      </div>
      <!-- New: the spaces automatic runs skip, so a quiet space is explained here too. -->
      <UTooltip
        v-if="skipped.length"
        :text="skipped.map((r) => `${r.space.name}: ${skipReason(r)}`).join(' · ')"
      >
        <div class="type-supporting flex items-center gap-2 text-toned">
          <UIcon
            name="i-lucide-circle-slash"
            class="size-3.5 shrink-0 text-dimmed"
          />
          <span class="min-w-0 truncate"
            >Skips {{ skipped.map((r) => r.space.name).join(', ') }}</span
          >
        </div>
      </UTooltip>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { StripSpace } from '@renderer/composables/useSpacesStrip'
import type { FamiliarLook } from '@renderer/components/panels/familiar/avatar/expression'
import SpaceMark from '@renderer/components/hub/SpaceMark.vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'

interface Row {
  space: StripSpace
  git: boolean
  familiarsOn: boolean
  activity: string
}

const space = (id: string, name: string, branch: string | null): StripSpace => ({
  id,
  name,
  location: 'Local',
  branch,
  pinned: false,
  live: true,
  suspended: false,
  openedAt: 0,
  lastOpened: 0,
  attention: [],
  agents: [],
  devServers: [],
  board: null
})

const rows = reactive<Row[]>([
  {
    space: space('sp-kleron', 'kleron', '0-28-0/integration'),
    git: true,
    familiarsOn: true,
    activity: 'Vivi is working on a card'
  },
  {
    space: space('sp-scratch', 'scratch', 'main'),
    git: true,
    familiarsOn: false,
    activity: 'Nothing running'
  },
  {
    space: space('sp-hypr', 'hypr', null),
    git: false,
    familiarsOn: true,
    activity: 'Nothing running'
  }
])

/** Why automatic runs skip the space, or null when they don't. */
function skipReason(row: Row): string | null {
  if (!row.git) return "Not a git repo, so Familiars don't run here on their own"
  if (!row.familiarsOn) return "Switched off, so Familiars don't run here on their own"
  return null
}

const skipped = computed(() => rows.filter((r) => skipReason(r)))

function menuItems(row: Row): DropdownMenuItem[][] {
  return [
    [{ label: 'Go to space', icon: 'i-lucide-arrow-right' }],
    [
      {
        label: 'Suspend',
        description: 'Stops it and keeps its tile in the strip.',
        icon: 'i-lucide-pause'
      },
      { label: 'Close', description: 'Stops it.', icon: 'i-lucide-power' }
    ],
    // New: one switch for automatic runs. You can still send a Familiar here yourself.
    [
      {
        type: 'checkbox',
        label: 'Familiars work here',
        icon: 'i-lucide-paw-print',
        description: row.git
          ? 'Scheduled runs and Agent To Do cards.'
          : "Not a git repo: there's no worktree to work in.",
        disabled: !row.git,
        checked: row.git && row.familiarsOn,
        onUpdateChecked: (on: boolean) => (row.familiarsOn = on),
        onSelect: (e: Event) => e.preventDefault()
      }
    ],
    [
      { label: 'Pin', icon: 'i-lucide-pin' },
      { label: 'Rename…', icon: 'i-lucide-pencil' }
    ],
    [{ label: 'Reveal in Files', icon: 'i-lucide-folder-search' }]
  ]
}

const familiars: { name: string; look: FamiliarLook; doing: string }[] = [
  {
    name: 'Vivi',
    look: { species: 'cat', color: 'violet', eye: 'ink', tone: 'soft' } as FamiliarLook,
    doing: 'WS35-27 · kleron'
  },
  {
    name: 'Cid',
    look: { species: 'owl', color: 'slate', eye: 'amber', tone: 'soft' } as FamiliarLook,
    doing: 'Idle'
  }
]
</script>
