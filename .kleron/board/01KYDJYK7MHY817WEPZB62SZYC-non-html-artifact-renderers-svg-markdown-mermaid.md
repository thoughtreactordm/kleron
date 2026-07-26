---
taskId: 01KYDJYK7MHY817WEPZB62SZYC
title: 'Non-HTML artifact renderers: svg, markdown, mermaid'
status: in-review
priority: medium
labels:
  - artifacts
  - renderer
  - shiki
  - mermaid
workstream: WS14
workstreamId: WS14-6
dependsOn:
  - 01KYDJY9F7WQGBEJ7XM0HVZZKY
effort: medium
order: 7
created: '2026-07-25T21:29:56.211Z'
updated: '2026-07-26T00:55:08.301Z'
---
Everything that isn't `html` renders renderer-side in the same panel behind a type switch — no `WebContentsView` needed. Spec: [[spec-artifacts]] §6.

### Scope
- Type switch in `ArtifactPanel.vue`: `html` → the WS14-5 WebContentsView path; everything below → inline Vue.
- `svg` — sanitize with the DOMPurify SVG profile, strip `<script>`, event handlers and `<foreignObject>`, then inline.
- `markdown` — reuse the existing Shiki pipeline / `MarkdownView.vue` shared component. No raw HTML passthrough.
- `mermaid` — add the `mermaid` dependency, render to SVG, then run through the same sanitizer as the `svg` path.
- `react` is **cut for v1** (needs in-iframe Babel/esbuild + a React runtime). Reject the type with a clear message rather than failing opaquely.

### Verify
- Each type renders; an SVG carrying an `onload=` handler and an inline `<script>` has both stripped.
- Markdown artifact matches MarkdownPanel rendering, including code-block highlighting.
- Mermaid diagram renders; a malformed diagram degrades to a readable error, not a blank pane.
- `react` type returns a clear "not supported" result.
- `npm run lint && npm run typecheck`.

### Lifecycle
**Serialize against WS14-5** — both own `ArtifactPanel.vue`. Push → in-review.
