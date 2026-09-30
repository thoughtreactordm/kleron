---
title: 'Spec: Chat stream resilience'
created: '2026-09-30T20:39:08.776Z'
updated: '2026-09-30T20:39:08.776Z'
---
# Spec: Chat stream resilience

Follow-up to the 2026-09-30 `oscine-web` session (conversation `bd334219…`, Claude session `267cd472…`), where the chat went silent four times after the agent read a PNG, and the replies that followed were stored as `Agent completed with no text output.`

## 1. Root cause (fixed)

**Where:** `AgentParser.feed` in `src/main/services/StreamParserService.ts`, the brace-counting framer used for every Claude stream session.

1. Claude emits a Read of an image as **one** `user` line that carries the base64 **twice**: once in the `tool_result` image block and once in `tool_use_result.file.base64`. A 250 KB PNG comes out as a 1,011,742-char line (measured with CLI 2.1.283).
2. The framer capped one object at `MAX_JSON_BUFFER = 512 KB`. Past that it reset `braceDepth` to 0 *in the middle of the object*.
3. The rest of that line then drove `braceDepth` negative (-3 for a single image, -5 for two in parallel), because a `}` at depth 0 was still decremented. Quote tracking only ran at depth > 0, so from then on braces *inside* strings also moved the counter.
4. With a negative depth, no later object closes at 0. Every following event was dropped for the life of the process: tool results, text, tool calls, `control_request`s, and `result`.

**Why the ~71 KB / ~263 KB threshold:** base64 × 2 plus envelope must exceed 512 KB. A 71 KB image makes a ~150 KB line (fine). A 263 KB image makes a line over 512 KB (breaks).

**Why permission prompts seemed to survive:** they don't go through a separate path. The `control_request` goes through the same parser and was dropped too. In stalls 1–3, the CLI sat waiting on a permission Kleron never showed (e.g. Bash at 19:04:11, rejected 19:06:53 at the exact moment the user's next message interrupted the turn). Occasionally a prompt got through by chance: braces inside command strings (e.g. `sharp(...).extract({...})`) shifted the drifted counter back into line. That is how a bare prompt could appear with none of the context around it.

**Why the next reply was lost too:** a new user message goes to the *same* process, whose parser is still desynced, so that turn is also recorded with no parts. The session is only fixed when it gets restarted.

**Proof:** the real session transcript, converted to stream-json and replayed through the old parser, emits nothing from the first image to the next restart. The fixed parser emits every event. A live `claude --input-format stream-json` run (Read of a 250 KB PNG → permission-gated Bash → second turn) hangs forever on the old parser and completes on the new one.

### Fix

