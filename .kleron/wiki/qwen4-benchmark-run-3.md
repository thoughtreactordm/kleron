---
title: Qwen4 Delegation Benchmark — Run 3 (Playbook v3 → v4 Full Validation)
created: '2026-12-17T18:07:24.776Z'
updated: '2026-12-17T18:07:24.776Z'
---
# Qwen4 Delegation Benchmark — Run 3 (Playbook v3 → v4 Full Validation)

**Date:** 2026-12-17
**Steering model:** Gemini 4 Neon (High)
**Local delegate:** `ollama:qwen4:35b-a3b-q4_K_M` (sequential, constant `numCtx: 32768`)
**Playbook version:** v3 + Run 2b refinements → promoted to **v4**
**PR:** https://github.com/thoughtreactordm/kleron/pull/54 (`fix/chat-task-attribution-and-tool-cards` → `0-29-2/integration` @ `494beec5` / `0.29.2-beta.2`)

## Scope & Outcome
- **Cards completed (3 / 3 moved to `in-review`):**
  1. `01MA149AHRJ7VGQE098N01ZFCP` (`1483177b`) — Background-task completion attribution, cross-round/cross-turn `Running` pill reconciliation, tail-preserving `clipToolResult`, failure-tail preview in `ToolResultBody.vue`, plus greenfield `BackgroundTaskAttribution.dom.test.ts` (5 tests).
  2. `WS21-22` (`01M3D2A3MJHCKYKRK4JQGS64WG`, `2d85fac8`) — Declined edit diff cards (`Rejected` badge, muted styling, no `+N −M` or `Diff` button), `"Waiting for your approval…"` busy status, plus greenfield `RejectedEditDiff.dom.test.ts` (5 tests).
  3. `WS21-20` (`01M3BDW2S9GTSD2G5SVE8XB3R0`, `6d0843b6`) — Emit and render queued delegate jobs as `Queued` rows across `DelegateJobService`, `backgroundTasks`, `useSubagentStatus`, `subagentTabs`, `ChatWaitingBar`, and `ChatSubagentCard`, plus **2 greenfield suites** (`DelegateJobService.queued.test.ts` 3 tests + `QueuedDelegateRow.dom.test.ts` 4 tests).
  4. Review polish (`1e1652b2`) — Adopted 3 findings from Qwen4 adversarial reviews (`dlg-dg33-2`, `dlg-dg33-3`): curly apostrophe + colon exit-code regex, deterministic `queuePosition` tab sort, and `'Queued'` instead of elapsed timer on non-subagent waiting-bar rows.
- **Verification Gates:** **14 / 14** Vitest files (**212 / 212** tests passed), ESLint 0 errors, Prettier clean, `audit:colours`, `audit:typography`, `audit:cycles`, and full `npm run typecheck` passed; cross-platform path-separator audit clean. *(Docker `kleron-linux-rig:latest` run skipped because Docker Desktop daemon was not running post-reboot.)*

## Steering Quota Delta (Google Plan Meter)
| Meter | Start (01:09) | Morning Checkpoint (08:22) | Delta | Notes |
|---|---:|---:|---:|---|
| Weekly (7-day) | 57% | 62% | **+5%** | Includes separate `0.29.2-beta.2` merge & NSIS installer build session |
| Session (5-hour) | 80% | 6% *(new 5h window)* | — | 5h window reset overnight |

## Four-Column Comparison (+ `windows-hide` Cross-Check)

