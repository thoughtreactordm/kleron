---
taskId: 01KVBXZAD76G1W9X2C23T01P4T
title: In-stream per-edit diff slices (harness-grade streaming diffs)
status: backlog
priority: medium
labels:
  - chat-ux
  - diff
  - kra
  - enhancement
workstream: WS10
workstreamId: WS10-7
dependsOn:
  - 01KVBV0BVMNKRSTPHV3KZ1MG1B
order: 58
created: '2026-06-17T23:16:59.942Z'
updated: '2026-06-17T23:16:59.942Z'
---
## Goal

Render a compact diff **per edit, inline, as the agent works** — the way Claude Code / most harnesses do — in addition to the end-of-turn aggregate diff card. Slices = the agent's step-by-step narrative; the final card = net working-tree truth.

## Why this is small-ish (data is already on the wire)

`session.ts:442` already emits `toolInput` with every `agent:file-edit` event, and that payload is diff-ready for the common case:

- **`edit_file`** → carries `old_string` + `new_string` → a true before/after diff is **free**, no plumbing.
- **`write_file`** → carries `content` only, no "before". Either render as a full-file add, OR add a one-line pre-write `fs.readFile` snapshot in `coreTools.ts` (`writeFile.execute`) to produce a real diff.

Because `StreamParserService` emits the **same `agent:file-edit` event type** for the Claude native path (`:436`/`:456`), the slice-rendering lights up **every brand at once** — cross-brand parity for one renderer feature.

## Scope

1. **Renderer**: when an `agent:file-edit` part arrives mid-stream, render a compact `ChatDiffCard`-style slice (reuse the component) instead of / above the current tool-use chip.
2. **`write_file` before-snapshot** (optional, for true diffs): capture prior file content before overwrite; render as add when the file is new.
3. **Reconciliation framing**: the final git-diff card (now fixed under WS2-14) won't equal the sum of slices when a formatter/hook runs or the agent edits-then-reverts. Label the end-of-turn card as **net/summary** so it doesn't read as a contradictory duplicate. Decide whether to keep both or collapse to slices-only for HTTP-agentic (UX call — most harnesses show only inline slices).

## Acceptance

- Editing via an HTTP-agentic agent shows a per-edit diff slice inline as each edit lands.
- Claude native path shows the same slices (no extra work — same event).
- End-of-turn aggregate card still renders (WS2-14) and is clearly distinguished as net changes.

## Context

Spun out of WS2-11 verification + the WS2-14 diff-card bug fix. WS2-14 fixes the *final* card being silently dead for stream sessions; this card is the streaming-slices enhancement layered on top. Not a blocker — quality-of-life harness parity.
