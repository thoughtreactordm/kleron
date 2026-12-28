import { isLightColorMode } from '@renderer/codemirror/theme/selection'

/** Render ids become element ids in mermaid's output — they must be unique. */
let renderCount = 0

/**
 * Mermaid source to themed SVG markup. Callers still sanitize the result with sanitizeArtifactSvg.
 * Mermaid is about 3 MB, so it is imported dynamically. It has its own palettes, so only
 * dark-vs-light is chosen, from the html dark class.
 */
export async function renderMermaid(source: string, idPrefix = 'mermaid'): Promise<string> {
  const mermaid = (await import('mermaid')).default
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    // Mermaid draws its own error graphic into the DOM otherwise; callers
    // report failures themselves.
    suppressErrorRendering: true,
    theme: isLightColorMode() ? 'default' : 'dark',
    // Mermaid 12 changed the default layout and look; pin the v11 rendering.
    layout: 'dagre',
    look: 'classic',
    fontFamily: getComputedStyle(document.documentElement).fontFamily,
    // Labels default to HTML in a `<foreignObject>`, which the sanitizer
    // strips — leaving a diagram of unlabelled boxes. SVG `<text>` instead.
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    class: { htmlLabels: false }
  })
  const { svg } = await mermaid.render(`${idPrefix}-${++renderCount}`, source)
  return svg
}
