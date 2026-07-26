<template>
  <DockviewProviders>
    <div class="flex h-full w-full flex-col overflow-hidden bg-default">
      <!-- Artifact directory is gone / store read failed -->
      <PanelEmpty
        v-if="entry?.error"
        icon="i-lucide-file-x"
        title="Can't open artifact"
        :description="entry.error"
      />

      <!-- Reading meta.json -->
      <div
        v-else-if="hydrating"
        class="flex flex-1 items-center justify-center"
      >
        <UIcon
          name="i-lucide-loader-circle"
          class="size-8 animate-spin text-muted"
        />
      </div>

      <template v-else-if="entry?.meta">
        <!-- Header — title, type, version. WS14-8 replaces the version chip
             with a switcher in the slot below it. -->
        <div class="flex shrink-0 items-center gap-2 border-b border-default bg-elevated px-2 py-1">
          <UIcon
            name="i-lucide-shapes"
            class="size-4 shrink-0 text-muted"
          />
          <span class="truncate text-sm text-highlighted">{{ entry.meta.title }}</span>
          <UBadge
            :label="entry.meta.type"
            size="sm"
            variant="subtle"
            color="neutral"
          />

          <!-- Version switcher slot (WS14-8) -->
          <span class="text-xs text-dimmed">v{{ entry.version }}</span>

          <div class="ml-auto flex items-center gap-0.5">
            <UButton
              v-if="isHtml"
              icon="i-lucide-refresh-cw"
              size="xs"
              variant="ghost"
              color="neutral"
              :disabled="!viewReady"
              title="Reload"
              @click="view.reload()"
            />
            <UButton
              v-if="isHtml"
              icon="i-lucide-camera"
              size="xs"
              variant="ghost"
              color="neutral"
              :disabled="!viewReady"
              :loading="capturing"
              title="Save a screenshot"
              @click="saveScreenshot"
            />
            <UButton
              icon="i-lucide-external-link"
              size="xs"
              variant="ghost"
              color="neutral"
              title="Open in browser"
              @click="openExternal"
            />
            <UButton
              icon="i-lucide-download"
              size="xs"
              variant="ghost"
              color="neutral"
              title="Save as…"
              @click="saveAs"
            />
          </div>
        </div>

        <!-- Blocked-request notice: a cancelled CDN fetch is otherwise a silent
             "why is this unstyled?" mystery. -->
        <UAlert
          v-if="isHtml && blocked"
          :description="`Blocked ${blocked.url} — ${blocked.reason}. Add the host under Settings → Chat → Artifact network allowlist.`"
          icon="i-lucide-shield-alert"
          color="warning"
          variant="subtle"
          :ui="{ root: 'rounded-none border-x-0 border-t-0', description: 'truncate text-xs' }"
          close
          @update:open="view.dismissBlocked()"
        />

        <!-- html — the content is an OS-level WebContentsView overlay owned by
             main. This element is nothing but the rectangle it tracks. -->
        <div
          v-if="isHtml"
          ref="viewAreaRef"
          class="relative min-h-0 flex-1 bg-default"
        >
          <div
            v-if="viewError"
            class="absolute inset-0 z-1"
          >
            <PanelEmpty
              icon="i-lucide-alert-triangle"
              title="Can't render this artifact"
              :description="viewError"
            />
          </div>
          <div
            v-else-if="!viewReady"
            class="absolute inset-0 z-1 flex items-center justify-center"
          >
            <UIcon
              name="i-lucide-loader-circle"
              class="size-8 animate-spin text-muted"
            />
          </div>
        </div>

        <!-- svg / markdown / mermaid render inline — WS14-6 -->
        <PanelEmpty
          v-else
          icon="i-lucide-hammer"
          title="Renderer not wired yet"
          :description="`${entry.meta.type} artifacts render here once WS14-6 lands.`"
        />
      </template>

      <!-- Nothing bound (e.g. spawned without an artifactId param) -->
      <PanelEmpty
        v-else
        icon="i-lucide-shapes"
        title="No artifact open"
        description="Ask an agent to create an artifact, or open one from the command palette."
      />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import type { DockviewPanelApi } from 'dockview-core'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import { getArtifactEntry, ensureArtifactLoaded } from '@renderer/composables/useArtifactPanel'
import { useArtifactView } from '@renderer/composables/useArtifactView'

const props = defineProps<{
  params: {
    api: DockviewPanelApi
    params: Record<string, unknown>
  }
}>()

const toast = useToast()

const instanceId = computed(() => props.params?.api?.id ?? '')
const entry = computed(() => getArtifactEntry(instanceId.value))
const hydrating = ref(false)

/** Only `html` mounts a web view; the rest render in the renderer (WS14-6). */
const isHtml = computed(() => entry.value?.meta?.type === 'html')

const viewAreaRef = ref<HTMLElement | null>(null)

/**
 * Hidden while this panel is an inactive tab in its group — otherwise the
 * overlay would paint straight over whichever sibling panel is showing.
 */
const panelActive = ref(props.params?.api?.isActive ?? true)
let disposeActiveWatch: { dispose: () => void } | null = null

/**
 * The controller registers watchers and window listeners, so it is created
 * unconditionally in setup rather than lazily once the type resolves. It only
 * mounts a view while `artifactId` is non-null, which the `isHtml` guard below
 * ensures for every other artifact type.
 */
const view = useArtifactView({
  artifactId: computed(() => (isHtml.value ? (entry.value?.artifactId ?? null) : null)),
  version: computed(() => entry.value?.version ?? null),
  areaRef: viewAreaRef,
  panelActive
})

const { ready: viewReady, error: viewError, lastBlocked: blocked } = view
const capturing = ref(false)

onMounted(async () => {
  disposeActiveWatch = props.params?.api?.onDidActiveChange?.((e) => {
    panelActive.value = e.isActive
  })

  // Re-open / layout-restore: rebind from the persisted artifactId if needed.
  if (entry.value) return
  const artifactId = props.params?.params?.artifactId
  if (typeof artifactId !== 'string') return

  hydrating.value = true
  try {
    await ensureArtifactLoaded(instanceId.value, artifactId)
  } finally {
    hydrating.value = false
  }
})

onBeforeUnmount(() => {
  disposeActiveWatch?.dispose()
})

// ── Toolbar actions ─────────────────────────────────────────────────────────

function report(action: string, result: { saved: boolean; path?: string; error?: string }): void {
  if (result.error) {
    toast.add({
      title: `${action} failed`,
      description: result.error,
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
    return
  }
  // `saved: false` with no error is a cancelled dialog — say nothing.
  if (!result.saved) return
  toast.add({ title: action, description: result.path, color: 'success', icon: 'i-lucide-check' })
}

async function openExternal(): Promise<void> {
  const current = entry.value
  if (!current) return
  report(
    'Opened in browser',
    await window.api.artifactsOpenExternal(current.artifactId, current.version)
  )
}

async function saveAs(): Promise<void> {
  const current = entry.value
  if (!current) return
  report('Artifact saved', await window.api.artifactsSaveAs(current.artifactId, current.version))
}

async function saveScreenshot(): Promise<void> {
  const current = entry.value
  if (!current) return

  capturing.value = true
  try {
    const dataUri = await view.capture()
    if (!dataUri) {
      report('Screenshot', { saved: false, error: 'The artifact view is not ready yet.' })
      return
    }
    report(
      'Screenshot saved',
      await window.api.artifactsSaveScreenshot(current.artifactId, dataUri)
    )
  } finally {
    capturing.value = false
  }
}
</script>
