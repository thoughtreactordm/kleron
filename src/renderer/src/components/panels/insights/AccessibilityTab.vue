<template>
  <div
    class="h-full flex flex-col overflow-hidden"
    data-testid="insights-a11y-tab"
  >
    <!-- Header toolbar -->
    <PanelHeader>
      <div class="flex flex-1 flex-wrap items-center gap-1.5 min-w-0">
        <UButton
          :label="auditResult ? 'Re-run' : 'Run Audit'"
          icon="i-tabler-zoom-scan"
          size="xs"
          color="primary"
          variant="soft"
          :loading="isRunning"
          :disabled="!activeSessionId"
          data-testid="a11y-run-btn"
          @click="runAudit"
        />

        <UTooltip text="Automatically re-run audit after navigation">
          <UButton
            label="Auto"
            size="xs"
            :variant="feedStore.a11yAutoAudit ? 'soft' : 'ghost'"
            :color="feedStore.a11yAutoAudit ? 'primary' : 'neutral'"
            :aria-pressed="feedStore.a11yAutoAudit"
            data-testid="a11y-auto-btn"
            @click="feedStore.setA11yAutoAudit(!feedStore.a11yAutoAudit)"
          />
        </UTooltip>

        <!-- Impact severity filters -->
        <div
          class="flex items-center gap-0.5 border-l border-default pl-1.5"
          role="group"
          aria-label="Filter by severity"
        >
          <UTooltip
            v-for="impact in A11Y_IMPACTS"
            :key="impact"
            :text="`Toggle ${impact} findings`"
          >
            <UButton
              :label="`${impactLabel(impact)} ${impactCount(impact)}`"
              size="xs"
              :variant="feedStore.a11yHiddenImpacts.has(impact) ? 'ghost' : 'soft'"
              :color="feedStore.a11yHiddenImpacts.has(impact) ? 'neutral' : impactColor(impact)"
              :aria-pressed="!feedStore.a11yHiddenImpacts.has(impact)"
              class="tabular-nums"
              :data-testid="`a11y-filter-${impact}`"
              @click="feedStore.toggleA11yImpact(impact)"
            />
          </UTooltip>
        </div>

        <!-- Category filter -->
        <USelect
          :model-value="feedStore.a11yCategoryFilter"
          :items="CATEGORY_ITEMS"
          value-key="value"
          label-key="label"
          size="xs"
          color="neutral"
          variant="outline"
          aria-label="Filter by category"
          class="w-32 shrink-0"
          data-testid="a11y-category-select"
          @update:model-value="onCategoryChange"
        />

        <InsightsSearch
          :model-value="feedStore.a11ySearch"
          placeholder="Filter findings…"
          class="min-w-32 max-w-56 flex-1"
          @update:model-value="feedStore.setA11ySearch"
        />
      </div>

      <template #actions>
        <div class="flex items-center gap-1 shrink-0">
          <UDropdownMenu
            v-if="reviewTray.items.value.length > 0"
            :items="reviewTrayMenuItems"
            :content="{ align: 'end' }"
          >
            <UButton
              :label="`Tray ${reviewTray.items.value.length}`"
              icon="i-tabler-stack-2"
              size="xs"
              color="primary"
              variant="subtle"
              class="tabular-nums"
              data-testid="a11y-tray-pill"
            />
          </UDropdownMenu>

          <IconButton
            label="Clear audit results"
            icon="i-tabler-trash"
            size="xs"
            variant="ghost"
            color="neutral"
            :disabled="!auditResult && !auditError"
            data-testid="a11y-clear-btn"
            @click="clearResults"
          />
        </div>
      </template>
    </PanelHeader>

    <!-- Error banner -->
    <div
      v-if="auditError"
      class="shrink-0 p-2 border-b border-default"
    >
      <UAlert
        color="error"
        variant="subtle"
        icon="i-tabler-alert-triangle"
        title="Accessibility audit failed"
        :description="auditError"
        :actions="[{ label: 'Retry', color: 'error', variant: 'soft', onClick: () => runAudit() }]"
      />
    </div>

    <!-- Summary bar -->
    <div
      v-if="auditResult"
      class="shrink-0 flex items-center justify-between gap-2 px-3 py-1 border-b border-default bg-elevated text-xs"
      data-testid="a11y-summary-bar"
    >
      <div class="flex items-center gap-2 min-w-0">
        <span class="font-medium tabular-nums">
          {{ auditResult.findings.length }} issue{{ auditResult.findings.length === 1 ? '' : 's' }}
        </span>
        <span class="text-muted tabular-nums">
          {{ auditResult.passedRulesCount }} passed rules
        </span>
        <UBadge
          :label="auditResult.engine === 'axe+cdp' ? 'axe + CDP' : 'CDP fallback'"
          size="xs"
          color="neutral"
          variant="subtle"
        />
        <span class="type-micro text-muted tabular-nums">{{ auditResult.durationMs }}ms</span>
      </div>

      <UButton
        v-if="filteredFindings.length > 0"
        label="Send visible to Chat"
        icon="i-tabler-pin"
        size="xs"
        variant="ghost"
        color="neutral"
        data-testid="a11y-send-all-btn"
        @click="sendVisibleToChat"
      />
    </div>

    <!-- Main list / empty states -->
    <div class="flex-1 min-h-0 overflow-y-auto">
      <PanelEmpty
        v-if="!auditResult && !isRunning"
        icon="i-tabler-accessible"
        title="No accessibility audit yet"
        description="Run an on-demand WCAG and ARIA audit against the active Browser tab."
      >
        <template #action>
          <UButton
            label="Run Audit"
            icon="i-tabler-zoom-scan"
            size="sm"
            color="primary"
            variant="soft"
            :disabled="!activeSessionId"
            @click="runAudit"
          />
        </template>
      </PanelEmpty>

      <div
        v-else-if="isRunning && !auditResult"
        class="h-full flex flex-col items-center justify-center gap-2 text-muted"
      >
        <UIcon
          name="i-tabler-loader-2"
          class="size-6 animate-spin"
        />
        <span class="type-supporting">Running accessibility audit…</span>
      </div>

      <PanelEmpty
        v-else-if="auditResult && auditResult.findings.length === 0"
        icon="i-tabler-circle-check"
        title="No accessibility violations found"
        :description="`${auditResult.passedRulesCount} rules passed on this page.`"
      />

      <PanelEmpty
        v-else-if="filteredFindings.length === 0"
        icon="i-tabler-filter"
        title="No matching findings"
        description="Adjust the severity, category, or search filters to view findings."
      >
        <template #action>
          <UButton
            label="Reset filters"
            size="xs"
            variant="soft"
            color="neutral"
            @click="feedStore.resetA11yFilters()"
          />
        </template>
      </PanelEmpty>

      <div
        v-else
        class="divide-y divide-default"
      >
        <div
          v-for="finding in filteredFindings"
          :key="finding.id"
          role="button"
          tabindex="0"
          class="group flex flex-col gap-1 px-3 py-2 cursor-pointer transition-colors hover:bg-elevated focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary"
          :class="selectedFinding?.id === finding.id ? 'bg-elevated' : ''"
          :data-testid="`a11y-finding-${finding.id}`"
          @click="onSelectFinding(finding)"
          @keydown.enter.self="onSelectFinding(finding)"
          @keydown.space.self.prevent="onSelectFinding(finding)"
        >
          <div class="flex items-start justify-between gap-2 min-w-0">
            <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
              <UBadge
                :label="finding.impact"
                size="xs"
                :color="impactColor(finding.impact)"
                variant="subtle"
              />
              <span class="text-xs font-medium truncate">{{ finding.summary }}</span>
              <UBadge
                :label="finding.ruleId"
                size="xs"
                color="neutral"
                variant="outline"
                class="font-mono"
              />
              <UBadge
                :label="categoryLabel(finding.category)"
                size="xs"
                color="neutral"
                variant="subtle"
              />
            </div>

            <div class="flex items-center gap-0.5 shrink-0">
              <UTooltip :text="isInTray(finding) ? 'Added to Review Tray' : 'Add to Review Tray'">
                <UButton
                  :icon="isInTray(finding) ? 'i-tabler-check' : 'i-tabler-stack-2'"
                  size="2xs"
                  :variant="isInTray(finding) ? 'soft' : 'ghost'"
                  :color="isInTray(finding) ? 'primary' : 'neutral'"
                  aria-label="Add to Review Tray"
                  @click.stop="addToReviewTray(finding)"
                />
              </UTooltip>
              <UTooltip text="Send to Chat">
                <UButton
                  icon="i-tabler-pin"
                  size="2xs"
                  variant="ghost"
                  color="neutral"
                  aria-label="Send to Chat"
                  @click.stop="sendToChat(finding)"
                />
              </UTooltip>
            </div>
          </div>

          <div class="flex items-center gap-2 min-w-0 flex-wrap">
            <span class="type-micro font-mono text-muted truncate max-w-full">
              {{ finding.selector }}
            </span>

            <UButton
              v-if="finding.sourceBinding"
              :label="formatSource(finding)"
              icon="i-tabler-file-code"
              size="2xs"
              variant="link"
              color="info"
              class="font-mono px-0"
              @click.stop="openSource(finding)"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- Selected finding detail pane -->
    <InsightsDetailPane
      v-if="selectedFinding"
      @close="closeDetails"
    >
      <template #title>
        <div class="flex items-center gap-1.5 min-w-0">
          <UBadge
            :label="selectedFinding.impact"
            size="xs"
            :color="impactColor(selectedFinding.impact)"
            variant="subtle"
          />
          <span class="text-xs font-medium truncate">{{ selectedFinding.ruleId }}</span>
        </div>
      </template>

      <template #actions>
        <UButton
          label="Highlight"
          icon="i-tabler-crosshair"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="highlightFinding(selectedFinding)"
        />
        <UButton
          v-if="selectedFinding.sourceBinding"
          label="Open Source"
          icon="i-tabler-file-code"
          size="xs"
          variant="ghost"
          color="info"
          @click="openSource(selectedFinding)"
        />
        <UButton
          :label="isInTray(selectedFinding) ? 'In Tray' : 'Add to Review Tray'"
          :icon="isInTray(selectedFinding) ? 'i-tabler-check' : 'i-tabler-stack-2'"
          size="xs"
          :variant="isInTray(selectedFinding) ? 'soft' : 'ghost'"
          :color="isInTray(selectedFinding) ? 'primary' : 'neutral'"
          @click="addToReviewTray(selectedFinding)"
        />
        <UButton
          label="Send to Chat"
          icon="i-tabler-pin"
          size="xs"
          variant="soft"
          color="primary"
          @click="sendToChat(selectedFinding)"
        />
      </template>

      <div class="space-y-2">
        <p class="text-xs font-medium">{{ selectedFinding.summary }}</p>

        <pre
          v-if="selectedFinding.failureSummary"
          class="rounded border border-default bg-muted p-2 text-xs whitespace-pre-wrap"
          >{{ selectedFinding.failureSummary }}</pre>

        <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          <dt class="text-muted">Selector</dt>
          <dd class="font-mono break-all">{{ selectedFinding.selector }}</dd>

          <template v-if="selectedFinding.sourceBinding">
            <dt class="text-muted">Source</dt>
            <dd>
              <UButton
                :label="formatSource(selectedFinding)"
                size="2xs"
                variant="link"
                color="info"
                class="font-mono px-0"
                @click="openSource(selectedFinding)"
              />
            </dd>
          </template>

          <template v-if="selectedFinding.axRole || selectedFinding.axName">
            <dt class="text-muted">AX Node</dt>
            <dd class="font-mono">
              {{ selectedFinding.axRole ?? 'unknown' }}
              <span v-if="selectedFinding.axName"> "{{ selectedFinding.axName }}"</span>
            </dd>
          </template>

          <template v-if="selectedFinding.helpUrl">
            <dt class="text-muted">Docs</dt>
            <dd>
              <a
                :href="selectedFinding.helpUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="text-info underline break-all"
              >
                {{ selectedFinding.helpUrl }}
              </a>
            </dd>
          </template>
        </dl>

        <div v-if="selectedFinding.snippet">
          <p class="type-micro text-muted mb-1">HTML snippet</p>
          <pre
            class="rounded border border-default bg-muted p-2 font-mono text-xs overflow-x-auto whitespace-pre-wrap break-all"
            >{{ selectedFinding.snippet }}</pre>
        </div>
      </div>
    </InsightsDetailPane>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import IconButton from '@renderer/components/shared/IconButton.vue'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import PanelHeader from '../_shared/PanelHeader.vue'
