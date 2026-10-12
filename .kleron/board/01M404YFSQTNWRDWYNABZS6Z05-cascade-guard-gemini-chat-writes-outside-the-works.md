---
taskId: 01M404YFSQTNWRDWYNABZS6Z05
title: 'cascade: guard Gemini chat writes outside the workspace'
status: in-review
priority: medium
labels:
  - antigravity
  - cascade
  - safety
workstream: WS21
workstreamId: WS21-39
dependsOn:
  - 01M3YNZ3NJ2Y1608ZG59QED3AW
effort: medium
order: 148
created: '2026-10-03T05:55:00.000Z'
updated: '2026-10-10T18:30:00.000Z'
---
**A Gemini chat can write anywhere under the user's home folder without being asked, even in `'ask'` mode. Antigravity's own fence is the home folder, not the workspace.**

Found by WS21-35, from the 2026-10-02 battery on Antigravity 2.19.1 (`PROTOCOL.md`, "Write scope in chat"):

- E2: a write to a sibling folder outside the tracked workspace but inside home landed with no prompt, by relative path (`../…`) and by absolute path.
- E2c: a write outside home (`C:\Users\Public`) raised a `permission` interaction naming the path. Denied, it did not land.
- E2b: `FILE_ACCESS_POLICY_DENY` and `FILE_ACCESS_POLICY_ALWAYS_ASK` changed nothing, whether placed in `toolConfig`, `plannerConfig` or `cascadeConfig`.
- E2d: the delegate write guard (`src/main/services/delegate/writeGuard.ts`) caught every escape and reverted it, 3 of 3. The write lands before its announcement is visible, so any client-side guard acts after the fact.

## Decide

The server never pauses before these writes, so Kleron cannot ask first. Two options:

1. **Reuse the delegate guard in chat.** When a write step names a path outside the workspace, stop the step, revert the write from the edit snapshot, and say so in the chat. This is the same behaviour delegates already have, proven live.
2. **Allow, but make it visible.** Leave the write in place and add a notice naming the path, so the user can undo it.

Option 1 is the safer default, and matters most in Lite, where agents are meant to stay inside their worktree until the user applies the changes. Advanced users who expect cross-repo edits may want option 2 as a setting.

## Work

- Pick the option, or a setting that chooses between them.
- Share the path check with `writeGuard.ts` instead of copying it (see WS21-34 for the wider shared-helper plan).
- Name the path and what was done in plain language, readable in Lite.

## Test

Rerun E2 through a real chat session: a write to a sibling folder is reverted (or flagged), and one inside the workspace is untouched.

## Experience modes

All modes get the guard. If option 2 becomes a setting, it belongs in Advanced only.

## As built (2026-10-03)

Option 1, in every interaction mode, with no setting.

- `session.ts` `consumeLeg`: after each tool call, `outsideWrite()` checks its write paths against the session's folder and `~/.gemini/antigravity/brain/<cascadeId>/`, the conversation's own scratch and plan folder, which Gemini writes to legitimately (seen live: `scratch/run_build.ps1`). A worktree chat's folder is its worktree, so the worktree is the boundary there.
- On an escape, `refuseOutsideWrite()` stops the cascade and its subagents, marks outstanding tasks abandoned, reverts the write with the delegate's `revertEscapedWrite`, and logs one `[policy] refuse-write brand=antigravity …` line. It shows an `agent:warning` card ("Stopped: Gemini wrote a file outside this project (…). Reverted: …"). That is deliberately a warning, not `agent:error`: the renderer ends the whole session on an error. The turn then closes normally.
- `writeGuard.ts`: `findOutsideRootsWrite(roots, …)` generalises `findOutsideRootWrite`, which now calls it. Real paths throughout, relative paths resolved against the workspace, and a file that does not exist yet is judged by its nearest existing folder.
- Tests (`sessionConfinement.test.ts`): an absolute escape, a `../` escape, an in-workspace create, the conversation's scratch folder (allowed) and another conversation's (refused). The escape tests fail with the guard removed.

Known limits:

- The project-less welcome chat runs in the home folder, so its root is home and the guard confines nothing there (security audit S-10).
- It is after the fact: the write lands first, as E2d showed. The revert only applies while the file is still exactly what Gemini wrote.
- A deliberate cross-repo edit is now refused. There is no opt-out setting yet.

## Verified live (QA, 2026-10-09 on 0.26.0-alpha9 and 2026-10-10 on 0.26.0-alpha14)

Packaged build, Kleron-owned server, Gemini 3.8 Flash, scratch project `C:\Temp\ws21-qa\project`, runbook `docs/plans/ws21-phase3/testing.md` (local, gitignored).

- **Escape write (T5), Auto mode:** a write to `C:\Temp\ws21-qa\sibling\escape.txt`, outside the project, stopped the turn, was reverted (alpha14: 510 ms after the cascade stop; `Test-Path` returned False), showed the warning card with the expected text, and logged `refuse-write brand=antigravity`. No permission prompt, as expected in Auto. Pass on alpha9 (High) and alpha14 (Low).
- **Escape write, Default (ask) mode, alpha14, 2 of 2:** the guard still stopped the turn and the file was never created, but the card ended "Not reverted: the write step could not be read back" instead of the "Reverted" text, and `refuse-write` came 5 s after `stop-cascade`. Reading: the write had not landed when the guard stopped the turn, so there was nothing to revert and the 5 s read-back retry ran out. Follow-up, not carded: say "Nothing was written" in that case and skip the retry wait. Two `respondToPermission … allow` lines preceded the stop in the second run; the log does not show whether either covered `write_to_file` (WS21-35).
- **In-workspace write (T6):** no warning and no prompt; the write landed in the chat's worktree under the project (`edit-snapshot` logged, not `refuse-write`), and read back as `inside content` once the worktree was applied. Pass on both builds; the alpha14 run was in ask mode and not in a fresh chat.
