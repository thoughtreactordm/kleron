<template>
  <div
    ref="rootEl"
    class="flex min-h-0 flex-1 flex-col overflow-hidden"
  >
    <div
      v-if="rendering"
      class="flex flex-1 items-center justify-center"
    >
      <UIcon
        name="i-lucide-loader-circle"
        class="size-8 animate-spin text-muted"
      />
    </div>

    <!-- A malformed diagram must read as an error, not an empty pane. -->
    <PanelEmpty
      v-else-if="error"
      icon="i-lucide-alert-triangle"
      title="Can't render this diagram"
      :description="error"
    />

    <!-- Mermaid sizes a diagram by its node count, so a small graph arrives a
         few hundred px wide and unreadable in a full panel — it opts into
         scaling up to fit, unlike hand-authored SVG. -->
    <ArtifactSvgView
      v-else
      :source="svg"
      surface="app"
      upscale-to-fit
    />
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import ArtifactSvgView from './ArtifactSvgView.vue'
import { currentTheme } from '@renderer/utils/shiki'

/**
 * `mermaid` artifacts: source → SVG in the renderer, then through the same
 * sanitizer the `svg` type uses (WS14-6).
 *
 * Mermaid is ~3 MB of parsers, so it is imported dynamically — a project that
 * never opens a diagram never pays for it.
 */

const props = defineProps<{ source: string }>()

const rootEl = ref<HTMLElement | null>(null)
const svg = ref('')
const error = ref<string | null>(null)
const rendering = ref(false)

/** Render ids become element ids in mermaid's output — they must be unique. */
let renderCount = 0
/** Only the newest render may write; theme flips can overlap a slow parse. */
let seq = 0

/**
 * Mermaid picks one of its own palettes rather than reading app tokens, so the
 * choice is dark-vs-light — resolved from the surface's actual background so it
 * tracks every appearance setting (dim, OLED, theme) without enumerating them.
 */
function onDarkSurface(): boolean {
  for (const el of [rootEl.value, document.getElementById('app'), document.body]) {
    if (!el) continue
    const channels = getComputedStyle(el).backgroundColor.match(/[\d.]+/g)
    if (!channels || channels.length < 3) continue
    const [r, g, b, a] = channels.map(Number)
    if (a === 0) continue // transparent — keep looking up the tree
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128
  }
  return true // the app ships dark
}

async function render(): Promise<void> {
  const mine = ++seq
  const source = props.source.trim()

  if (!source) {
    svg.value = ''
    error.value = 'The artifact file is empty.'
    return
  }

  rendering.value = true
  error.value = null
  try {
    const mermaid = (await import('mermaid')).default
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      // Mermaid draws its own error graphic into the DOM otherwise; the panel
      // reports failures itself.
      suppressErrorRendering: true,
      theme: onDarkSurface() ? 'dark' : 'default',
      fontFamily: getComputedStyle(document.documentElement).fontFamily,
      // Labels default to HTML in a `<foreignObject>`, which the sanitizer
      // strips — leaving a diagram of unlabelled boxes. SVG `<text>` instead.
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      class: { htmlLabels: false }
    })

    const { svg: out } = await mermaid.render(`artifact-mermaid-${++renderCount}`, source)
    if (mine !== seq) return
    svg.value = out
  } catch (e) {
    if (mine !== seq) return
    svg.value = ''
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    if (mine === seq) rendering.value = false
  }
}

watch(() => props.source, render, { immediate: true })
watch(currentTheme, render)
</script>
