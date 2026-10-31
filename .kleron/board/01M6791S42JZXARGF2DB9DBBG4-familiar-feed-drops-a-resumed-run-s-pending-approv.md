---
taskId: 01M6791S42JZXARGF2DB9DBBG4
title: >-
  Familiar feed drops a resumed run's pending approvals, and gated runs' Kleron
  tools wait on a hidden permission card
status: done
priority: high
labels:
  - familiar
  - feed
  - approvals
  - bug
workstream: WS31
workstreamId: WS31-85
order: 0
created: '2026-10-30T20:47:02.782Z'
updated: '2026-10-30T21:16:02.960Z'
---
Two bugs that compounded on 2026-10-30. Diagnosed and fixed from an interactive Claude Code session, after Vivi couldn't file this card itself (bug 2).

## Bug 1: a resumed run's pending approvals vanish from the feed

**Symptom:** WS31-63's run card (`01M6769SEPEKWQ4NKBJZKRAVFB`) said "Waiting for your approval" and the Inbox tab badge said 2, but the feed showed no Allow/Deny anywhere. The push (`01M6769028438DQMVSGYG4DG6M`) and the PR (`01M67693357KFQA7BB5MY1X5P6`) were blocked.

**Root cause:**
- `RunEngine.resume` calls `store.moveApprovals(prior, run)`. That re-points the `approvals` rows to the resume run but not their `familiar_cards` action cards. `upsertCard` never re-points a non-request card, and it returns early when the words are unchanged.
- In `FamiliarInbox.vue`, the action cards nested under the old run's card. f1be5986 folds a resumed run's card into `earlier` of the run that took it over, and `earlier` is a plain card list. The nested approvals were never emitted.
- Replaying the feed on the real DB: 20 approvals had nowhere to render, including both WS31-63 asks. The rest were decided approvals missing from "Tell me more". After the fix: 0.

**Fix (e8489de3):**
- `moveApprovals` re-points the approvals' action cards too.
- The feed nests an approval under the latest run of its run's resume chain. This also repairs the 5 cards already stored with a stale run id, so no migration is needed.
- Test: `cards.test.ts` › "moves a pending approval's card with it to the run that resumes its run". It fails without the fix.

## Bug 2: a gated run's self-gating Kleron tools wait on a card nobody can see

**Symptom:** Vivi tried `kleron_kanban_create_card` 4 times across 3 turns plus a dedicated run. Each attempt returned "Still waiting on the user — the card is on screen…". Vivi told the owner a prompt was open, but nothing was visible.

**Root cause:**
- The card create/update/move/delete/assign, wiki create/update, workstream create/update, artifact creation and other tools call `gateOr` → `ctx.requestDecision`. For every MCP binding, that emits a permission card to the session's conversation. A Familiar run's conversation is `exec-local-agent:<runId>:…`, which nothing renders.
- The MCP call detaches after the ack window. On http-agentic it blocks for the full interaction timeout.
- Familiar's policy had already allowed each call (`pm-write`, allow-report). The CLI permission gate answered `allow` immediately.
- Present since Familiar shipped: no Familiar run or supervisor turn could ever create a card through MCP.

**Fix (ffb63ecd):**
- New shared `gatedRunDecision()` in `requestKleronDecision.ts`. A binding with a `toolProfile` (always a gated Familiar run, `RunEngine.ts` sets `toolGate` and `toolProfile` together) and an http-agentic session with a `toolGate` answer the tool's own ask with allow.
- This matches the existing rule: core tools skip the card for gated runs, and `LocalAgentExecutor` kills a run whose pre-tool hook fails open (gate-breach). Grants still work because only the run's policy decides. Chats still get the card.
- Test: `kleronMcpService.gatedDecision.test.ts`. The Familiar case hangs and times out without the fix.

## Findings, not bugs
- **The "~25 stale waiting-approval runs" Vivi reported:** all 27 are `resolution: resumed`. A resumed run keeps its stopped state for its history, by design. None is waiting on the owner.
- **Run `01M6781DS0S7Z4MF89NNHGAVD5` reported done but created nothing.** The detach reply isn't an error, so the run counted itself finished, and Vivi reported the card as filed. Bug 2's fix removes the trigger. A run that ends on a detach reply still has no "you didn't finish" signal, which may be worth a follow-up.

## Done when
- [ ] Both WS31-63 approvals show in the feed under the run card with working Allow/Deny.
- [ ] Vivi can create a card from a Tell Familiar… turn without any prompt.
- [x] Lint and typecheck pass; 2,064 tests pass across services, http-agentic, familiar and kleron-tools.

## Follow-ups to consider
- A run card that says "Waiting for your approval" has no buttons of its own. Allow/Deny, or a jump link to them, on the card would make a regression like bug 1 visible at once.
- Policy classed a `mkdir -p` + `cp` into `/tmp/kleron-familiar-kleron/<run>` as `merge` (approval `01M674T5VHFZHDA9M8T19C49FX`). Check that f1be5986's scratch-folder rule covers the path the run actually used.
