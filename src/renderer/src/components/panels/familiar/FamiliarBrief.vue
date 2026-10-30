<template>
  <PanelEmpty
    v-if="!familiar.briefs.length"
    icon="i-lucide-newspaper"
    title="No brief yet"
    :description="`${familiar.name} writes one page each morning on what it did, what waits on you, and what it found.`"
  >
    <template #action>
      <UButton
        label="Generate brief now"
        icon="i-lucide-sparkles"
        size="sm"
        :loading="generating"
        @click="generate"
      />
    </template>
  </PanelEmpty>
  <div
    v-else
    class="p-3 space-y-3"
  >
    <UCard
      v-if="brief"
      variant="outline"
      :ui="CARD_UI"
    >
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon
            name="i-lucide-newspaper"
            class="size-4 shrink-0 text-primary"
          />
          <p class="type-item-title text-highlighted flex-1 truncate">Brief for {{ brief.day }}</p>
          <UDropdownMenu
            :items="exportItems"
            :content="{ align: 'end' }"
            :disabled="exporting"
          >
            <UButton
              label="Export"
              icon="i-lucide-file-output"
              color="neutral"
              variant="ghost"
              size="xs"
              :loading="exporting"
            />
          </UDropdownMenu>
          <UButton
            label="Generate now"
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="outline"
            size="xs"
            :loading="generating"
            @click="generate"
          />
        </div>
      </template>
      <!-- eslint-disable-next-line vue/no-v-html -- markdown-it with html off -->
      <div
        class="chat-markdown text-sm leading-relaxed"
        v-html="html"
      />
    </UCard>

    <div
      v-if="familiar.briefs.length > 1"
      class="space-y-1"
    >
      <p class="type-section-label text-muted px-1">Past briefs</p>
      <UButton
        v-for="past in familiar.briefs"
        :key="past.day"
        :label="past.day"
        :trailing-icon="past.day === brief?.day ? 'i-lucide-eye' : undefined"
        :color="past.day === brief?.day ? 'primary' : 'neutral'"
        :variant="past.day === brief?.day ? 'soft' : 'ghost'"
        size="sm"
        block
        :ui="{ base: 'justify-start', trailingIcon: 'ms-auto' }"
        @click="familiar.selectedBriefDay = past.day"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * The Brief tab (spec-familiar D17, §5.10): today's brief, the ones before it,
 * Generate now, and Export, which writes the brief into a project you pick as
 * a markdown artifact. Nothing reaches a repo any other way.
 */
import { computed, ref } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { errorMessage } from '@shared/errorStrategy'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { renderMarkdownPlain } from '@renderer/utils/markdown'
import { notifyError } from '@renderer/utils/notifyError'
import PanelEmpty from '../_shared/PanelEmpty.vue'

const CARD_UI = { header: 'px-3 py-2 sm:px-3', body: 'p-3 sm:p-3' }

const familiar = useFamiliarStore()
const workspace = useWorkspaceStore()
const toast = useToast()

const generating = ref(false)
const exporting = ref(false)

const brief = computed(
  () =>
    familiar.briefs.find((b) => b.day === familiar.selectedBriefDay) ?? familiar.briefs[0] ?? null
)

const html = computed(() => (brief.value ? renderMarkdownPlain(brief.value.markdown) : ''))

const trimSlash = (p: string): string => p.replace(/[\\/]+$/, '')
const baseName = (p: string): string => trimSlash(p).split(/[\\/]/).pop() || p

/** Where a brief can go: the open project (the PM root) and every project access's project. */
const projects = computed(() => {
  const out = new Map<string, string>()
  const pmRoot = workspace.folders.find((f) => f.id === workspace.pmRootId)
  if (pmRoot) out.set(trimSlash(pmRoot.path), pmRoot.name)
  for (const a of familiar.accesses) {
    if (a.kind !== 'project' || !a.projectRoot) continue
    const root = trimSlash(a.projectRoot)
    if (!out.has(root)) out.set(root, baseName(root))
  }
  return [...out].map(([path, name]) => ({ path, name }))
})

const exportItems = computed<DropdownMenuItem[][]>(() => [
  [{ type: 'label', label: 'Export as an artifact to' }],
  projects.value.length
    ? projects.value.map((p) => ({
        label: p.name,
        description: p.path,
        icon: 'i-lucide-folder',
        onSelect: () => void exportTo(p.path, p.name)
      }))
    : [{ label: 'No project to export to', disabled: true }]
])

async function generate(): Promise<void> {
  generating.value = true
  try {
    const written = await familiar.generateBrief()
    familiar.selectedBriefDay = written.day
  } catch (error) {
    notifyError({
      title: "Couldn't write the brief",
      error,
      description: `${errorMessage(error)} Try again, or check that ${familiar.name} is on.`
    })
  } finally {
    generating.value = false
  }
}

async function exportTo(projectRoot: string, name: string): Promise<void> {
  const day = brief.value?.day
  if (!day) return
  exporting.value = true
  try {
    const result = await familiar.exportBrief(day, projectRoot)
    toast.add({
      title: result.changed ? `Exported to ${name}` : `Already exported to ${name}`,
      description: result.changed
        ? `"${result.title}" is an artifact in ${name} (version ${result.version}).`
        : `"${result.title}" in ${name} already holds this brief.`,
      color: 'success',
      icon: 'i-lucide-file-check'
    })
  } catch (error) {
    notifyError({
      title: `Couldn't export the brief to ${name}`,
      error,
      description: `${errorMessage(error)} Pick another project, or try again.`
    })
  } finally {
    exporting.value = false
  }
}
</script>
