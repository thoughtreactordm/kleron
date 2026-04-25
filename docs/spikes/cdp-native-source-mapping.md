# CDP-Native Source Mapping — Design Spike

**Status:** Draft — future milestone (post-M2.5)
**Author:** Michael + Claude
**Date:** 2026-04-25
**Context:** The current source-mapping pipeline requires every preview target to register `@allurbase/vite-plugin-source-map` in its Vite config. This blocks the "inspect any web project" story. This spike designs a CDP-first alternative that works zero-config with any dev server.

---

## Problem

Source context (file, line, code snippet) is the most valuable data the inspection pipeline can provide to an LLM agent — it turns "figure out which file renders this button" into "open `src/components/Button.vue:42` and change the class." Today that data requires:

1. The target project installs `@allurbase/vite-plugin-source-map`
2. The plugin's Vue adapter parses SFCs and injects `data-allurbase-source` attributes at build time
3. CDP inspection reads those attributes from the rendered DOM

If the plugin isn't configured, `element.source` is always `null`, and every downstream consumer (preview text, context cards, LLM serialization) operates blind.

## Goal

Replace the plugin-dependent pipeline with a CDP-native approach that resolves source locations for **any** web project running a dev server, without requiring plugin installation. The Vite plugin becomes an optional precision enhancer.

---

## What CDP Provides Natively

| Signal | CDP Domain | What You Get | Dev-Mode Quality |
|--------|-----------|--------------|-----------------|
| CSS rule origins | `CSS.getMatchedStylesForNode` | Stylesheet URL + line + column per matched rule | With source maps: original `.scss`/`.css`/`<style>` block location |
| Inline styles | `CSS.getInlineStylesForNode` | `style` attribute values | No source location (attribute-level, not file-level) |
| Event listeners | `DOMDebugger.getEventListeners` | Script URL + line + column per handler | Maps to original source with source maps |
| Script execution | `Runtime.callFunctionOn` | Access to JS object properties on any DOM node | Framework debug metadata (see below) |
| Source maps | `Debugger.getScriptSource` or HTTP fetch | Standard `.map` files served by dev server | Full original→compiled mapping |

## What Frameworks Leak in Dev Mode

### Vue 3 (dev build)

Every component instance exposes debug metadata accessible via `Runtime.callFunctionOn`:

```
element.__vueParentComponent?.type.__file  → "/abs/path/to/MyButton.vue"
element.__vueParentComponent?.type.__name  → "MyButton"
element.__vueParentComponent?.vnode?.props → { label: "Click me", ... }
```

The `__file` property is injected by `@vitejs/plugin-vue` in dev mode (always — no config needed). It provides the **component file path** but not the exact template line.

Walk up `.__vueParentComponent.parent` to traverse the component tree.

### React (dev build)

React attaches fiber nodes to DOM elements:

```
element._reactFiber$xxx?._debugSource → { fileName, lineNumber, columnNumber }
element._reactFiber$xxx?._debugOwner  → parent fiber (component name via .type.name)
```

`_debugSource` is populated by the React JSX transform in dev mode and gives **exact file + line + column** for the JSX element that rendered this DOM node. This is actually more precise than the Vite plugin for React projects.

The fiber key suffix (`$xxx`) is a random hash per React root — enumerate element properties matching `_reactFiber$` to find it.

### Svelte (dev build)

Svelte 5 in dev mode attaches `__svelte_meta` to component instances:

```
element.__svelte_meta?.loc → { file, line, column }
```

### Astro

Astro injects `data-astro-source-file` and `data-astro-source-loc` attributes in dev mode (`astro dev`). These are native HTML attributes — no plugin needed, and they follow the same pattern as `data-allurbase-source`.

---

## Proposed Architecture

### Layer 1: Framework Runtime Probes (component-level resolution)

A set of **probe functions** executed via `Runtime.callFunctionOn` against a selected DOM element. Each probe is framework-specific and returns a normalized result:

```typescript
interface SourceProbeResult {
  file: string              // absolute or project-relative path
  line?: number             // 1-based, if available
  column?: number           // 0-based, if available
  componentName?: string
  confidence: 'exact' | 'component' | 'ancestor'
  framework: string
}
```