import InsightsDetailPane from './InsightsDetailPane.vue'
import InsightsSearch from './InsightsSearch.vue'
import { a11yFindingToContextCard, a11yFindingsBatchToContextCard } from './insightFormat'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import { useBrowserReviewTrayStore } from '@renderer/stores/browserReviewTray'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useLayoutStore } from '@renderer/stores/layout'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { usePreviewRoot } from '@renderer/composables/usePreviewRoot'
import { useSpaceGrid } from '@renderer/composables/spaceGrids'
import {
  a11yDraftId,
  useBrowserReviewTrayHook
} from '@renderer/composables/useBrowserReviewTrayHook'
import { useBrowserReviewDispatch } from '@renderer/composables/useBrowserReviewDispatch'
import { notifyError } from '@renderer/utils/notifyError'
import {
  A11Y_IMPACTS,
  type A11yCategory,
  type A11yFinding,
  type A11yImpact
} from '@shared/preview/insights'

const props = withDefaults(
  defineProps<{
    activeSessionId: string | null
    activeTabId?: string | null
    pageUrl?: string | null
  }>(),
  {
    activeTabId: null,
    pageUrl: null
  }
)

const feedStore = useInsightsFeedStore()
const reviewTrayStore = useBrowserReviewTrayStore()
const contextCardsStore = useContextCardsStore()
const layoutStore = useLayoutStore()
const editorPanel = useEditorPanel()
const { previewRoot } = usePreviewRoot()
const spaceGrid = useSpaceGrid()
const reviewSpaceId = computed(() => spaceGrid?.spaceId ?? null)
const reviewTray = useBrowserReviewTrayHook(reviewSpaceId)
const { sendReviewTrayToChat } = useBrowserReviewDispatch()

