<template>
  <!-- HubNeedsYou's frame. Squad asks are grouped under their Familiar; routing
       asks (the app asking, not a Familiar) and your own chats' prompts keep
       the flat rows they have today. -->
  <section
    class="flex shrink-0 flex-col overflow-hidden rounded-xl border border-warning/30 bg-default"
  >
    <div class="flex items-center gap-2 px-3 pt-2.5 pb-1">
      <UIcon
        name="i-tabler-alert-circle"
        class="size-4 text-warning"
      />
      <h2 class="flex-1 text-sm font-semibold text-highlighted">Needs you</h2>
      <span class="type-micro text-dimmed">4</span>
    </div>
    <div class="flex flex-col gap-1 px-1.5 pb-1.5">
      <!-- One group per Familiar -->
      <UCollapsible
        v-for="group in groups"
        :key="group.familiar.id"
        default-open
      >
        <UButton
          color="neutral"
          variant="ghost"
          size="xs"
          trailing-icon="i-tabler-chevron-down"
          class="group w-full gap-2 px-1.5"
          :ui="{ trailingIcon: 'ms-auto group-data-[state=open]:rotate-180 transition-transform' }"
        >
          <FamiliarAvatar
            :look="group.familiar.look"
            expression="needs"
            :size="20"
          />
          <span class="text-sm font-medium text-highlighted">{{ group.familiar.name }}</span>
          <span class="type-micro text-dimmed">{{ group.items.length }}</span>
        </UButton>
        <template #content>
          <div
            v-for="item in group.items"
            :key="item.label"
            class="flex flex-col ps-7"
          >
            <UButton
              color="neutral"
              variant="ghost"
              class="items-start gap-2.5 px-1.5 py-1.5 text-start font-normal"
            >
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="line-clamp-2 text-sm text-default">{{ item.label }}</span>
                <span class="truncate text-xs text-muted">{{ item.context }}</span>
              </span>
            </UButton>
            <blockquote
              v-if="item.draft"
              class="ms-1.5 me-1.5 mb-1.5 border-s-2 border-default ps-2 text-xs text-muted"
            >
              {{ item.draft }}
            </blockquote>
            <div class="flex gap-1.5 ps-1.5 pb-1.5">
              <UButton
                v-for="a in item.actions"
                :key="a.label"
                :label="a.label"
                :icon="a.icon"
                size="xs"
                :color="a.primary ? 'primary' : 'neutral'"
                :variant="a.ghost ? 'ghost' : 'soft'"
              />
            </div>
          </div>
        </template>
      </UCollapsible>

      <USeparator class="my-1" />

      <!-- Routing: the app asks, so no Familiar face -->
      <div class="flex flex-col">
        <UButton
          color="neutral"
          variant="ghost"
          class="items-start gap-2.5 px-1.5 py-1.5 text-start font-normal"
        >
          <span
            class="flex size-6 shrink-0 items-center justify-center rounded-md bg-elevated text-warning"
          >
            <UIcon
              name="i-tabler-layout-board-split"
              class="size-3.5"
            />
          </span>
          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="line-clamp-2 text-sm text-default"
              >Who takes “Rewrite onboarding copy”?</span
            >
            <span class="truncate text-xs text-muted">Kleron · Agent To Do · 2m</span>
          </span>
        </UButton>
        <div class="flex gap-1.5 ps-10 pb-1.5">
          <UButton
            v-for="a in [CID, VIVI]"
            :key="a.id"
            :label="a.name"
            size="xs"
            color="neutral"
            variant="soft"
          >
            <template #leading>
              <FamiliarAvatar
                :look="a.look"
                expression="idle"
                :size="16"
              />
            </template>
          </UButton>
        </div>
      </div>

      <!-- Your own chat's permission prompt, unchanged -->
      <div class="flex flex-col">
        <UButton
          color="neutral"
          variant="ghost"
          class="items-start gap-2.5 px-1.5 py-1.5 text-start font-normal"
        >
          <span
            class="flex size-6 shrink-0 items-center justify-center rounded-md bg-elevated text-warning"
          >
            <UIcon
              name="i-tabler-shield-question"
              class="size-3.5"
            />
          </span>
          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="line-clamp-2 text-sm text-default">Allow edits to src/main/ipc?</span>
            <span class="truncate text-xs text-muted">Oscine · tag editor · 9m</span>
          </span>
        </UButton>
        <div class="flex gap-1.5 ps-10 pb-1.5">
          <UButton
            icon="i-tabler-check"
            label="Allow"
            size="xs"
            color="primary"
            variant="soft"
          />
          <UButton
            icon="i-tabler-x"
            label="Deny"
            size="xs"
            color="neutral"
            variant="soft"
          />
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { CID, VIVI } from './fixtures'

const groups = [
  {
    familiar: VIVI,
    items: [
      {
        label: 'Delete merged branch vivi/ws9-2-folder-scoops on origin',
        context: 'Kleron · weekly branch tidy · 1h',
        actions: [
          { label: 'Delete', icon: 'i-tabler-trash', primary: true },
          { label: 'Keep', ghost: true }
        ]
      },
      {
        label: 'Post a reply on PR #409',
        context: 'Kleron · 5m',
        draft:
          "Widths now come from the panel's stored size, so a reload keeps them. Covered by the new layout test.",
        actions: [
          { label: 'Send', icon: 'i-tabler-send', primary: true },
          { label: 'Edit', icon: 'i-tabler-pencil' },
          { label: 'Dismiss', ghost: true }
        ]
      }
    ]
  },
  {
    familiar: CID,
    items: [
      {
        label: 'Accept 4 draft cards from spec-hub P4',
        context: 'Kleron · spec to cards · 20m',
        actions: [
          { label: 'Review', icon: 'i-tabler-list-check', primary: true },
          { label: 'Dismiss', ghost: true }
        ]
      }
    ]
  }
]
</script>
