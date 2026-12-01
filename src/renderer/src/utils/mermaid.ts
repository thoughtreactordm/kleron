import { isLightColorMode } from '@renderer/codemirror/theme/selection'

/** Render ids become element ids in mermaid's output — they must be unique. */
let renderCount = 0

/**
 * Mermaid source → SVG markup, themed to the app. Callers still sanitize the
 * result (`sanitizeArtifactSvg`) before it reaches the DOM.
 *
 * Mermaid is ~3 MB of parsers, so it is imported dynamically — a project that
 * never draws a diagram never pays for it.
 *
 * Mermaid picks one of its own palettes rather than reading app tokens, so the
 * choice is dark-vs-light — the html `dark` class is the same contract the rest
 * of the theme engine uses.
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