Confidence levels:
- **`exact`**: File + line points to the specific template/JSX expression (React `_debugSource`, Svelte `__svelte_meta`)
- **`component`**: File is correct, line is approximate or absent (Vue `__file`)
- **`ancestor`**: Source was found on a parent element, not the target itself

**Probe priority:** Run all applicable probes and return the highest-confidence result. Probes are cheap (single `callFunctionOn` each).

### Layer 2: CSS Source Resolution (style-level resolution)

For any selected element, `CSS.getMatchedStylesForNode` returns every matched CSS rule with its source URL and position. In dev mode with source maps:

1. Fetch the source map (HTTP from dev server, or `Debugger.getScriptSource`)
2. Map the compiled position → original position
3. Return the original stylesheet/`<style>` block file + line

This gives the LLM a direct path to "change the color of this element" without needing the template source at all.

### Layer 3: Source Map Refinement (optional precision upgrade)

For Vue's `__file` (which gives component file but not template line):

1. Fetch the component's compiled JS source map from the dev server
2. Use the element's `outerHTML` or tag name to heuristic-match against the template AST
3. Narrow from "somewhere in MyButton.vue" to "around line 42"

This is fuzzy and framework-specific — treat it as a best-effort enhancement, not a requirement.

### Layer 4: Vite Plugin (optional, highest precision)

If `data-allurbase-source` attributes are present, use them as today. They provide exact `file:line:column` for every native HTML element in the template — the highest precision available.

### Resolution Cascade

```
1. Check data-allurbase-source attribute (Layer 4 — exact, if present)
     ↓ not found
2. Run framework probes (Layer 1 — exact/component/ancestor)
     ↓ not found
3. Walk DOM ancestors, repeat steps 1-2 at each level (max 50)
     ↓ not found
4. Return null source — element is unbindable
```

CSS source resolution (Layer 2) runs **in parallel** regardless — it's always useful context even when the template source is known.

---

## Integration With Existing Architecture

### Framework Adapters

The existing `BuilderFrameworkAdapter` interface currently only handles component name resolution:

```typescript
interface BuilderFrameworkAdapter {
  readonly framework: 'vue' | 'astro' | 'react'
  canHandle(source: SourceBinding): boolean
  resolveComponentName(source: SourceBinding): Promise<string | null>
}
```

Extend this to include source probing:

```typescript
interface BuilderFrameworkAdapter {
  readonly framework: string
  canHandle(source: SourceBinding): boolean
  resolveComponentName(source: SourceBinding): Promise<string | null>

  // New: CDP-native source resolution
  probeSource(session: CdpSession, backendNodeId: number): Promise<SourceProbeResult | null>
}
```

Add adapters: `VueCdpProbe`, `ReactCdpProbe`, `SvelteCdpProbe`, `AstroCdpProbe`.

### Framework Detection

Before probing, detect which framework(s) the preview target uses. Options:

1. **Runtime check** — `Runtime.evaluate("!!window.__VUE__")`, `!!window.__REACT_DEVTOOLS_GLOBAL_HOOK__`, etc. Fast, one-time per session.
2. **DOM sniffing** — Check for `__vueParentComponent`, `_reactFiber$*`, `data-astro-*` on the first selected element.
3. **Both** — global check at session start, per-element fallback on first pick.

Cache the result per builder session. Most projects use one framework.

### `resolveEditableAncestor` Changes

Currently this function walks the DOM looking for `data-allurbase-source` attributes. Refactor to:

1. At each ancestor, first check for `data-allurbase-source` (fast, attribute read)
2. If not found, run the framework probe for that node (one `callFunctionOn`)
3. Return on first hit, with the probe result as the new `source`

The two-element model (pointed + editable) stays the same. The "editable" element is still "the nearest ancestor with a source binding" — the definition of "binding" just expands beyond the custom attribute.

### `SelectedElement.source` Shape

Extend to carry the confidence level and resolution method:

```typescript
source: {
  file: string
  line?: number          // optional for 'component' confidence
  column?: number
  componentName?: string
  confidence: 'exact' | 'component' | 'ancestor'
  resolvedBy: 'plugin' | 'vue-probe' | 'react-probe' | 'svelte-probe' | 'astro-attr' | 'css-rule'
} | null
```