const auditResult = computed(() => feedStore.a11yResult)
const filteredFindings = computed(() => feedStore.a11yFilteredFindings)
const selectedFinding = computed(() => feedStore.a11ySelectedFinding)
const isRunning = computed(() => feedStore.a11yRunning)
const auditError = computed(() => feedStore.a11yError)

const CATEGORY_LABELS: Record<A11yCategory, string> = {
  contrast: 'Contrast',
  aria: 'ARIA',
  landmarks: 'Landmarks',
  headings: 'Headings',
  keyboard: 'Keyboard',
  other: 'Other'
}

const CATEGORY_ITEMS = [
  { label: 'All categories', value: 'all' },
  { label: 'Contrast', value: 'contrast' },
  { label: 'ARIA', value: 'aria' },
  { label: 'Landmarks', value: 'landmarks' },
  { label: 'Headings', value: 'headings' },
  { label: 'Keyboard', value: 'keyboard' },
  { label: 'Other', value: 'other' }
]

const IMPACT_LABELS: Record<A11yImpact, string> = {
  critical: 'Critical',
  serious: 'Serious',
  moderate: 'Moderate',
  minor: 'Minor'
}

function impactLabel(impact: A11yImpact): string {
  return IMPACT_LABELS[impact]
}

function categoryLabel(category: A11yCategory): string {
  return CATEGORY_LABELS[category]
}

