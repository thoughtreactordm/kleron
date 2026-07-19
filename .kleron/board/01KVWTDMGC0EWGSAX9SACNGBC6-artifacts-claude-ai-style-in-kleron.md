---
taskId: 01KVWTDMGC0EWGSAX9SACNGBC6
title: Artifacts (claude.ai-style) in Kleron
status: backlog
priority: low
labels:
  - artifacts
  - chat
  - panels
  - mcp
triageKind: suggestion
workstream: WS10
workstreamId: WS10-8
order: 61
created: '2026-06-24T12:42:00.076Z'
updated: '2026-07-09T17:10:44.117Z'
---
Replicate claude.ai's **Artifacts** — self-contained agent output (HTML/SVG/Markdown/Mermaid) surfaced in a dedicated panel and referenced inline in chat.

**Recommended approach:** Route A — a `kleron_create_artifact` MCP tool → `broadcast('kleron:open-artifact')` → new multi-instance `ArtifactPanel.vue` (reuses the MediaPanel pattern), plus an inline chat card (reuses the `plan`/`diff-card` pattern). Route B (parser sentinel) deferred as a non-Claude fallback; `react` content type deferred.

Full spec, file-by-file change map, content-type/sandboxing matrix, and open questions live in the wiki: [[spec-artifacts]]

Status: draft, post-1.0 polish.
