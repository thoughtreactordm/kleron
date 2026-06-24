---
status: draft
milestone: post-1.0 (polish / detail)
owner: Michael
title: 'Spec: Artifacts (claude.ai-style) in Kleron'
created: '2026-06-24T12:36:01.522Z'
updated: '2026-06-24T12:36:01.522Z'
---

# Spec: Artifacts in Kleron

> Replicating claude.ai's "Artifacts" feature inside Kleron — self-contained agent output (HTML, SVG, Markdown, Mermaid, React) surfaced in a dedicated panel and referenced inline in chat.

## 1. Premise & correction

"Artifacts" is a **claude.ai web-app feature**, *not* part of the Anthropic API or the Claude Code CLI that Kleron drives. There is **no `artifact` event in the `stream-json` protocol** to subscribe to.

Under the hood, claude.ai implements Artifacts the way you'd expect: the model is system-prompted to wrap self-contained output in a sentinel block, and the **frontend chat parser** detects that block and renders it in a side panel. We can't "turn it on" — but we can replicate the mechanism, and Kleron is unusually well-positioned because the panel + MCP plumbing already exists.

Two routes, not mutually exclusive. **Route A (MCP tool) is the recommended primary.**

## 2. Route A — MCP tool (recommended, Kleron-native)

Mirrors exactly how `kleron_open_doc` / `kleron_open_card` work today.

1. Agent calls `kleron_create_artifact({ type, title, content, id? })`
   - `type: 'html' | 'svg' | 'markdown' | 'mermaid' | 'react'`
   - optional `id` lets the agent **update** an existing artifact (claude.ai-style versioning) instead of spawning a new one
2. Tool handler broadcasts `broadcast('kleron:open-artifact', { id, type, title, content })`
3. Preload bridge (`onKleronOpenArtifact`) → renderer composable listener → `layout.addInstancePanel('artifact', { extraParams })`
4. New multi-instance **`ArtifactPanel.vue`** renders the sanitized content

**Why primary:** deterministic (no parser guesswork), explicit discoverable capability via the MCP tool list, slots into existing infra. The only genuinely *new* thing is the `ArtifactPanel` component — Dockview requires pre-registered components, so we can't inject arbitrary Vue at runtime, but one sanitizing wrapper covers all content types.

## 3. Route B — Parser sentinel (the literal claude.ai approach)

System-prompt the agent to emit `<kleron:artifact type="html">…</kleron:artifact>` blocks in the text stream; `StreamParserService` / `useMessageSegments` detect them as a new `artifact` part type and render an inline card with an "Open in panel" button (like existing `plan` / `diff-card` parts).

- **Pro:** works without tool support — useful for non-Claude brands that can't see Kleron MCP tools.
- **Con:** less reliable; depends on well-formed sentinels and requires handling partial blocks mid-stream.

Treat as a **later fallback**, not v1.

## 4. Panels — why a new one

| Panel | Today | Verdict |
|---|---|---|
| **PreviewPanel** | URL-only; drives a dev-server session | Wrong tool unless we serve artifact HTML over a local URL |
| **MediaPanel** | Multi-instance, blob-backed, but locked to image/audio/video MIME | Right *pattern*, wrong content gate |
| **ArtifactPanel** (new) | — | Reuse MediaPanel's multi-instance lifecycle; render sanitized HTML/SVG/MD/Mermaid in a sandboxed `<iframe>` or via Shiki |

## 5. Content-type matrix

| `type` | Render strategy | Sandboxing / notes |
|---|---|---|
| `html` | Sandboxed `<iframe srcdoc>` | `sandbox="allow-scripts"`, no `allow-same-origin`; strip `<script src>` to same-origin only |
| `svg` | Inline after sanitize | DOMPurify SVG profile; strip `<script>`, event handlers, `<foreignObject>` |
| `markdown` | Existing Shiki markdown pipeline (already a dep) | Reuse MarkdownPanel renderer; no raw HTML passthrough |
| `mermaid` | Mermaid → SVG, then sanitize | Adds a `mermaid` dependency (confirm before committing) |
| `react` | **Defer.** Needs an in-iframe Babel/esbuild + React runtime | Out of scope for v1; revisit if demand appears |

**Security is the load-bearing concern.** All routes funnel agent-authored markup into a renderer; everything must pass through a single sanitizing wrapper. Default to the strictest iframe sandbox and widen only with cause.

## 6. Inline chat card

Add an `artifact` chat part (reuse the `plan` / `diff-card` pattern) so each artifact has an inline reference in the transcript with **Open / Reopen** affordances. This delivers the full claude.ai experience: inline reference in chat **plus** a dedicated render panel.

## 7. File-by-file change map

_(paths verified against current tree)_

### Main process
- `src/main/adapters/http-agentic/tools/kleronTools.ts` — register `kleron_create_artifact`; add `KLERON_OPEN_ARTIFACT_CHANNEL = 'kleron:open-artifact'`; handler calls `broadcast(...)`; add to `KLERON_TOOLS[]`. Gate behind a setting (mirror `gateWiki`).
- `src/main/services/windowBroadcast.ts` — no change (reuse `broadcast`).
- *(Optional, Route B)* `src/main/services/StreamParserService.ts` — sentinel detection.

### Preload
- `src/preload/index.ts` — add `onKleronOpenArtifact(cb)` listener (mirror `onKleronOpenDoc`).

### Renderer
- `src/renderer/src/components/panels/ArtifactPanel.vue` — **new** multi-instance panel; sandboxed render + content-type switch.
- `src/renderer/src/components/layout/PanelHost.vue` — register `artifactPanel` in the `components` map.
- `src/renderer/src/composables/useArtifactPanel.ts` — **new** (mirror `useMediaPanel.ts`): `nextInstanceId()`, `openArtifact()`, instance `entries` Map, update-by-id.
- `src/renderer/src/composables/useWikiOpenHandlers.ts` (or a sibling `useArtifactOpenHandlers.ts`) — wire `window.api.onKleronOpenArtifact(...)` → `openArtifact(...)`, registered once in `App.vue`.
- `src/renderer/src/types/chat.ts` — add `{ type: 'artifact'; id; artifactType; title; content }` to `ChatMessagePart`.
- `src/renderer/src/composables/useMessageSegments.ts` — extraction alias + `Segment` union member + detection branch.
- Chat render component — render the artifact card with Open/Reopen.

### Settings (standing policy)
- `src/shared/settings/schema.ts` — `artifacts.enabled` (+ any sandbox toggles).
- `src/renderer/src/components/settings/` — surface the toggle in the relevant tab.
- Command palette entry + shortcut binding (per standing milestone policy).

## 8. Recommendation

Build **Route A** (MCP tool + `ArtifactPanel` + inline chat card). Deterministic, brand-agnostic where it matters, reuses existing infra. Defer **Route B** (parser sentinel) as a non-Claude fallback, and defer the `react` content type until there's demand.

## 9. Open questions

- Persist artifacts to disk (e.g. `.kleron/artifacts/`) for reopen-after-restart, or keep them in-memory per session like MediaPanel blobs?
- Versioning UX — does updating by `id` keep a history, or just replace?
- Add `mermaid` as a dependency now, or ship html/svg/markdown first and add mermaid in a follow-up?
- Should non-Claude brands get Route B automatically, or stay artifact-free until they do?

## Related
- [[spec-artifacts]] panels reuse the MediaPanel multi-instance pattern and the `plan` / `diff-card` chat-part pattern.