function impactColor(impact: A11yImpact): 'error' | 'warning' | 'info' | 'neutral' {
  switch (impact) {
    case 'critical':
      return 'error'
    case 'serious':
      return 'warning'
    case 'moderate':
      return 'info'
    case 'minor':
      return 'neutral'
  }
}

function impactCount(impact: A11yImpact): number {
  return auditResult.value?.counts[impact] ?? 0
}

function formatSource(finding: A11yFinding): string {
  const b = finding.sourceBinding
  if (!b) return ''
  return `${b.file}:${b.line}${b.column ? `:${b.column}` : ''}`
}

function onCategoryChange(value: string | number): void {
  feedStore.setA11yCategoryFilter(String(value) as A11yCategory | 'all')
}

async function runAudit(): Promise<void> {
  if (!props.activeSessionId) return
  await feedStore.runA11yAudit(props.activeSessionId, props.activeTabId)
}

async function clearHighlight(sessionId: string | null = props.activeSessionId): Promise<void> {
  if (!sessionId || !window.kleron?.preview?.highlightA11yTarget) return
  await window.kleron.preview.highlightA11yTarget(sessionId, { clear: true }).catch(() => {
    // Clearing a highlight on a detached or torn-down view is best-effort.
  })
}

async function highlightFinding(finding: A11yFinding): Promise<void> {
  if (!props.activeSessionId || !window.kleron?.preview?.highlightA11yTarget) return
  layoutStore.revealPanel('preview')
  try {
    await window.kleron.preview.highlightA11yTarget(props.activeSessionId, {
      selector: finding.selector,
      backendNodeId: finding.backendNodeId,
      scrollIntoView: true,
      impact: finding.impact
    })
  } catch (err) {
    notifyError({
      title: "Couldn't highlight element",
      description: 'The DOM node may have changed. Re-run the audit to refresh.',
      error: err
    })
  }
}

