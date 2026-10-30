---
title: 'Spec: Artifacts (claude.ai-style) in Kleron'
created: '2026-06-24T12:36:01.522Z'
updated: '2026-07-25T21:28:19.374Z'
status: draft
milestone: post-1.0 (polish / detail)
owner: Michael
---
# Spec: Artifacts in Kleron

> Self-contained agent output (HTML, SVG, Markdown, Mermaid) surfaced in a dedicated sandboxed panel, referenced inline in chat, versioned on disk, and authorable by every agent brand that can run.

**Status:** resolved — implemented as workstream **WS14 Artifacts**. Supersedes the 2026-06-24 draft. Original suggestion card: WS10-8.

## 1. Premise

"Artifacts" is a **claude.ai web-app feature**, not part of the Anthropic API or the Claude Code CLI that Kleron drives. There is **no `artifact` event in the `stream-json` protocol** to subscribe to. claude.ai system-prompts the model to wrap self-contained output in a sentinel block and detects it frontend-side.

We replicate the mechanism rather than consume it. Kleron is well-positioned because the panel, MCP, marker-grammar and preview-session plumbing all already exist.

## 2. What changed from the draft

Three findings reshaped this spec:

1. **"Route B" is no longer hypothetical.** The draft deferred sentinel-based emission as a speculative non-Claude fallback. It is shipped, generic infrastructure: `src/shared/adapters/markerGrammar.ts` (`⟦KLERON:verb {json}⟧`, ASCII alias `[[KLERON:…]]`) plus the streaming, fence-aware, brace-matching scanner in `src/main/adapters/markerFallbackParser.ts`. Adding one `MarkerVerb` reaches every tool-less model. **Routes A and B merge into a single card.**
2. **Panel plumbing is already generic.** `layout.addInstancePanel(baseId, opts)` (`src/renderer/src/stores/layout.ts:393`) handles unique-id generation, `{ instanceId }` params, positioning and constraints, gated on `PANEL_METADATA[baseId].multiInstance`. The draft's bespoke `nextInstanceId()` plan is unnecessary.
3. **MediaPanel and PreviewPanel are not one pattern.** MediaPanel is a renderer-side Vue panel over blob URLs. PreviewPanel is a thin positioning shell over an OS-level `WebContentsView` managed by `src/main/preview/PreviewSessionManager.ts` with a CDP debugger attached — the source of screenshots, element picking and console access. Choosing Preview for HTML is what makes agent self-review possible.

## 3. Brand reach

One tool definition, three delivery channels:

| Channel | Brands | Mechanism |
|---|---|---|
| MCP injection | `claude`, `codex`, `cursor` | `mcpInjection` recipe → `KleronMcpService` |
| Native tool-calling | `ollama` (tool-capable), later `openrouter` / `kimi` | `KLERON_TOOLS` → `tools/dispatcher.ts` |
| Marker fallback | `ollama` (tool-less), later `kimi` / `openrouter` | new `create_artifact` `MarkerVerb` |

**Day-one coverage is `claude` / `codex` / `cursor` / `ollama`.** `openrouter` and `kimi` inherit artifact support for free once WS2 lands, with zero artifact-side work — but note that **OpenRouter is currently a stub, not a partial integration**: `src/main/adapters/http-agentic/providers/resolve.ts:20-24` throws `provider 'openrouter' is not configured yet (pending the secrets card)`, there is no `openrouter.apiKey` in the settings schema, and the WS2-8 → WS2-2 → WS2-12 chain is unstarted.

`pi` gets nothing — it has `NO_MCP_INJECTION` **and** `usesMarkerFallback: false`, so it has no channel at all. Accepted deliberately; it should degrade gracefully rather than error. Cheap to fix later by flipping it to marker fallback.

## 4. Storage — `.kleron/artifacts/`, git-tracked

```
.kleron/artifacts/
  <ulid>-<slug>/
    meta.json        { id, type, title, created, updated, versions[], network? }
    v1.html
    v2.html
```

Versioning falls out of the filesystem. Files are editable in EditorPanel, diffable in git, and survive restart so old chat cards stay live rather than becoming dead links.

Writes must be **content-signature idempotent** — `.kleron` is git-tracked and no-op writes that bump timestamps are a known churn problem in this repo. See [[kleron-pm-files-tracked]] reasoning applied to the wiki/board.

## 5. Authoring — write to disk, then reference

The agent writes the document with its **existing** `write_file`, then calls:

```
kleron_create_artifact({ id?, type, title, path })
```

The store ingests that file into the versioned directory and returns `{ id, version }`. Passing an existing `id` produces a **new version**, never an overwrite.

**Why not inline `content`:** a full HTML document JSON-escaped inside a `⟦KLERON:…⟧` marker is precisely where small local models fall apart. Path-by-reference keeps the marker payload tiny, works identically on all three channels, and makes the source immediately editable in EditorPanel.

## 6. Rendering

`html` mounts on a **`WebContentsView`** via a generalized `PreviewSessionManager`, on a dedicated session partition (`artifact:<id>`) so no cookies or storage are shared with the app, loaded over a privileged `kleron-artifact://<id>/<version>` scheme.

Everything else renders renderer-side in the same panel behind a type switch:

| `type` | Render strategy | Notes |
|---|---|---|
| `html` | `WebContentsView` + CDP | Partition-isolated; network allowlist enforced |
| `svg` | Inline after sanitize | DOMPurify SVG profile; strip `<script>`, event handlers, `<foreignObject>` |
| `markdown` | Existing Shiki pipeline | Reuse `MarkdownView.vue`; no raw HTML passthrough |
| `mermaid` | Mermaid → SVG → sanitize | Adds the `mermaid` dependency |
| `react` | **Cut for v1** | Needs in-iframe Babel/esbuild + React runtime |