### CSS Context (New)

Add a `cssSourceRules` field to `SelectedElement`:

```typescript
cssSourceRules: Array<{
  selector: string           // e.g. ".btn-primary"
  file: string               // original source file
  line: number
  column: number
  properties: string[]       // e.g. ["color", "background-color", "padding"]
}>
```

This gives the LLM direct "to change the padding, edit `src/styles/buttons.scss:18`" context.

### `buildPreviewText` Changes

Add a `Source resolution:` qualifier and the CSS sources:

```
Source: src/components/MyButton.vue (component-level, resolved via Vue runtime)

DOM:
<button class="btn-primary">Click me</button>

Source code:
  (snippet if line is known, or "open file to locate template" if component-only)

CSS sources:
  .btn-primary → src/styles/buttons.scss:18 [color, background-color, padding]
  .btn → src/styles/base.scss:42 [display, cursor, font-family]
```

---

## Incremental Delivery Plan

### Phase A: Vue Runtime Probe (smallest useful increment)

1. Implement `VueCdpProbe` — single `callFunctionOn` reading `__vueParentComponent.type.__file`
2. Integrate into `resolveEditableAncestor` as fallback after attribute check
3. Populate `source.file` and `source.componentName` from the probe
4. `buildPreviewText` already handles `source` — it just starts getting data

**Result:** Vue projects work without the plugin. Source is component-level (file, not line). The LLM gets "this element is rendered by `MyButton.vue`" — enough to target the right file.

### Phase B: React Probe + CSS Sources

1. Implement `ReactCdpProbe` — reads `_debugSource` (exact file + line)
2. Add `CSS.getMatchedStylesForNode` call to `inspect()`, populate `cssSourceRules`
3. Serialize CSS sources in `buildPreviewText`

**Result:** React projects get exact source locations. All projects get CSS file/line for every matched rule.

### Phase C: Source Map Refinement + Svelte/Astro

1. Fetch and parse Vite source maps to refine Vue's component-level → line-level
2. Add `SvelteCdpProbe` and `AstroCdpProbe`
3. Framework auto-detection at session start

**Result:** Near-exact source locations for all major frameworks without any plugin.

### Phase D: Plugin as Optional Enhancer

1. Refactor `data-allurbase-source` check to be one probe among many (highest priority)
2. Document the plugin as "install for highest precision" rather than "required"
3. Consider deprecating the plugin if CDP-native covers 95%+ of cases

---

## Open Questions

1. **Performance of `callFunctionOn` per element** — The ancestor walk currently runs as a single injected function (one CDP call). Adding framework probes at each ancestor level could mean N additional calls. Can we bundle the probe into the same injected walk function?

2. **Source map fetching** — Dev servers serve `.map` files over HTTP. Should we fetch them lazily (on first probe miss) or eagerly (at session start)? Eager is faster per-element but wastes bandwidth if never used.

3. **HMR invalidation** — After HMR, `__file` paths stay valid but line numbers in source maps may shift. Do we need to re-fetch maps on HMR events?

4. **Cross-framework projects** — e.g., Vue app with React micro-frontends. The per-element probe handles this naturally, but framework detection should not short-circuit to a single framework.

5. **Production builds** — All of this depends on dev-mode metadata. In production builds, `__file`, `_debugSource`, and source maps are stripped. Should we detect production mode and surface a clear "source mapping unavailable in production builds" message?

---

## Risk Assessment

| Risk | Likelihood | Mitigation |
|------|-----------|------------|
| Framework removes debug metadata in future version | Low (breaking DX tools) | Pin known-good version ranges; probe gracefully returns null |
| `callFunctionOn` perf overhead in ancestor walk | Medium | Bundle probe into single injected function |
| Source map parsing adds dependency weight | Low | Use existing `source-map` npm package (small, well-maintained) |
| React fiber key randomization breaks probe | Low | Enumerate properties matching pattern, don't hardcode |
| Vue Vapor mode changes internal structure | Medium | Treat as new adapter variant; probe returns null if structure unrecognized |