| Metric | Run 1 (v2, 49 jobs) | Run 2 (v3 prod, 15 jobs) | Run 2b (v3 build/infra, 8 jobs) | Run 3 (v3 full, 38 jobs) | `windows-hide` (v4 sweep, 14 write jobs) |
|---|---:|---:|---:|---:|---:|
| **Prod patch first-pass** | 76.2% (16/21) | 80.0% (8/10) | 85.7% (6/7) | **89.5%** (17/19) *(100% C2–C3)* | **83.3%** (10/12; 100% on 40-file sweep) |
| **Greenfield test first-pass** | 36.4% (4/11) | — *(0 tests)* | 100% (1/1 append) | **50.0%** all (2/4) / **75.0%** write-first | 0% (1/1 `vi.hoisted` rework) |
| **Rework recovery rate** | 55.6% (5/9) | 100.0% (2/2) | — *(0 reworks)* | **75.0%** (3/4; **100%** on tests) | **100.0%** (4/4) |
| **Neon escalations / lines** | 5 (~51 lines) | 0 (0 lines) | 1 (2 lines) | **1 (1 line)** *(0 lines on tests)* | **0 (0 lines)** across 42 files |
| **`doneReason: "length"` hits** | 4 | 0 | 0 | **1** (`dlg-6jpk-19`, pre-write-first) | **0** |
| **≥ 8-call chatter jobs** | 6 (10-cap) | 0 | 3 / 7 (42.9%) | **3 / 27** *(all in C1; **0 / 16** after anchor+split+write-first)* | **1 / 14** (`dlg-8rik-16` `think: "off"` rework) |
| **Median patch duration** | 31.1s | 9.9s | ~15.9s | **28.3s** *(**22.7s** on C2+C3)* | **9.6s** *(40-file sweep: 7.7–10.0s)* |
| **Median patch calls** | 4.5 | 3.0 | 9.0 *(unsplit)* | **3.0** *(**2.0** on C2+C3)* | **2.5** *(40-file sweep: 2–7)* |
| **Median `genTps`** | 55.3 tok/s | 62.5 tok/s | 60.6 tok/s | **66.5 tok/s** *(patches: **69.3**)* | **64.8 tok/s** |
| **KV cache hit rate** | 74.0% | ~75% | 86.0% | **60.7%** all / **66.2%** multi-call | **85.9%** *(92–96% on sweep)* |

## Run 3 Per-Job Telemetry (38 Jobs — 1,453,031 in / 881,374 cached / 54,010 out)

