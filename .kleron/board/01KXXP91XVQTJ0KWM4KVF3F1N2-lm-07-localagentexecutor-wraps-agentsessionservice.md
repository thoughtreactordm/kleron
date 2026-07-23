---
taskId: 01KXXP91XVQTJ0KWM4KVF3F1N2
title: LM-07 · LocalAgentExecutor (wraps AgentSessionService)
status: in-progress
priority: medium
labels:
  - executors
  - main
workstream: WS13
workstreamId: WS13-8
dependsOn:
  - 01KXXP8C7CK2YASGZWCZ5CN9XK
effort: medium
order: 7
created: '2026-07-19T17:20:13.754Z'
updated: '2026-07-23T22:41:13.566Z'
---
**Phase 2 — Executors (main).**

**Intent:** Run a Task node on a local CLI/in-process agent brand.

**Touch:** `src/main/services/loop/executors/LocalAgentExecutor.ts` implementing `Executor`.

**Reuse:** `AgentSessionService.implFor(brand)` → `start`/`sendUser`/`interrupt`/`stop` (claude/codex/cursor local CLI + http-agentic in-process). Dispatch resolves synchronously; stream output into an `IterationRecord`.

**AC:** a Task node executes a prompt on a chosen local brand and produces a populated `IterationRecord`; `cancel` interrupts it.
