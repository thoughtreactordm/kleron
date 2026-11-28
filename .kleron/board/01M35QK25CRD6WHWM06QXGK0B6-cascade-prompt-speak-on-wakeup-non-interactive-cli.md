---
taskId: 01M35QK25CRD6WHWM06QXGK0B6
title: >-
  cascade prompt: speak on wakeup, non-interactive CLI, stop redundant task
  polling
status: done
priority: medium
labels:
  - antigravity
  - prompt
  - agents
workstream: WS21
workstreamId: WS21-11
effort: low
order: 41
created: '2026-09-22T23:35:34.821Z'
updated: '2026-11-27T15:50:43.423Z'
---
Behavioural steering in `src/main/adapters/antigravity/cascadeSystemPrompt.ts` (and the CLI guidance in `AGENTS.md`). Three rules, all drawn from the session `47f00c38` trace.

## 1. Speak before the next leg

When resuming from a completed background task or timer *after having told the user you would report back*, output a user-facing status message before making further tool calls.

In the trace the agent woke on a passing test run and immediately dispatched another command without a word. That command failed, the retry hung, and the user saw nothing at all — a single silent failure made a working agent look dead.

## 2. Non-interactive CLI

Always pass non-interactive flags: `npx --yes` / `npx -y`, `npm --yes`. Never run a command that can block on an stdin prompt.

Pair this with the host-level enforcement card — the prompt asks, the host guarantees. Ship both; neither is sufficient alone.

## 3. Don't poll what already wakes you

Kleron has native reactive wakeups: when a background task or subagent completes, the result is posted into the trajectory and the agent resumes automatically.

In the trace the agent called `manage_task(status)` twice and then set a `schedule(DurationSeconds: 5)` fallback timer against a task that was about to notify it anyway. Reserve `schedule` for genuine delayed actions, not for polling.

## Note

Prompt changes are cheap to write and hard to verify. Treat this as best-effort steering, not a fix — the two protocol cards and the host-level non-interactive card are what actually make the system correct.

## Resolution (2026-11-27)

Landed in `85b20b7d` (PR #104, 0.23.2) as `CASCADE_WORKING_RULES` in `cascadeSystemPrompt.ts`: speak on wake-up, no stdin-blocking commands, no polling or `schedule` for tasks that wake the agent. Closed in the 2026-11-27 ticket hygiene pass.
