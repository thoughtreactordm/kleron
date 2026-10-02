---
taskId: 01M3HZE76TWMAZ5EP1R0F18WPA
title: >-
  Agent worktree created in the wrong repo folder; diff card fails with "bad
  object"
status: done
priority: high
labels:
  - bug
  - git
  - worktree
  - production-only
triageKind: bug
order: 0
created: '2026-09-27T17:43:37.946Z'
updated: '2026-09-27T21:49:52.808Z'
---
Found in prod-build QA (B0 main 0.23.2, 2026-09-27). Diagnostics: `%APPDATA%/Kleron/logs/diagnostics.jsonl`; the findings were checked against the log by a second model. (It was requested as gemini-3.8-high, but the log shows Antigravity fell back to `gemini-3.8-flash-high`.)

### Symptoms
In S3, with FAFO off, an agent turn wrote `notes.txt` into a worktree under the **kleron** repo (`kleron/.claude/worktrees/wt-1790529329521-e35b24a`). The workspace was **scratch-repo**. The diff card then failed to render.

### Evidence
- The worktree's `.git` file says `gitdir: C:/Temp/kleron-qa/scratch-repo/.git/worktrees/wt-1790529329521-e35b24a`. So it is registered in scratch-repo's git, but the folder was created inside the kleron repo.
- `e35b24a9cdd3…` is scratch-repo's HEAD. `git cat-file -t e35b24a…` fails in the kleron repo.
- `17:17:19.545Z` and `17:17:29.381Z` main error: `Error occurred in handler for 'git:diffPatch': GitError: fatal: bad object e35b24a9cdd30e7269320bfc06107ea1b768f44c` (`git diff --stat=4096 e35b24a…`), with matching `[diff-card] failed to capture diff` warnings. Conversation `b7f88b3f`.

### Log evidence, re-verified (full B0 log, 2026-09-27 19:15Z)
Counted directly against the whole log, not a model summary:
- `bad object e35b24a…` appears **4 times**: 2 `git:diffPatch` errors (main) and 2 `[diff-card] failed to capture diff` warnings (renderer). All are in process 46020 (17:13:37Z to 17:22:48Z), starting at `17:17:19Z`. There are no other `git:diffPatch` failures in the log. The same process later hit the layout-preset crash (01M3HZE76S…, 17:20Z).
- Every chat session in the run started with `setPermissionMode acceptEdits` (6 of 6). The worktree path was therefore taken without any permission prompt, which is why S3 never showed one.
- The same S3 run also hit the chat-db bug (01M3HZE76W…), on the other conversation (`56a86056`; the diff failures are on `b7f88b3f`). Keep it in mind as a possible shared cause: project or DB state resolved from the wrong root. Unconfirmed.

### Did not reproduce on a fresh profile (2026-09-27 20:11Z)
S3 was re-run on B0 with its own net-new profile (`C:\temp\kleron-qa-profiles\b0-main`, launched with `--user-data-dir`; permission mode `default`). The worktree was created in the right place: `C:\Temp\kleron-qa\scratch-repo\.claude\worktrees\wt-1790539855780-e35b24a\notes.txt`. The permission card showed and Allow worked. The failing run used the shared `%APPDATA%\Kleron` profile, which had previously opened other projects (including the kleron repo). That points at stale project or workspace state from the profile (last-opened workspace, a cached project root) rather than the worktree code on a clean start. The stale-project repro below is now the lead.

### Reproduced on B1, fixed on B2: PR 111's workspace-mirror fix (2026-09-27)
Test P2: open scratch-repo, **File > Close Project**, open other-repo, start a new Claude chat.
- **B1** (`0-24-0-integration` alpha2, no fix): the chat's worktree was `C:\Temp\kleron-qa\scratch-repo\.claude\worktrees\wt-1790541800600-b741de3`. It sits in the **previous** project's folder but is based on other-repo's HEAD (`b741de3`) and registered in other-repo's git. This is the same split as the original B0 case.
- **B2** (B1 + PR 111, `c741c84a`): the worktree was `C:\Temp\kleron-qa\other-repo\.claude\worktrees\wt-1790544111656-a69862b`. It is under other-repo, based on other-repo's HEAD, and registered there. Checked on disk with FAFO on and off.

Likely cause (inferred from the B1/B2 difference, not traced in code): the worktree folder comes from the renderer's workspace mirror, which went stale after a project switch. PR 111's `eda1e2ac` (`fix(workspace): re-sync the workspace mirror when a project opens or closes`) is the only change between B1 and B2 in that area, and B2 no longer reproduces it. Close this card when PR 111 merges, after checking the worktree path code reads that mirror. The diff-card acceptance items below are separate hardening and were not re-tested.

Side note: the chat shows these paths as `other-repo.claude\worktrees`, without the backslash. The folder on disk is correct; markdown rendering drops the `\` before `.`.

### Suspected cause
The worktree base SHA and `git worktree add` come from the active repo (scratch-repo), but the target directory is built from a different root: the app or install repo, or a stale previously opened project. Separately, `git:diffPatch` runs in a cwd that isn't the worktree, or isn't the repo that owns the base SHA.

### Repro
1. Open workspace A (a small scratch repo) in a packaged build that was launched from, or had previously opened, repo B.
2. Start a chat with FAFO off and ask the agent to create a file.
3. Check where the worktree folder was created and whether the diff card renders.

### Acceptance
- [x] Agent worktrees are created under the active repo's `.claude/worktrees`. (B2, via `eda1e2ac`; merged in #111, 2026-09-27)
- Moved to follow-up card `01M3JDGRT6Z3PYWZEY1VM70WBC`: `git:diffPatch` runs with cwd set to the conversation's worktree, and the diff card shows a readable error when the base SHA is missing.