| Job ID | Card | Kind | `think` | Calls | In Tok (Cached) | Out Tok | Duration | Load | Gen tok/s | Done | Outcome |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| `dlg-6jpk-1` | C1/C2 | Digest (46.1 KB, 4 files) | off | 1 | 13,912 (0) | 1,248 | 53.7s | 14,439ms | 57.6 | stop | Pass (0 tools) |
| `dlg-6jpk-2` | C1/C2 | Digest (35.1 KB, 4 files) | off | 1 | 10,840 (0) | 1,343 | 34.7s | 7ms | 58.5 | stop | Pass (0 tools) |
| `dlg-6jpk-3` | C1/C2 | Digest (51.6 KB, 4 files) | off | 1 | 15,086 (0) | 1,595 | 44.2s | 6ms | 59.0 | stop | Pass (0 tools) |
| `dlg-6jpk-4` | C1 | Digest (48.5 KB, 4 files) | off | 1 | 15,091 (0) | 1,089 | 35.2s | 6ms | 58.6 | stop | Pass (0 tools) |
| `dlg-6jpk-5` | C2 | Digest (46.5 KB, 4 files) | off | 2 | 30,928 (15,290) | 1,412 | 40.1s | 14ms | 61.3 | stop | Pass (1 stray tool call) |
| `dlg-6jpk-6` | C1–C3 | Digest (43.9 KB, 2 files) | off | 3 | 41,671 (27,488) | 1,503 | 38.9s | 22ms | 63.8 | stop | Pass (2 stray tool calls) |
| `dlg-6jpk-7` | C3 | Digest (48.8 KB, 2 files) | off | 1 | 14,342 (0) | 1,346 | 39.9s | 6ms | 56.9 | stop | Pass (0 tools) |
| `dlg-6jpk-8` | C3 | Digest (31.1 KB, 4 files) | off | 1 | 9,752 (0) | 1,364 | 31.1s | 6ms | 63.9 | stop | Pass (0 tools) |
| `dlg-6jpk-9` | C1 | Digest (40.0 KB, 2 files) | off | 1 | 12,692 (0) | 976 | 30.7s | 6ms | 57.2 | stop | Pass (0 tools) |
| `dlg-6jpk-10` | C1 | Patch (`toolResultAttribution.ts` new) | off | 3 | 31,260 (20,877) | 1,223 | 27.9s | 31ms | 65.6 | stop | First-pass |
| `dlg-6jpk-11` | C1 | Patch (`streamEvents.ts` + `chat.ts`) | off | 5 | 65,639 (51,758) | 1,029 | 27.6s | 51ms | 67.7 | stop | First-pass |
| `dlg-6jpk-12` | C1 | Patch (`acp/events.ts`) | off | 3 | 32,307 (21,955) | 1,426 | 30.7s | 26ms | 66.0 | stop | First-pass |
| `dlg-6jpk-13` | C1 | Patch (`streamIngest.ts`) | off | 4 | 55,096 (42,181) | 3,336 | 62.4s | 46ms | 65.5 | stop | Rework (2 unused vars + 1 TS narrow) |
| `dlg-6jpk-14` | C1 | Patch (`useMessageSegments.ts`, unanchored) | off | 10 | 177,306 (150,440) | 1,961 | 59.9s | 93ms | 67.0 | stop | Partial (10-call cap on 970L file) |
| `dlg-6jpk-15` | C1 | Rework (`useMessageSegments.ts`, anchored) | on | 4 | 55,232 (42,144) | 1,941 | 44.3s | 44ms | 60.1 | stop | Rework recovered |
| `dlg-6jpk-16` | C1 | Patch (`ToolResultBody.vue`, `write_file`) | off | 2 | 9,557 (5,434) | 1,587 | 28.3s | 18ms | 64.8 | stop | First-pass |
| `dlg-6jpk-17` | C1 | Patch (`RoundGroupView` + `RoundPart`) | off | 3 | 18,295 (12,531) | 1,076 | 20.6s | 23ms | 70.5 | stop | First-pass |
| `dlg-6jpk-18` | C1 | Patch (`ChatToolCard.vue`, 5 sites unsplit) | off | 8 | 92,122 (80,327) | 1,589 | 35.8s | 86ms | 64.5 | stop | First-pass (8-call chatter) |
| `dlg-6jpk-19` | C1 | Greenfield DOM test (unpreloaded refs) | off | 11 | 280,132 (99,837) | 810 | 173.9s | 138ms | 52.9 | length | Fail (`read_file` loop, 0 files) |
| `dlg-6jpk-20` | C1 | Rework DOM test (`BackgroundTaskAttribution`) | off | 2 | 11,610 (6,567) | 1,917 | 32.0s | 14ms | 70.1 | stop | Rework recovered (5/5 pass) |
| `dlg-gcn1-1` | C1 | Rework (`streamIngest.ts`, lint) | on | 2 | 25,078 (12,661) | 392 | 16.9s | 13ms | 63.5 | stop | Partial (lint 0; 1-line TS → Neon) |
| `dlg-gcn1-2` | C2 | Patch (`liveActivity.ts` + test) | off | 2 | 22,473 (11,430) | 534 | 17.6s | 13ms | 70.1 | stop | First-pass |
| `dlg-gcn1-3` | C2 | Patch (`toolResultAttribution` + `useMessageSegments`) | off | 6 | 91,116 (76,617) | 1,594 | 36.3s | 51ms | 69.3 | stop | First-pass |
| `dlg-gcn1-4` | C2 | Patch (`ChatDiffCard` `<script>` + `MessageParts`) | off | 2 | 18,462 (9,610) | 1,058 | 22.7s | 14ms | 70.4 | stop | First-pass |
| `dlg-gcn1-5` | C2 | Patch (`ChatDiffCard` `<template>` split) | off | 4 | 28,422 (21,933) | 1,929 | 33.2s | 28ms | 70.9 | stop | First-pass |
| `dlg-gcn1-6` | C2 | Greenfield DOM test (`RejectedEditDiff`) | off | 2 | 10,195 (5,630) | 1,506 | 25.1s | 14ms | 71.9 | stop | Rework (`.type` vs `.kind` in 2/5) |
| `dlg-gcn1-7` | C2 | Rework DOM test (`RejectedEditDiff`) | on | 2 | 7,114 (3,774) | 632 | 12.2s | 15ms | 69.5 | stop | Rework recovered (5/5 pass) |
| `dlg-gcn1-8` | C3 | Patch (`streamEvents` + `DelegateJobService`) | off | 3 | 43,890 (29,718) | 1,327 | 31.0s | 24ms | 70.8 | stop | First-pass |
| `dlg-gcn1-9` | C3 | Patch (`backgroundTasks` + `useSubagentStatus`) | off | 2 | 23,989 (12,552) | 1,544 | 31.2s | 13ms | 72.3 | stop | First-pass |
| `dlg-gcn1-10` | C3 | Patch (`subagentTabs` + `ChatWaitingBar`) | off | 2 | 12,477 (6,691) | 1,160 | 21.6s | 14ms | 71.7 | stop | First-pass |
| `dlg-gcn1-11` | C3 | Patch (`ChatSubagentCard.vue`) | off | 2 | 11,289 (5,917) | 778 | 16.2s | 16ms | 68.3 | stop | First-pass |
| `dlg-gcn1-12` | C3 | Greenfield Node test (`DelegateJobService.queued`) | off | 7 | 79,485 (67,544) | 2,603 | 52.4s | 53ms | 68.1 | stop | First-pass (3/3 pass; ran shell) |
| `dlg-gcn1-13` | C3 | Greenfield DOM test (`QueuedDelegateRow`) | off | 2 | 10,992 (6,215) | 1,784 | 29.2s | 15ms | 72.2 | stop | First-pass (4/4 pass) |
| `dlg-dg33-1` | C3 | Patch (`DelegateJobService.test.ts` legacy) | off | 2 | 21,763 (11,197) | 748 | 88.1s | 36,169ms | 67.8 | stop | First-pass (cold post-reboot) |
| `dlg-dg33-2` | C1/C2 | Adversarial review (36.2 KB, 4 files) | on | 1 | 11,406 (0) | 3,186 | 85.1s | 7ms | 45.8 | stop | Pass (0 blocking; 1 polish adopted) |
| `dlg-dg33-3` | C3 | Adversarial review (33.8 KB, 4 files) | on | 1 | 10,593 (0) | 2,249 | 61.0s | 7ms | 47.3 | stop | Pass (0 blocking; 2 polish adopted) |
| `dlg-dg33-4` | Polish | Patch (`toolResultAttribution` + `subagentTabs`) | off | 5 | 22,935 (18,750) | 986 | 20.9s | 30ms | 60.6 | stop | First-pass |
| `dlg-dg33-5` | Polish | Patch (`ChatWaitingBar.vue`) | off | 2 | 8,482 (4,306) | 229 | 7.6s | 13ms | 61.9 | stop | First-pass |