### Network policy

`session.webRequest.onBeforeRequest` **denies all remote origins except an allowlist** — unpkg, jsdelivr, cdn.tailwindcss.com, fonts.googleapis/gstatic — and denies `file://` and localhost outright. The allowlist is an editable settings key.

This is what lets artifacts actually use Tailwind/React/D3 the way claude.ai's do, without granting agent-authored HTML unrestricted egress inside the desktop app. Unrestricted network was considered and rejected as a default.

## 7. Panel placement

Open via `addInstancePanel('artifact', { extraParams: { artifactId }, referenceId: 'chat', direction: 'right' })` — an **adjacent group beside chat, not a tab stacked into chat's group**. Re-opening a known `artifactId` activates the existing panel (the reuse-else-spawn pattern from `useMediaPanel.ts`).

## 8. Inline chat card

`{ type: 'artifact'; artifactId; artifactType; title; version }` added to `ChatMessagePart` in `src/renderer/src/types/chat.ts`, rendered by `ChatArtifactCard.vue` modeled on `ChatDiffCard.vue` / `ChatPlanCard.vue`. Persisted in chat.db so cards survive restart.

## 9. Resolved open questions

| Draft question | Resolution |
|---|---|
| Disk or in-memory? | **Disk**, `.kleron/artifacts/`, git-tracked |
| Versioning — history or replace? | **History**, `vN` files + header switcher + Monaco diff |
| Add `mermaid` now or later? | **Now**, in the non-HTML renderer card |
| Non-Claude brands — Route B automatically? | **Yes** — one `MarkerVerb`, all channels at once |
| `react` content type | **Cut for v1** |
| Generative media artifacts | **Cut entirely** — blocked behind the unstarted WS2-8/WS2-2 chain, plus owner reservations about raw image generation. Any revisit gets specced fresh. |
| Refine (WS14-11) — new run path or reuse Ouro's? | **Reuse** — dispatch goes through the shared `ExecutorRegistry` (`getExecutorRegistry()`, originally Ouro's; it outlived Ouro's removal), so Local CLI / delegate / Claude cloud / Codex cloud are all reachable without a second one-shot runner. |
| Refine transport — parse the reply, or have the model write a file? | **Write a file.** Main stages `.kleron/tmp/<runId>.<ext>` (gitignored), the prompt names it, and `ArtifactStoreService.addVersion` ingests it — the same append-only call `kleron_create_artifact` makes. A fenced block in the reply is the fallback for models that answer in prose; anything else fails loudly rather than appending commentary as a version. |

## 10. Card breakdown — WS14

**Foundation:** WS14-1 store + `kleron-artifact://` protocol · WS14-2 MCP tool + marker verb · WS14-3 preload bridge, open-handler, panel registration
**Rendering:** WS14-4 generalize `PreviewSessionManager` for static sources · WS14-5 ArtifactPanel on `WebContentsView` + network allowlist · WS14-6 svg/markdown/mermaid renderers
**Chat:** WS14-7 inline artifact card
**Iteration:** WS14-8 version switcher + Monaco diff · WS14-9 agent self-review loop (screenshot + console back to agent)
**Model reach:** WS14-10 writeable delegate + `agents.delegator.allowBash` · WS14-11 "Refine with…" cross-model regeneration

**Writes are opt-in per call (WS23-13).** A delegate's `write_file`/`edit_file` are available only when that call passes `needs: ['write']`. Without the hint the delegate is read-only: read, grep, list, wiki read/search, and `bash` only when `agents.delegator.allowBash` is on. Artifact Refine passes the grant; Prose inline AI does not, because the editor applies the returned text itself.

### Parallelization

Serialize on file overlap per CLAUDE.md: **WS14-5 / WS14-6** both own `ArtifactPanel.vue`; **WS14-2 / WS14-10** both touch tool catalogs. Critical path is WS14-1 → WS14-2 → WS14-3. WS14-4 runs parallel to WS14-2/3. WS14-7 and WS14-10 are independent once WS14-3 lands. Rebase each worktree on main before dispatch — settings-schema and tool-catalog collisions are the expected conflict class.

## 11. Verification

- Per card: `npm run lint && npm run typecheck`.
- **Cross-brand authoring:** same prompt through Claude Code (MCP), Codex (MCP), and a tool-less local Ollama model (markers) — all three must produce a panel. `pi` degrades gracefully.
- **Sandbox:** allowlisted CDN loads; arbitrary host and `file:///etc/passwd` are blocked; partition isolated from app cookies.
- **Persistence:** create, restart, confirm the chat card still opens it.
- **Versioning:** update by `id` twice → v1/v2/v3 on disk, switcher works, diff renders.
- **Self-review:** agent creates an HTML artifact, screenshots it, corrects a visual defect in v2.
- **Delegate:** `write_file`/`edit_file` work only when the call passes `needs: ['write']`; otherwise the delegate is read-only. `bash` is refused until `agents.delegator.allowBash` is on.
- **Idempotency:** re-run an unchanged artifact write; `git status` stays clean.
- **Refine:** hand an artifact to a different brand than the one that authored it — v2 lands and renders, the v1↔v2 diff shows the change, cancelling mid-run leaves v1 intact with no partial `vN` and no leftover `.kleron/tmp/` file, and a failing executor says so in the panel.

## Related
- Reuses the multi-instance pattern from `useMediaPanel.ts` and the chat-part pattern from `plan` / `diff-card`.
- Rendering builds on [[multi-panel-design]] (`addInstancePanel`, instance-keyed stores).
