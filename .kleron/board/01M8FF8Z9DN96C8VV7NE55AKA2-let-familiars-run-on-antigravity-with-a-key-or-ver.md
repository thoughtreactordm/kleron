---
taskId: 01M8FF8Z9DN96C8VV7NE55AKA2
title: Let Familiars run on Antigravity with a key or Vertex sign-in
status: in-review
priority: medium
labels:
  - antigravity
  - acp
  - familiar
  - permissions
workstream: WS40
workstreamId: WS40-10
dependsOn:
  - 01M8FF8Q0RCTEHFZWSERK7VFCP
order: 7
created: '2026-11-27T21:41:09.034Z'
updated: '2026-11-27T22:55:00.561Z'
---
## Why

D22 in spec-familiar keeps Antigravity out of `TOOL_GATE_BRANDS` (`src/shared/permissions.ts`) because nothing held its writes. The WS40-8 spike found a hook `deny` that holds in `default`, `accept-edits`, and under `--dangerously-skip-permissions`, so D22 no longer has to stand for agy. Every spike run used the Google sign-in, though, and Familiars must not run on a subscription: its terms don't allow unattended work.

## What

- **Key re-run first:** rerun `hook-deny` and `gate-skip-deny` from `scripts/spike-agy-acp-probe.mjs` with `--auth=apikey` (and on Vertex if available), and add the result to wiki `spike-agy-acp-probe`. If hooks behave differently on a key, stop and report.
- Add `antigravity` to `TOOL_GATE_BRANDS` for key or Vertex sign-ins only. Refuse the squad launch when `session/new` returns `_meta.antigravity.tier`, which means a subscription.
- Wire the run's `ToolGate` through the agy hook from the codec card. Answer **only `allow` or `deny` + `reason`**: never `force_ask`, because a rejected permission request ends the turn silently and `accept-edits` ignores `force_ask` anyway. With a deny, the model keeps going and sees why, which fits the existing deny → approval → resume flow (WS31-11).
- Update D22 and the Tier decisions in spec-familiar.

## Done when

- A Familiar job on an API key runs on agy and its out-of-policy writes are denied and filed as approvals.
- A Familiar launch on a subscription sign-in is refused, with a message that says why.

## Blocked (2026-11-27)

Waiting on a Gemini API key for the first step. There's none in the environment, and the user chose not to supply one for now. Vertex isn't available, so the re-run will cover the key only and the wiki will say Vertex wasn't probed. Nothing else has started: `TOOL_GATE_BRANDS`, D22 and the gate wiring stay as they are until the key re-run shows hooks behave the same on a key.

To unblock, export `GEMINI_API_KEY` and run:

```
node scripts/spike-agy-acp-probe.mjs --auth=apikey hook-deny gate-skip-deny
```

Then pick the card back up.

## Unblocked and built (2026-11-27)

The key re-run behaved the same as the Google sign-in runs (wiki `spike-agy-acp-probe`, WS40-10 section). Vertex wasn't probed. Built on `ws40/agy-familiar-gate`.

**Verified live** (`.claude/ws40-live/agyFamiliar.live.ts`, agy 1.5.18). These runs used the squad's real hard lines on a throwaway `vivi/*` worktree:

- **Key:** the gated session started. agy's hook allowed creating `new.txt`, and `echo shell-ok` ran. It denied the edit to `.kleron/squad.json` ("…holds Kleron and its Familiars…") and `git push origin HEAD:main` ("a Familiar only pushes its own vivi/* branches, never main"). The model quoted both reasons, the protected file stayed untouched, and `.agents/` was removed afterwards.
- **Google subscription:** refused before agy spawned, with the message saying why.

**Not yet seen in the app:** a squad job's deny being filed as an approval through `kleron_squad_ask`. That step goes through the same gate for every brand, but this harness doesn't attach Kleron's MCP tools.

"Tier decisions" doesn't exist in spec-familiar. I updated D22, the §5.7 brand table, the §14.1 launch-brands note, and spec-familiar-squad instead.