## Key Findings Promoted to Playbook v4
1. **Write-first greenfield test rule + `vi.hoisted(...)`:** Preload `mount.ts` (or a small sibling mock test), quote exact imports/props, forbid `read_file`/`grep`/`list_dir`, and require `write_file` on Turn 1. Cut greenfield DOM test authoring from 11 calls / 280K in / fail (`dlg-6jpk-19`) to **2 calls / 11K in / 25–32s** (`dlg-6jpk-20`, `dlg-gcn1-6`, `dlg-gcn1-13`) with **0 Neon escalations**.
2. **Semantic vs. mechanical write caps:** Keep a **1–2 file hard cap** + **exact target anchors (> 400L files)** + **Vue SFC split (> 3 sites)** + **`write_file` on ≤ 250L files** for semantic edits (eliminated 100% of ≥ 8-call chatter across Cards 2–3: 0/16 jobs, median 2.0 calls). Allow **5–6 unpreloaded files per batch** for mechanical 1-hunk sweeps (`windows-hide`: 40 files in 7 batches, 8–10s each, deferring gates to end of sweep).
3. **Mandatory `think: "on"` on TS/logic reworks:** Confirmed by `windows-hide` `dlg-8rik-16` hitting 11 calls with `think: "off"` on a 75-line file vs. 2–4 calls with `think: "on"` in Run 3.
4. **Closed multi-file code digests (31–52 KB, 2–4 files):** 7/9 ran in 1 call / 0 tools / 0 XML tags; 2/9 leaked 1–2 stray tool calls when touching un-preloaded imports.
5. **Platform leverage follow-up:** `DelegateJobService.ts:524` already plumbs `toolless?: boolean` and `disallowBash?: boolean` internally — exposing `noTools: true` and opt-in `needs: ['shell']` on the `kleron_delegate` MCP schema eliminates stray digest tools (`dlg-6jpk-5`/`-6`) and runaway shell self-checks (`dlg-gcn1-12`, `dlg-8rik-16`).