function onSelectFinding(finding: A11yFinding): void {
  const wasSelected = selectedFinding.value?.id === finding.id
  feedStore.selectA11yFinding(finding.id)
  if (wasSelected) {
    void clearHighlight()
  } else {
    void highlightFinding(finding)
  }
}

function closeDetails(): void {
  feedStore.selectA11yFinding(null)
  void clearHighlight()
}

function clearResults(): void {
  feedStore.clearA11yResults(props.activeTabId)
  void clearHighlight()
}

function openSource(finding: A11yFinding): void {
  const b = finding.sourceBinding
  if (!b) return
  void editorPanel.openFile(b.file, {
    line: b.line,
    column: b.column,
    pin: true,
    roots: [previewRoot.value]
  })
}

function sendToChat(finding: A11yFinding): void {
  contextCardsStore.add(a11yFindingToContextCard(finding, auditResult.value?.url ?? props.pageUrl))
}

function sendVisibleToChat(): void {
  if (filteredFindings.value.length === 0) return
  contextCardsStore.add(
    a11yFindingsBatchToContextCard(filteredFindings.value, auditResult.value?.url ?? props.pageUrl)
  )
}

function isInTray(finding: A11yFinding): boolean {
  return reviewTray.hasItem(a11yDraftId(finding))
}

function addToReviewTray(finding: A11yFinding): void {
  const draft = reviewTray.a11yFindingToReviewDraft(
    finding,
    auditResult.value?.url ?? props.pageUrl
  )
  reviewTray.addItem(draft)
}

const reviewTrayMenuItems = computed<DropdownMenuItem[][]>(() => [
  [
    {
      label: 'Open Review Tray',
      icon: 'i-tabler-layout-sidebar-right-expand',
      onSelect: () => {
        reviewTrayStore.setTrayOpen(true, reviewSpaceId.value)
        layoutStore.ensurePanel('preview')
      }
    },
    {
      label: 'Send tray findings to Chat',
      icon: 'i-tabler-send',
      onSelect: () => {
        void sendReviewTrayToChat({
          spaceId: reviewSpaceId.value,
          pageUrl: auditResult.value?.url ?? props.pageUrl
        })
      }
    },
    {
      label: 'Clear tray',
      icon: 'i-tabler-trash',
      onSelect: () => reviewTray.clearItems()
    }
  ]
])

// Auto-audit on navigation when enabled (debounced so rapid redirects settle first).
let navTimer: ReturnType<typeof setTimeout> | null = null
let unsubNav: (() => void) | null = null

watch(
  [() => feedStore.a11yAutoAudit, () => props.activeSessionId, () => props.activeTabId],
  ([enabled, sessionId, tabId]) => {
    unsubNav?.()
    unsubNav = null
    if (navTimer) {
      clearTimeout(navTimer)
      navTimer = null
    }
    if (!enabled || !sessionId || !window.kleron?.preview?.onSessionNavigated) return
    unsubNav = window.kleron.preview.onSessionNavigated((event) => {
      if (event.sessionId !== sessionId) return
      if (event.tabId && tabId && event.tabId !== tabId) return
      if (navTimer) clearTimeout(navTimer)
      navTimer = setTimeout(() => {
        navTimer = null
        void feedStore.runA11yAudit(sessionId, tabId)
      }, 350)
    })
  },
  { immediate: true }
)

// Clear any stale highlight when switching tabs/sessions.
watch([() => props.activeSessionId, () => props.activeTabId], (_next, prev) => {
  if (prev?.[0]) void clearHighlight(prev[0])
})

onBeforeUnmount(() => {
  unsubNav?.()
  if (navTimer) clearTimeout(navTimer)
  void clearHighlight()
})
</script>