- **Pipe transports (`stream-session`: ClaudeStreamSession, perTurnCliSession)** now use exact NDJSON line framing (`feedLines`). One line is one event, so a bad line cannot affect the next one. The per-event cap is 64 MB; a line over the cap is discarded up to its newline, and a warning is shown.
- **PTY transport** keeps the brace framer. A stray `}` at depth 0 is now ignored (depth can't go negative), the cap is 64 MB, and overflow emits a warning instead of resetting silently.
- **Unreadable or unprocessable event:** logged, and a new non-fatal `agent:warning` event is rendered as an error card. The turn keeps streaming. `processStreamObject` exceptions are caught per event.
- **Image tool results** become a one-line summary, e.g. `Image: 2560×1640 PNG, 244 KB (sent to the model at 2000×1281)`. The base64 never leaves the parser. It already never reached IPC events or SQLite: `extractTextContent` dropped non-text blocks. Only the raw `terminal:data` mirror still carries it.
- **History rebuild:** `agentContentForHistory` (`utils/conversationHistory.ts`) replaces Kleron's own placeholders so they are never replayed to the model as its words. `[output lost by client: Kleron did not capture this reply]` and `[tool calls only, no text reply]` are used in both `<conversation_history>` builders.
- **Tests:** `StreamParserService.largeEvent.test.ts` (5 MB event → permission, text, and the next turn all emitted; chunk-boundary independence; bad line → warning then recovery; finalize flush; PTY cases), plus renderer tests for `agent:warning` and history marking.

## 2. Recovering lost output (spec, not built)

**Detection.** A completed agent message is a *gap* when either:
- it has zero parts (content is `NO_OUTPUT_PLACEHOLDER`), or
- it has a `tool-use` part with no `tool-result` for the same `callId`, and the turn ended without an interrupt.

**Source of truth.** The Claude Code transcript lives at `~/.claude/projects/<cwd with "/" and " " → "-">/<claudeSessionId>.jsonl`. The conversation already stores `claudeSessionId` and `cwd`.

**Reconcile** (main process, on turn end and on conversation hydrate, Claude brand only):
1. Read transcript entries whose `timestamp` falls within the message's time window (from its `timestamp` to the next user message).
2. Map `assistant` text → `text` parts, `tool_use` → `tool-use`, `user` `tool_result` → `tool-result` (images via `describeImageResult`). Skip `isMeta` / `isSynthetic` user entries and `[Request interrupted…]` markers; the latter become an interrupt marker (see §3).
3. Merge by `callId` / order, and write the parts back with `recovered: true` in the part's JSON `data`. Rebuild `content` with `buildFlatContent`.

**Data model.** No schema change: `message_parts.data` is JSON, and `recovered` is an optional field. Existing placeholder rows remain readable. They are either backfilled lazily on open, or marked by `agentContentForHistory` when replayed.

**UI.** Recovered parts render normally, with a subtle `Recovered from the Claude Code transcript` footnote on the bubble.

## 3. Chat UX for these edge cases

| State | Trigger | UI copy | Threshold |
|---|---|---|---|
| Working | turn live, last event < 5 s ago | existing generating indicator | n/a |
| Tool running | `tool-use` without `tool-result` | `Running Bash · 1m 12s` on the tool card | show timer after 3 s |
| Waiting for tokens | last event > 5 s ago, no open tool | `Waiting for the model… 14s` | 5 s |
| Waiting on you | pending permission | prompt card, pinned under the latest text | immediate |
| Display fell behind | stdout bytes arrived but no events emitted for 10 s, **or** a warning fired this turn | `The chat display fell behind. Recovering from the transcript…`, then backfill (§2) | 10 s |
| Interrupted | user Stop / reject + `[Request interrupted…]` | `Interrupted: you rejected Bash` inline marker | immediate |

**Stream-health watchdog.** ClaudeStreamSession already counts stdout per chunk; the parser counts emitted events. A main-side `stream:health` signal fires when bytes keep arriving while events stay at zero for 10 s. After the §1 fix this should never happen, so it is a tripwire for future CLI format changes, not a routine state.

**Permission prompts with context.** The card shows the tool's `description` (already in `permission.description` / `toolInput.description`) and quotes the latest text part of the live bubble ("Agent said: …"), so a prompt never arrives without context.

**Long-running / background tools.** An elapsed timer on the open tool card. For `run_in_background` tasks, reuse `BackgroundTask.outputFile` to tail the last ~5 lines on expand.

**Images in tool results.** Now: the summary line (built). Next: a lazy thumbnail read from the Read's `file_path` on disk, when present and unchanged. Nothing is stored in SQLite.

**Interrupts.** After a reject or interrupt, the next reply renders normally (guaranteed by the §1 fix; covered by the live repro). Add the inline marker from the table.

## 4. Ranked UX items

| # | Item | Value | Effort | Status |
|---|---|---|---|---|
| 1 | Stream never goes silent after a large event | critical | S | **Built** |
| 2 | Visible warning when an event is dropped; turn keeps going | high | S | **Built** |
| 3 | Placeholder not replayed to the model as its words | high | S | **Built** |
| 4 | Image summary in tool results | medium | S | **Built** (thumbnail: not built) |
| 5 | Permission prompt shows latest agent text + tool description | high | S–M | Not built |
| 6 | Elapsed timer on running tools / "waiting for tokens" | high | M | Not built |
| 7 | Preview tools target the active repo (§5) | high | M | Not built |
| 8 | Interrupt marker in the timeline | medium | S–M | Not built |
| 9 | Transcript backfill for gaps (§2) | medium (low after #1) | L | Not built |
| 10 | Stream-health watchdog | low after #1 (tripwire) | M | Not built |
| 11 | Background task output tail | medium | M | Not built |

## 5. Preview targets the wrong root (spec only)

**Cause.** The Preview **panel** follows the active repo (`preview.defaultCwd` + `usePreviewRoot`), but the agent tools don't. `kleron_preview_start` / `_status` / `previewSessionsForProject` in `src/main/kleron-tools/preview.ts` resolve with `getCurrentProjectPath()`, which is the PM root. In a two-root workspace (`oscine` PM root on :5173, `oscine-web` active repo on :4321), the agent attached to the Electron dev server and fell back to slow, silent headless screenshots. Those produced the large image reads above.

**Spec.**
- Resolve the tool's root with the same resolver as the panel: the conversation's pinned cwd (WS19-14), else the active repo, else the PM root.
- Add an optional `root` input (a workspace folder name) to `kleron_preview_start` / `_status`, and return every root's session in `_status`, so the agent can choose.
- Report the chosen root and URL in the result (`{ root: "oscine-web", url: "http://localhost:4321" }`) so a mismatch is visible to the agent.
