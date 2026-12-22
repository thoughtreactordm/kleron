---
title: 'Spec: Checks Handback'
created: '2026-12-21T22:38:27.163Z'
updated: '2026-12-21T22:38:27.163Z'
---
**Status:** Cut to board · **WS70** (`ws70/integration`, cut from `0-30-0/integration`) · 2026-12-21 · Source list: [[0-30-0-bugs-tweaks-part-2]] · Builds on [[spec-spec-to-ship]] (local CI core)

## Why

An agent moves its card to In Review, Kleron runs the checks, they fail, and the agent sometimes never hears about it. Agents also run the same checks in their own shell first, which costs time and tokens twice.

## How it works today

`kleron_task_in_review` moves the card, starts `verifyFlow.start()` and returns at once, telling the agent to end its turn. A failure moves the card back to In Progress and is sent to the owning chat as a follow-up message. That path works, but these routes drop the result (all confirmed in the code; which one causes most of the reports isn't known):

| Route | What happens |
|---|---|
| **No binding** | A chat that moves an unassigned card with `kleron_kanban_move_card` or `kleron_kanban_update_card` has no owner on record. The user gets a toast; the agent gets nothing. |
| **Cancelled run** | A new run in the same folder cancels the current one, and `settle` returns silently. The card sits in In Review. |
| **Early release** | Any later write to a card in In Review releases the chat's binding, so the next run finds no chat. |
| **Old squad job** | A finished squad job for the card outranks the chat working on it now. |

Two smaller gaps: when checks can't start, only a toast appears, and `kleron_task_status` never mentions checks.

## Decisions

| ID | Decision |
|---|---|
| **C1** | **No MCP events.** Results travel by tool result or by follow-up message. Both already work with every brand we run, and neither depends on a CLI acting on server notifications. |
| **C2** | **Fix all four routes**, and tell the owning chat when checks couldn't start. |
| **C3** | **Fast results come back in the same call.** `kleron_task_in_review` waits for the run, up to 45 seconds from the start of the call. Time spent waiting for the user's approval counts, because some CLIs drop a call after about 60 seconds. If less than a few seconds remain, don't wait. |
| **C4** | **Slow results arrive as the follow-up message**, as today. The tool says so and tells the agent to end its turn. No polling loop: each poll costs a model call. |
| **C5** | **Exactly one delivery.** A result returned by the tool is not also sent as a message. If the call was dropped before the result was handed over, the message goes out. |
| **C6** | **`kleron_task_status` includes the card's latest run**: status, per-check results, and the digest on a failure. This is the safety net for anything missed. |
| **C7** | **Block configured checks in the agent's shell**, only in chats bound to a card, only when the project has checks. |

## Fixes for the four routes (C2)

- **No binding:** pass the calling conversation to `start()` as the fallback owner when a tool moves the card. This routes the result; it does not assign the card.
- **Cancelled run:** card runs wait for the folder instead of cancelling each other. A run the user cancels stays cancelled, and its owner is told. `kleron_run_checks` must not cancel a card's run either: it waits its turn. Update its tool description, which promises the opposite.
- **Early release:** while the project has checks, only a pass releases the binding.
- **Old squad job:** prefer the current chat binding when it isn't the job's own chat.

A closed space still can't receive messages. In that case keep the toast and leave the result on the card, where C6 finds it.

## Blocking checks in the shell (C7)

- **What matches:** a whole command from `.kleron/checks.json`, compared after trimming and collapsing spaces, including each part of a chain such as `npm run lint && npm run typecheck`. Compare the base command too, so `npm run test:run` matches a check that adds reporter flags.
- **What doesn't:** anything that names a file or narrows the run, such as `npx vitest run src/foo.test.ts` or `npm run test:run -- src/foo.test.ts`.
- **The reply** tells the agent to use `kleron_run_checks` for a result now, or `kleron_task_in_review` when the work is done.
- **Fails open:** if the hook can't tell whether a command matches, or Kleron doesn't answer, the command runs. This is a cost guard, not a security boundary.
- **Setting:** `kanban.blockShellChecks`, boolean, default on, on the Kanban settings tab. Tier `'ungated'`, as a sub-setting of `kanban.enabled`.

| Sessions | Where it goes |
|---|---|
| Familiar runs | Add the rule to the existing all-tool gate |
| Antigravity chats | Add it to the existing `PreToolUse` hook |
| Claude, Codex and Cursor chats | Attach a new pre-tool hook. These chats have none today. |
| HTTP providers | In-process, before the shell tool runs |
| Kiro and other ACP brands | Only if the adapter already sees shell calls before they run. Otherwise prompt text only. |

A chat can gain or lose its card mid-session, so the hook asks Kleron at call time instead of fixing the answer at launch. Attaching it must not add a permission prompt or change what a chat is allowed to do.

The same rule should reach the agent as text: add one line to the card lifecycle nudge in `conversation.ts`, so chats that only pinned a card hear it before they try.

## Cards

| Card | Covers | Depends on |
|---|---|---|
| WS70-1 | C2: the four routes and the "couldn't start" message | |
| WS70-2 | C7: the matcher, the setting, the nudge, and the places that already have a hook or gate | |
| WS70-3 | C3–C6: in-call results, single delivery, task status | WS70-1 |
| WS70-4 | C7: the new hook for Claude, Codex and Cursor chats | WS70-2 |

WS69-3 (assign a pinned card on submit) removes the most likely cause of the missing binding. The two are independent and can land in either order.
