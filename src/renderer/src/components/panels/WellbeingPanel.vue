<template>
  <DockviewProviders>
    <div class="h-full flex flex-col overflow-hidden">
      <!-- Disabled state -->
      <div
        v-if="!wellbeingStore.isEnabled"
        class="flex-1 flex flex-col items-center justify-center gap-3 p-6"
      >
        <UIcon
          name="i-lucide-heart-off"
          class="text-4xl text-muted"
        />
        <p class="text-sm text-muted text-center">
          Wellbeing features are disabled. Enable them in Settings.
        </p>
      </div>

      <!-- Enabled content -->
      <div
        v-else
        class="flex-1 overflow-y-auto p-3 space-y-4"
      >
        <!-- Active Timers section -->
        <section>
          <div class="flex items-center gap-2 mb-2">
            <h3 class="text-xs font-semibold uppercase tracking-widest text-muted">
              Active Timers
            </h3>
            <span
              v-if="wellbeingStore.activeTimerCount > 0"
              class="text-[10px] font-bold bg-neutral-700 text-neutral-300 rounded-full px-1.5 py-0.5 leading-none"
            >
              {{ wellbeingStore.activeTimerCount }}
            </span>
          </div>

          <div
            v-if="activeTimers.length === 0"
            class="text-xs text-muted px-2 py-1.5"
          >
            No active timers
          </div>
          <div
            v-else
            class="space-y-1"
          >
            <div
              v-for="timer in activeTimers"
              :key="timer.id"
              class="flex items-center gap-2 px-2 py-1.5 rounded-md bg-neutral-800/50"
            >
              <UIcon
                :name="timer.icon"
                class="text-base text-muted shrink-0"
              />
              <span class="text-sm text-white truncate flex-1">{{ timer.name }}</span>
              <span class="text-xs font-mono text-muted tabular-nums">
                {{ formatCountdown(timer.seconds) }}
              </span>
              <UButton
                v-if="timer.isDynamic"
                icon="i-lucide-picture-in-picture-2"
                size="xs"
                variant="ghost"
                color="neutral"
                :disabled="isTimerPanelOpen(timer.id)"
                @click="openTimerPanel(timer.id, timer.name)"
              />
            </div>
          </div>
        </section>

        <!-- Today's Stats section -->
        <UContextMenu :items="statsContextItems">
          <section>
            <h3 class="text-xs font-semibold uppercase tracking-widest text-muted mb-2">
              Today's Stats
            </h3>

            <div class="grid grid-cols-2 gap-2">
              <div class="flex flex-col items-center p-3 rounded-lg bg-neutral-800/50">
                <UIcon
                  name="i-lucide-droplets"
                  class="text-lg text-muted mb-1"
                />
                <span class="text-2xl font-bold text-white">{{ stats.hydrationCount }}</span>
                <span class="text-xs text-muted">Hydrations</span>
              </div>

              <div class="flex flex-col items-center p-3 rounded-lg bg-neutral-800/50">
                <UIcon
                  name="i-lucide-bone"
                  class="text-lg text-muted mb-1"
                />
                <span class="text-2xl font-bold text-white">{{ stats.postureChecks }}</span>
                <span class="text-xs text-muted">Posture Checks</span>
              </div>

              <div class="flex flex-col items-center p-3 rounded-lg bg-neutral-800/50">
                <UIcon
                  name="i-lucide-footprints"
                  class="text-lg text-muted mb-1"
                />
                <span class="text-2xl font-bold text-white">{{ stats.getUpsDismissed }}</span>
                <span class="text-xs text-muted">Get Ups</span>
              </div>

              <div class="flex flex-col items-center p-3 rounded-lg bg-neutral-800/50">
                <UIcon
                  name="i-lucide-shield-alert"
                  class="text-lg text-muted mb-1"
                />
                <span class="text-2xl font-bold text-white">{{ stats.brutalTriggers }}</span>
                <span class="text-xs text-muted">Brutal Triggers</span>
              </div>

              <div class="flex flex-col items-center p-3 rounded-lg bg-neutral-800/50 col-span-2">
                <UIcon
                  name="i-lucide-clock"
                  class="text-lg text-muted mb-1"
                />
                <span class="text-2xl font-bold text-white">
                  {{ formatActiveTime(stats.activeMinutesToday) }}
                </span>
                <span class="text-xs text-muted">Active Time</span>
              </div>
            </div>
          </section>
        </UContextMenu>
      </div>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import DockviewProviders from './DockviewProviders.vue'
import { useWellbeingStore } from '@renderer/stores/wellbeing'
import { useSettingsStore } from '@renderer/stores/settings'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import type { ContextCard } from '@shared/contextCards'
import type { ContextMenuItem } from '@nuxt/ui'
import { dockviewApi } from '@renderer/stores/layout'
import { PRESET_TIMERS, type DynamicTimerConfig } from '@shared/wellbeing'

const wellbeingStore = useWellbeingStore()
const settingsStore = useSettingsStore()
const contextCardsStore = useContextCardsStore()

const stats = computed(() => wellbeingStore.stats)

const activeTimers = computed(() => {
  const timers: Array<{
    id: string
    name: string
    icon: string
    seconds: number
    isDynamic: boolean
  }> = []
  for (const [id, seconds] of Object.entries(wellbeingStore.activeTimerTicks)) {
    const preset = PRESET_TIMERS[id as keyof typeof PRESET_TIMERS]
    if (preset) {
      timers.push({ id, name: preset.label, icon: preset.icon, seconds, isDynamic: false })
    } else {
      const dynamic = (
        settingsStore.get('wellbeing.dynamicTimers') as Record<string, DynamicTimerConfig>
      )[id]
      if (dynamic) {
        timers.push({
          id,
          name: dynamic.name,
          icon: 'i-lucide-timer',
          seconds,
          isDynamic: true
        })
      }
    }
  }
  return timers
})

function isTimerPanelOpen(timerId: string): boolean {
  const api = dockviewApi.value
  if (!api) return false
  return api.panels.some((p) => p.id === `timer-${timerId}`)
}

function openTimerPanel(timerId: string, name: string): void {
  const api = dockviewApi.value
  if (!api) return
  const panelId = `timer-${timerId}`
  const existing = api.panels.find((p) => p.id === panelId)
  if (existing) {
    existing.focus()
    return
  }
  api.addPanel({
    id: panelId,
    component: 'dynamicTimerPanel',
    title: name,
    tabComponent: 'panelTab',
    params: { timerId }
  })
}

function pinStatsToChat(): void {
  const s = stats.value
  const summary = `Hydrations: ${s.hydrationCount}, Posture: ${s.postureChecks}, Get Ups: ${s.getUpsDismissed}, Active: ${formatActiveTime(s.activeMinutesToday)}`
  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'insight',
    title: "Today's Wellbeing Stats",
    summary,
    content: {
      hydrationCount: s.hydrationCount,
      postureChecks: s.postureChecks,
      getUpsDismissed: s.getUpsDismissed,
      brutalTriggers: s.brutalTriggers,
      activeMinutesToday: s.activeMinutesToday
    },
    preview: summary,
    source: {
      panelId: 'wellbeing',
      metadata: {}
    },
    pinned: true,
    createdAt: Date.now()
  }
  contextCardsStore.add(card)
}

const statsContextItems = computed<ContextMenuItem[][]>(() => [
  [
    {
      label: 'Pin to Chat',
      icon: 'i-lucide-pin',
      onSelect: pinStatsToChat
    }
  ]
])

function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function formatActiveTime(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h > 0 ? `${h}h ${m}m` : `${m}m`
}
</script>
