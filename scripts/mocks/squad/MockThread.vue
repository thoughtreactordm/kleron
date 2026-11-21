<template>
  <section
    class="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-default bg-default"
  >
    <header class="flex items-center gap-3 border-b border-default px-4 py-2.5">
      <FamiliarAvatar
        :look="VIVI.look"
        expression="working"
        :size="36"
        :badge="false"
      />
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2">
          <h2 class="type-item-title text-highlighted">Vivi</h2>
          <UBadge
            label="Working"
            color="success"
            variant="subtle"
            size="sm"
            icon="i-lucide-loader-circle"
            :ui="{ leadingIcon: 'animate-spin' }"
          />
        </div>
        <p class="type-supporting truncate text-muted">{{ VIVI.outcome }}</p>
      </div>
      <UBadge
        :label="VIVI.domain"
        color="neutral"
        variant="outline"
        size="sm"
      />
      <UDropdownMenu :items="menu">
        <UButton
          icon="i-lucide-ellipsis"
          color="neutral"
          variant="ghost"
          size="sm"
          aria-label="Vivi"
        />
      </UDropdownMenu>
    </header>

    <div class="flex flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
      <p class="type-micro self-center text-dimmed">Today</p>
      <template
        v-for="(item, i) in items"
        :key="i"
      >
        <!-- A job line: compact, links to the job's own chat -->
        <div
          v-if="item.kind === 'job'"
          class="ms-10 flex max-w-2xl items-center gap-2 rounded-lg border border-default bg-muted px-2.5 py-1.5"
        >
          <UIcon
            :name="item.icon"
            class="size-4 shrink-0"
            :class="item.iconClass"
          />
          <span class="min-w-0 flex-1 truncate text-sm text-default">
            {{ item.text }}
            <span
              v-if="item.branch"
              class="font-mono text-xs text-muted"
              >· {{ item.branch }}</span
            >
          </span>
          <ULink class="text-sm text-primary">{{ item.link }}</ULink>
          <UBadge
            :label="item.badge"
            :color="item.badgeColor"
            variant="subtle"
            size="sm"
          />
        </div>
        <!-- Vivi speaking -->
        <div
          v-else-if="item.kind === 'vivi'"
          class="flex max-w-2xl gap-2.5"
        >
          <FamiliarAvatar
            :look="VIVI.look"
            :expression="item.expression"
            :size="28"
          />
          <div class="rounded-lg bg-elevated px-3 py-2 text-sm text-default">{{ item.text }}</div>
        </div>
        <!-- You -->
        <div
          v-else
          class="max-w-xl self-end rounded-lg bg-accented px-3 py-2 text-sm text-default"
        >
          {{ item.text }}
        </div>
      </template>
    </div>

    <div class="p-3">
      <UInput
        placeholder="Message Vivi…  (@cid to ask Cid)"
        size="lg"
        class="w-full"
        :ui="{ trailing: 'pe-1.5' }"
      >
        <template #trailing>
          <UButton
            icon="i-lucide-arrow-up"
            size="xs"
            aria-label="Send"
          />
        </template>
      </UInput>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { VIVI } from './fixtures'

const menu: DropdownMenuItem[][] = [
  [
    { label: 'Edit domain file', icon: 'i-lucide-file-pen' },
    { label: 'Recent work', icon: 'i-lucide-history' },
    { label: 'Memory', icon: 'i-lucide-brain' }
  ],
  [{ label: 'Switch off', icon: 'i-lucide-power' }]
]

const items = [
  {
    kind: 'job',
    icon: 'i-lucide-circle-check',
    iconClass: 'text-success',
    text: 'Fixed failing typecheck:web on main',
    link: 'Job chat',
    badge: 'PR #412 merged',
    badgeColor: 'success'
  },
  {
    kind: 'vivi',
    expression: 'idle',
    text: 'Main was red from a stale useToast import after the theme merge. One-line fix; you merged it at 08:40.'
  },
  { kind: 'me', text: "Can you pick up the dock tab work next? It's in Agent To Do." },
  {
    kind: 'vivi',
    expression: 'working',
    text: "On it. Taking WS9-4 · Dock tabs keep their width, in Kleron. I'll open a PR when the checks pass."
  },
  {
    kind: 'job',
    icon: 'i-lucide-loader-circle',
    iconClass: 'text-success animate-spin',
    text: 'WS9-4 · Dock tabs keep their width',
    branch: 'vivi/ws9-4-dock-tabs',
    link: 'Open job chat',
    badge: 'Running · 14m',
    badgeColor: 'success'
  },
  {
    kind: 'job',
    icon: 'i-lucide-circle-alert',
    iconClass: 'text-warning',
    text: 'Wants to post a reply on PR #409',
    link: 'In Needs you',
    badge: 'Waiting on you',
    badgeColor: 'warning'
  }
] as const
</script>
