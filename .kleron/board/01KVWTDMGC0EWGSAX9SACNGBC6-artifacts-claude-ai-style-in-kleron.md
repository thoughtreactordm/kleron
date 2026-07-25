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
updated: '2026-07-25T21:31:11.819Z'
---
**Superseded — promoted to workstream WS14 "Artifacts" (11 cards).**

Replicate claude.ai's **Artifacts** — self-contained agent output (HTML/SVG/Markdown/Mermaid) surfaced in a dedicated panel and referenced inline in chat.

This suggestion has been specced and broken out. Full resolved spec: [[spec-artifacts]]. Implementation lives in **WS14-1 … WS14-11**.

**What changed during speccing:**
- The draft's "Route B" (parser sentinel) was deferred as hypothetical — it turned out to already exist as shipped generic infrastructure (`markerGrammar.ts` + `markerFallbackParser.ts`), so Routes A and B merged into one card (WS14-2) and **all runnable brands get artifacts on day one**, not just Claude.
- Storage resolved to git-tracked versioned files under `.kleron/artifacts/`, not in-memory blobs.
- Rendering resolved to a partition-isolated `WebContentsView` over a privileged `kleron-artifact://` scheme with a CDN network allowlist — which unlocks agent self-review (WS14-9).
- `react` content type and generative-media artifacts were **cut**.

No further work tracked here — this card can be closed.
