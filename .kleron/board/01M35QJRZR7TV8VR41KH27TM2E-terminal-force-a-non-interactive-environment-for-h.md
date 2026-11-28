---
taskId: 01M35QJRZR7TV8VR41KH27TM2E
title: >-
  terminal: force a non-interactive environment for headless agent command
  spawns
status: done
priority: medium
labels:
  - terminal
  - agents
  - reliability
workstream: WS21
workstreamId: WS21-10
effort: medium
order: 40
created: '2026-09-22T23:35:25.424Z'
updated: '2026-11-27T15:50:42.323Z'
---
**The failure that made an agent look dead for hours.**

Forensic trace from session `47f00c38`: the agent ran `npx tsx -e ...` in a background task. `tsx` was not installed, so npx printed

```text
npm warn exec The following package was not found and will be installed: tsx@4.23.15
```

and blocked on stdin waiting for `Ok to proceed? (y)`. A headless background process has no terminal attached, so the answer never came. The task never completed, no wakeup ever fired, and the agent went silent indefinitely.

## Why the prompt rule is not enough

There is a companion card telling the agent to pass `npx --yes`. That is worth doing, but it is a request, not a guarantee — in the trace above the agent simply didn't. The host is the only place this can be enforced.

## Work

Set a non-interactive environment on headless agent command spawns (not on user-driven terminal tabs):

- `CI=true`
- `npm_config_yes=true`
- `DEBIAN_FRONTEND=noninteractive`

Audit the spawn path so this applies to background/agent-launched commands only. An interactive terminal the user is typing into must keep its current behaviour.

## Explicitly not a permissions change

This is unrelated to Kleron's approval prompts. Those gate a command *before* it runs and stay exactly as they are. This governs what happens to stdin *after* the user has already approved a command and it is executing headlessly. Nothing here lets a command skip approval.

## Test

A spawned agent command that would normally prompt on stdin completes instead of hanging; a user terminal session is unaffected.

## Resolution (2026-11-27)

Landed in `85b20b7d` (PR #104, 0.23.2) as `headlessCommandEnv` in `AntigravityServerManager.ts` (tests in `__tests__/headlessCommandEnv.test.ts`). Deliberate deviation: it sets `npm_config_yes=false` and `DEBIAN_FRONTEND=noninteractive` and leaves `CI` unset, because `CI` changes project tooling. npx now fails fast instead of installing. Closed in the 2026-11-27 ticket hygiene pass.
