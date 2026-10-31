---
title: 'Spec: Familiar chains (Familiar owns a workstream, serially)'
created: '2026-10-28T12:57:35.749Z'
updated: '2026-10-30T21:57:24.677Z'
---
# Spec: Familiar chains (Familiar owns a workstream, serially)

Workstream: **WS31 Familiar**. Extends [[spec-familiar]]. The chain core is phase **P2.4**: it lands *before* P2.5 ([[spec-familiar-summary]]) so that Familiar can build P2.5 itself. Coordinator turns and the feed and steering hooks follow once WS31-35, 31 and 37 land.
Status: **design scoped 2026-10-28** in a Q&A. Cards cut the same day as WS31-39..49 (§6), all done. **Amended 2026-10-30** (see "Amendments" after §3): episodes, the run window, the restart rule and the chain cap. Since P2.7 a chain's ownership points at a project access and names the directive it works under; read "mandate" below in that light.

## 1. Why

Today you work a phase by assigning each card yourself, in waves. Between waves you merge into the integration branch and pull, because:

- Nothing starts the next card.
- Kanban `dependsOn` is ignored.
- Every run branches from the main checkout's HEAD.

The goal is for Familiar to **own a workstream**. It works the cards in dependency order, one fresh session per card, and comes back with one PR. Tokens go only where judgment is needed. Everything deterministic (ordering, branching, merging, checks) is done by the host for free.

Parallelism is deliberately out of scope. Conflicts between parallel cards, and the tokens burned resolving them, cost more than the wall-clock time saved.

## 2. What exists today

- **One goal run per card**, started only by `RunEngine.assign`. Queued runs start oldest first (`RunEngine.ts`, `pumpOnce`). `dependsOn` is never read.
- **One writer lease and one shared worktree per project**: `.claude/worktrees/familiar` (`worktree.ts`). Card branch: `wt/familiar-<taskid>`.
- **Base** = `recovery.base ?? git.head(projectRoot)` at admission. Setting `recovery.base` when a run is queued is the seam a chain needs.
- **Routing per run** (`runRoute.ts`, WS31-27). Goal runs route as `codegen` with a minimum of `standard`, and high or urgent priority lifts them to `strong`. The card's preferred agent and effort take precedence (`runAgent.ts`).
- **Notes**: `kleron_familiar_remember` writes per-mandate notes, and the 20 newest go into each prompt (`prompt.ts`, `PROMPT_NOTES_MAX`).
- **Re-checks**: queued runs are re-checked on a timer, for example after a new day or a quota window reset (`FamiliarHost.ts`). Caps and the 80% quota reserve already make runs *wait* instead of failing.
- **Brief contributors**: `BriefContributor` (WS31-19) lets other features add sections to the brief.
- **Policy**: `run-checks` and `worktree-write` are auto. `push` and `open-pr` are ask. `card-done` is never.

## 3. Decisions

| # | Decision |
|---|---|
| CH1 | **Familiar owns a workstream, live.** You assign a workstream, optionally filtered by label or phase, to a project mandate. The chain works that workstream's open cards, picks up cards added later, and stops at human-only cards. Ownership persists until you **Release** it. |
| CH2 | **Strictly serial.** One chain step at a time per project, using the existing lease and worktree. No parallel workers. |
| CH3 | **The host decides the order, the model doesn't.** Eligibility and ordering (§4.2) are deterministic and re-evaluated after every step, so new or edited cards are seen. |
| CH4 | **There is one local phase branch per landing.** Each card branches from the phase tip, and when its checks pass the host fast-forwards the phase branch onto it. Serial steps can't conflict with each other. |
| CH5 | **One PR per landing.** No per-card pushes or PRs. When nothing is left to do, a short *land* run asks for one push and one PR into the base branch, under the existing one-shot grants (D13). |
| CH6 | **The host runs checks against a baseline.** The mandate's `checks` commands run in the worktree with no model involved. A card passes if it adds no *new* failures compared with the baseline recorded at the start of the chain. Failures that already existed (such as the worktree auto-import noise) cost nothing. |
| CH7 | **On failure: one fresh retry, then a coordinator.** The retry is a new session on the same card branch, seeded with the failing output. If it fails again, a short **coordinator turn** decides (§4.7). Until WS31-35 lands, the chain parks with an inbox item instead. |
| CH8 | **Each card gets a fresh session with a compact handoff**, never a transcript. Context is the card, the chain's progress lines, the previous cards' handoff notes, and a `git log` of the phase branch. Specs are passed by name, and the agent reads or delegates them as needed. |
| CH9 | **Models come from the existing router.** Card effort and priority feed `runRoute.ts`. Mechanical runs (land, handoff digest) and coordinator triage ask for the cheapest tier that fits. No brand is hard-coded, so Codex and Cursor slot in once they are verified. |
| CH10 | **Cards move like they do today.** A card goes to in-progress when its step starts and to in-review when it merges into the phase branch. You mark cards Done after the PR lands (`card-done` stays never). A bulk "Mark landed cards Done" action is offered after landing. |
| CH11 | **Landings are sequential.** After landing, the next chain starts only once the landed phase tip is an ancestor of the local base branch. That is, once you have merged it locally or pulled it, so the next landing always builds on the last. |
| CH12 | **Budgets pause the chain, they don't fail it.** The mandate's daily cap, runs per day and quota reserve apply to each step. An optional cap per landing (PR) is added. A waiting chain resumes on the existing re-check timer. |

### Amendments (2026-10-30)

Decided at the direction review. The text below now describes CH-A1 to CH-A4.

| # | Amendment | Card |
|---|---|---|
| CH-A1 | **"Episode" is retired.** The owner doesn't want the concept, and the numbering confused: the UI counted per ownership while the phase branch counted per workstream, so a re-assigned WS31 showed "Episode 1" on `familiar/ws31-2`. The lifecycle stays exactly as designed (one phase branch, one baseline, one landing and PR, then the CH11 gate before the next), but it is shown as a chain's **landing**, identified by its branch. No ordinal appears in the UI, feed, brief, notices or PR title. Read "episode" in this doc as "landing". | WS31-64 |
| CH-A2 | **The chain cap is per landing** (CH12). It always compared one landing's spend; now the form and the hold message say "per landing (PR)" instead of "this workstream's budget". | WS31-64 |
| CH-A3 | **No run window.** `ChainRunWindow` (`any`, `working-hours`, `outside-working-hours`) is removed with its column and form control. Chains run whenever eligible; caps, quota, the access's quiet periods and Pause still hold them. This also restores [[spec-familiar]] §5.4's rule that working hours limit only scheduled runs. | WS31-64 |
| CH-A4 | **Restart rule** (amends CH7's `run` failure kind, [[spec-familiar]] D20). A step whose run was cut off by a Kleron restart retries on its own only when its worktree is clean. With uncommitted changes, the chain parks with Retry (keep the changes), Discard changes and retry, Skip card, Continue in chat and Stop chain. See §4.7 "Restart". | WS31-65 |

Familiar works P2.8 itself: it owns WS31 filtered to the label `p2.8`, and WS31-72 (`verification`) is the human stop.

## 4. Design

### 4.1 Model

- **`WorkstreamOwnership`**: `{ id, mandateId, projectRoot, workstream, filter?: { labels?, excludeLabels? }, capUsd?, status: 'active' | 'released', createdAt }`
- **`Chain`** (one landing):
  - `{ id, ownershipId, base: { branch, sha }, phaseBranch, baseline: CheckBaseline, status, steps: ChainStep[], createdAt, landedAt? }`
  - `status` is one of `running | waiting | parked | landing | landed | stopped`.
- **`ChainStep`**: `{ taskId, runIds: string[], outcome: 'merged' | 'failed' | 'skipped' | 'pending', mergedSha?, startedAt, endedAt? }`
- **Phase branch**: `familiar/<workstream-tag lowercased>-<n>`, for example `familiar/ws31-3`. It is cut from the base sha in the Familiar worktree. The base is the branch the main checkout has checked out when the chain starts, for example `0-27-0/integration`.
- **Handoff notes** reuse the `notes` table with an optional `chain_id` and `task_id`, rather than a new store. `kleron_familiar_remember` gains an optional `handoff: true` flag. Inside a chain run, the flag scopes the note to the chain.

### 4.2 Eligibility and order (CH3)

A card is **eligible** when all of these hold:

- It belongs to the owned workstream and matches the filter.
- It is in a board column before in-review. Triage cards are never eligible.
- No chat holds it.
- It is not **human-only**: labelled `verification`, or carrying the mandate's configured human labels.
- Every blocker in its `dependsOn` is **satisfied**: either Done, or merged into this chain's phase branch.

A blocker outside the workstream that isn't Done makes the card wait.

**Order:** the first eligible card in topological order, then by priority (urgent first), then by board position.

**Stop points:**

- **No eligible cards, but blocked ones remain** (external blockers): the chain is `waiting`, with an explained inbox item.
- **Only human-only cards, or nothing, remain:** the chain goes to **landing** (§4.6). Human-only cards are listed for you in the land approval.

### 4.3 A chain step

1. Queue a goal run for the card with `recovery.base` set to the phase tip and `recovery.chain` set to `{ chainId }`. The existing admission path then cuts `wt/familiar-<taskid>` from the phase tip. Caps, quota and lease work unchanged.
2. The run gets the **chain-mode prompt** (§4.5). It implements, commits on the card branch, leaves a handoff note, and ends. It does **not** ask to push or open a PR.
3. **The host verifies:** it runs the mandate's `checks` in the worktree and compares the result with the baseline (CH6).
4. **On pass:**
   - `git merge --ff-only` the card branch into the phase branch.
   - Mark the step merged, move the card to in-review, delete the card branch.
   - Pick the next card.
5. **On fail:** see §4.7.

A step also waits, rather than starting, once its chain's paid spend reaches the ownership's cap (CH12): "This workstream may spend up to $X per landing (PR)". A running step finishes. There is no run window (CH-A3): a chain runs whenever it is eligible.

**As built (WS31-42)** — `RunEngine` (`startLanding`, `queueStep`, `verifyStep`), with the git in `worktree.ts`:

- **Chain start:** the phase branch is cut at `base.sha` with `git branch` (never checked out). Its number goes past every chain the workstream had in this project, and past any branch of that name already in the repo.
- **Phase tip:** read from the chain, not git: the last step's `mergedSha`, else `base.sha`. A step's `recovery.base` is that sha. The card moves to in-progress when its step is queued.
- **Verify** runs as host work under the writer lease, after a step's run ends `done` (the same job runs the checks). In order:
  1. a dirty worktree on the card branch fails with "left uncommitted changes (…)", and the changes stay;
  2. no commits past the tip fails with "made no commits on …";
  3. a phase branch with commits the card branch lacks fails with "can't fast-forward …";
  4. the checks run against the baseline.
- **On pass:** the worktree switches to the phase branch, runs `merge --ff-only`, and ends detached. A phase branch checked out in the main checkout makes the switch fail, and the chain waits on the minute re-check. Then `mergedSha` is recorded, the card moves to in-review, the card branch is deleted (`-D`) and the card is unbound. `bindings.merged` is not called, because it would move the card to Done.
- **On fail:** the step gets `outcome: 'failed'` and a `reason`, and the chain parks.
- **Discard and Continue in chat** on a step's run mark the step `skipped`, with the reason `discarded` or `continued in chat`. This applies to a pending step and to a failed one, and a chain that the failure had parked goes on. Dependents then wait for the card to be Done, as they do for a card outside the chain.
- **Drift:** each verify compares the base branch's tip with `base.sha` and records `Chain.drift = { sha, seenAt }` (migration `009_chain_drift.sql`). Nothing reads it before landing (WS31-45).

### 4.4 Checks and baseline (CH6)

- A new mandate field, `checks: string[]`, holds commands run in the worktree root, for example `npm run lint` and `npm run typecheck`. A mandate with no checks can own a workstream only after an explicit "no checks" confirmation in the form.
- At the start of a chain the host runs the checks on the base and records a **baseline**: for each command, its exit code and a normalized set of failure lines (file:line plus message, with paths relative to the root).
- A card **passes** if, for every command, the exit code is 0 or the failure set adds nothing new to the baseline.
- The output of failing checks is clipped (for example to 8 KB per command) and kept for the retry.
- The checks are run by the host process, in the `run-checks` class. They get a timeout and are audited. Executing a mandate's own commands is the same trust level as the agent running them, and costs no tokens.
- **Node modules in the worktree:** confirm how the Familiar worktree resolves `node_modules` today. If it doesn't, symlink the main checkout's folder before the first check.
  - *Confirmed 2026-10-28 (WS31-41): no symlink is needed.* The worktree sits inside the project at `.claude/worktrees/familiar`, so Node's resolution and `npm run`'s PATH (every ancestor's `node_modules/.bin`) reach the main checkout's `node_modules` by walking up. The worktree's own `node_modules` holds only a `.vite` cache, and a symlink over it would share that cache with the main checkout's dev server. What the walk can't reach are generated, gitignored files: `src/renderer/auto-imports.d.ts`, `components.d.ts` and `node_modules/.nuxt-ui` (referenced from `tsconfig` paths). On kleron that costs about 76 typecheck errors (`useToast`, `defineShortcuts`, `#build/ui`), which the baseline absorbs. In a real run on kleron (lint and typecheck, about 14 s), the baseline recorded them, a clean commit passed, and a commit with one new type error failed on exactly that error, while known errors on moved lines still matched.

**As built (WS31-41)** — `src/main/familiar/chainChecks.ts`, wired in `RunEngine`:

- Each command runs through the shell with the login shell's PATH (`buildAgentSpawnEnv`), `NO_COLOR=1`, in its own process group so the timeout (`familiar.chain.checkTimeoutMinutes`, default 15) kills its children too.
- **Normalization:** tsc and vue-tsc (plain and `--pretty`), eslint stylish and unix, and gcc-style `path:line:col` lines become `path:line:col message`, relative to the worktree, errors only. When no line is in a known format, each output line stands for itself, minus npm's own `>` and `npm …` lines. A command that exits 0 records no failures; one that fails silently records `exited with code N`.
- **Comparison:** failures match on path and message (numbers blanked for unlocated lines), so a moved line is still known. Each baseline failure matches once, so a second copy of a known error is new. A timeout never passes. New failures are clipped to 8 KB per command and kept on the step (`ChainStep.checks`) for the retry.
- **Baseline:** taken in the Familiar worktree detached at `chain.base.sha`, right before the chain's first step is queued. A command added to the mandate later gets its baseline before the next step's checks.
- **Scheduling:** checks run off the scheduler's path and hold the project's writer lease, so no run moves the worktree under them. A step whose run ends `done` is checked on its branch, then released. A failed step parks the chain with the reason (the retry is WS31-44). If the checks can't run at all (git error), the chain waits and the minute re-check tries again.
- **Audit:** one `run-checks` line per command, with `tool: host` and the detail `<command>: exit N in X s, K new failures` (or `baseline, K failures`).
- **Assign:** `ownWorkstream` refuses a mandate with no checks unless the input carries `withoutChecks: true`. The confirmation dialog comes with the Assign surface (WS31-46).

### 4.5 Chain-mode prompt and handoff (CH8, CH9)

The goal-run prompt (`prompt.ts`) gains a **chain section** that replaces the "ask to push and open a PR" task:

- **Workstream:** its name and description, plus the spec wikilinks found in the description and the card body, *by name*. The agent should read only what it needs, and delegate long specs with `kleron_delegate` for a digest.
- **Progress:** one line per step (`WS31-28 merged abc1234 — Live run timeline`), and the phase `git log --oneline base..phase`, capped at 50 lines.
- **Handoffs:** the last 5 handoff notes in full. Older ones become one-line headlines.
- **Task:**
  - Implement this card only, and commit on the branch.
  - The host will run the checks; run them yourself first if you can.
  - Before ending, call `kleron_familiar_remember` with `handoff: true`: what you built, the decisions a later card must respect, and the follow-ups you saw. Keep it under ~150 words.
  - If you can't proceed, end with `kleron_task_blocked` and a reason.
- **Routing hints:** the existing `GOAL_ROUTE_HINTS`, plus the card's effort mapped to a tier (low and medium → `standard`, high and above → `strong`). The card's preferred agent still wins.

**As built (WS31-43)** — `prompt.ts` (`ChainPromptContext`, `chainSections`, `chainTask`), filled by `RunEngine.chainPrompt` with no model:

- **Sections** sit between Memory and the fenced card: Workstream (name, description, and the `[[…]]` targets in the description and card body, by name), Chain progress, and Handoff notes. The task section then replaces push-and-PR. It lists the mandate's `checks` by name, or says to run the project's checks when there are none.
- **Progress:** each earlier step is `WS31-28 merged abc1234 — <title>` or `WS31-29 skipped — <reason>`. Then the phase log, `git log --oneline base..phase` (`FamiliarGit.onelineLog`), capped at 50 lines. Then "step N of M" and the titles planned after this card, capped at 10. The plan is `chainSelect` run as if this step had merged, so cards that depend on it are included.
- **Handoffs:** `kleron_familiar_remember { handoff: true }` stores the note with the run's `chainId` and `taskId`. Outside a chain it throws. The last 5 notes appear in full under `### <ref>`, and older ones by their first line. Handoffs stay out of the Memory section and out of runs outside the chain. A step that merges without one gets `No handoff note. Commits: <subjects>`, read from the git log, right after the fast-forward.
- **Policy:** `CHAIN_STEP_RUN_TIERS` (`push`, `open-pr` → `never`) is the run's tier layer (`runTiersFor`). The gate denies those calls, `kleron_familiar_request` refuses to queue them, and the prompt's policy lists them under Never. A request for anything a run's tiers mark `never` is refused the same way, upkeep included.
- **Routing:** `CHAIN_EFFORT_TIERS` in `runRoute.ts` raises a chain step's floor. It sits on top of the priority and `tier:` label lifts, and a card with its own agent never reaches the router.
- **Deps:** `RunEngineDeps.hasWorkstream` became `readWorkstream`, which returns the `Workstream` or null.

### 4.6 Landing (CH5, CH11)

When the chain reaches its end condition (§4.2):

1. If the base branch moved, merge it into the phase branch in the worktree.
   - On a conflict, the coordinator handles it (§4.7), or the chain parks before WS31-35.
   - After a successful merge, re-run the checks against a fresh baseline taken on the new base.
2. Write the PR body **with no model involved**: the chain's step lines plus each card's handoff note, grouped by card.
3. Queue a short **land run** routed at the cheapest tier that fits. Its job is to ask for **push the phase branch** and **open a PR into the base branch**, through `kleron_familiar_request` with the prepared body as its `why`. Your one approval (one approval each for push and PR, as today) lets it do both.
4. Mark the chain `landed`. Offer **Mark landed cards Done** (an owner action, not the agent's) once you've merged.
5. **Next landing:** while ownership is active and eligible cards exist, the host starts a new chain once the landed phase tip is an ancestor of the local base branch (CH11). Until then, it waits with an explained inbox item.

**As built (WS31-45)** — `RunEngine` (`advanceLanding`, `prepareLanding`, `settleLanding`, `markLanded`, `landingFailed`, `retryLanding`, `nextLanding`), the PR in `chainLand.ts`, the land prompt in `prompt.ts` (`buildLandPrompt`), and `Chain.landing` (migration `010_chain_landing.sql`):

- **Base merge:** host work under the writer lease. When the base tip isn't an ancestor of the phase tip, `git merge --no-ff` it into the phase branch in the worktree (`FamiliarGit.mergeInto`, which ends detached). On a conflict the merge is aborted, and `landing.failure = { kind: 'conflict', files }` goes to `retriesExhausted`, the same hook as a step's spent retries. It now takes `{ step }` or `{ landing }`, so WS31-48 replaces one function.
- **Checks:** they run again whenever the phase tip isn't the commit the last merged step was checked on. That covers a base merge, and a fix you committed to resolve a conflict. When the base moved, a fresh baseline is taken on it first. A new failure parks with `kind: 'checks'`, and the merge commit stays for you to fix on the phase branch.
- **PR, with no model:** the title is `<tag> <name>: <phase branch>`, for example `WS31 Familiar: familiar/ws31-2`, with no ordinal. The body lists each merged card with its short sha and handoff note, then the skipped cards with their reasons, the human-only cards left (`humanOnlyCards`), the checks with their results, and a line when the base was merged in. A one-line `summary` is what both approvals carry.
- **Land run:** a `goal` run with no card, `recovery.land`, on the phase branch with `base` = the merged base tip. Its route hints are `LAND_ROUTE_HINTS` (`taskClass: 'writing'`, no floor), and its tier layer is `CHAIN_LAND_RUN_TIERS`: no edits, pm-writes, drafts, merges, comments or sends. Push and open-pr keep the mandate's tiers, so they need one approval each. The body file is written to the worktree's git dir (`writeGitFile`), so it's never committed and never dirties the worktree. The prompt gives the two exact commands, `git push origin <phase>` and `gh pr create --base <base> --head <phase> --title … --body-file …`. A land run skips the cap. Each approval resumes into a new land run, which joins `landing.runIds`. Discarding a land run keeps the phase branch. Stop chain withdraws a waiting land run and expires its approvals.
- **PR detection:** once a land run ends, the host asks gh (`findPullRequest`) once per run outcome. An open or merged PR marks the chain `landed`, sets `landedAt` and `landing.pr`, and raises a `report` notice. A run that finished without a PR, or that you discarded, parks with `kind: 'no-pr'`. One that stopped short waits on its own inbox item.
- **Inbox:** a landing item (kind `episode`, a legacy name kept because stored card ids are `episode:<chainId>`) covers a parked landing (Retry, Stop chain, Open run) and the ownership's latest landed chain (Open PR, plus **Mark landed cards Done** while merged cards aren't Done). Mark Done is the owner's action, through the board's own `moveCard` on the open project. The item drops once every card is Done and no gate needs explaining. The Chains view (WS31-46) can reuse the same action.
- **Gate:** the minute re-check runs `nextLanding` for an ownership whose latest chain is `landed`. While cards are ready and the landed tip isn't in the base (`isAncestor`, via `merge-base`), the landed chain's `waitReason` reads "Merge or pull `<phase branch>` into `<base>` to continue". Once it is, the next chain starts on the same base branch, at its tip. A squash-merged PR never makes the tip an ancestor, so pull a merge or fast-forward.

### 4.7 Failure, retry and the coordinator (CH7)

**What counts as a failure:**

- the checks add new failures
- the run ends `failed` or `interrupted` (a Kleron restart's cut-off follows the restart rule below)
- the agent calls `kleron_task_blocked`
- it made no commits
- landing hit a merge conflict

**What happens:**

1. **Retry once.** Queue a `resume` run on the same card branch, with a fresh session and the failure attached: clipped check output, stop reason, the block reason. A step Kleron's restart cut off retries this way only when its worktree is clean; with uncommitted changes it parks for you instead (CH-A4).
2. **Second failure, before WS31-35:**
   - The chain parks. The inbox gets a chain item with **Retry**, **Skip card** (only if no remaining chain card depends on it), **Continue in chat** (the existing flow), and **Stop chain**.
3. **Second failure, after WS31-35** (the coordinator card):
   - A **coordinator turn** runs. It is a supervisor-style turn with trigger `steer` and the source `chain`, on the mandate's default agent (consistent with summary-spec S9).
   - It gets a compact chain snapshot and these tools:
     - `kleron_familiar_chain_retry { taskId, guidance }`: one more attempt with its guidance in the prompt
     - `kleron_familiar_chain_skip { taskId, reason }`: only with no dependents in the chain
     - `kleron_familiar_chain_rescope { taskId, note }`: appends a "Chain note" section to the card body (`pm-write`), then retries
     - `kleron_familiar_chain_resolve`: for landing conflicts. It works in the worktree on the phase branch; the host re-runs the checks after it.
     - `kleron_familiar_chain_park { reason }`
   - **Bounds:** one coordinator turn per failure, at most 3 per landing. After that the chain parks.
   - Coordinator turns can't push, open PRs, create grants or loosen policy. S12 applies.

**As built (WS31-44)** — `RunEngine` (`recordFailure`, `retryOrPark`, `retriesExhausted`, `retryStep`, `skipStep`), the prompt's Previous attempt section, and the inbox's `chain` item:

- **Failure kinds** (`ChainFailureKind`, kept on the step as `failure: { kind, output }`, with the output clipped to 8 KB):
  - `checks`: the new failures, by command
  - `run`: the run ended `failed`, `interrupted` or `parked`, other than by a restart
  - `restart`: Kleron's restart cut the run off (`recover()` left it `interrupted` with `RESTART_REASON`). See Restart below.
  - `blocked`: the run called `kleron_task_blocked`. The gate keeps the reason on `recovery.blocked`, and a run that then ends `done` fails without being verified.
  - `no-commits` and `uncommitted`
  - `branch`: the branch is gone, or it can't fast-forward the phase branch
- **Retry** (`familiar.chain.retries`, default 1, counted on `step.retries`):
  - It goes through `resume` with `retry`, which accepts a run however it ended. The new run gets no `cliSessionId`, so its session is fresh. It carries `previousAttempt` and joins `step.runIds`.
  - The prompt's **Previous attempt** takes the place of Resuming. It has the kind in words, the fenced output, the failed attempt's own handoff note, and your note. That card's handoff notes stay out of "Handoff notes from earlier cards".
  - A `blocked` retry moves the card back to in-progress.
  - `branch` failures and `parked` runs aren't retried, because a fresh session can't fix either. They go straight to `retriesExhausted`.
- **Exhausted:** `retriesExhausted` is the one function the coordinator (WS31-48) replaces. Today it parks the chain and raises a `blocked` notice with `itemId: chain:<id>`. A parked run skips the notice, since it has already raised its own.
- **Inbox:** `listInbox` adds one `chain` item per parked chain whose last step failed, and leaves out that run's own `run` item. `FamiliarHost.inbox` fills in `card` and `dependents` through `RunEngine.describeChainItem`. The actions:
  - **Retry** (`retryStep`): one more attempt, whether or not retries are left, with an optional note.
  - **Discard changes and retry** (`discardAndRetryStep`, only on a dirty restart): see Restart below.
  - **Skip card** (`skipStep`): refused while `chainDependents` (open, unworked workstream cards that list it in `dependsOn`) isn't empty. The step becomes `skipped by you`, the run's resolution becomes `skipped`, its pending approvals expire, the Familiar binding is dropped, and the card stays in its column.
  - **Continue in chat:** the existing flow, on the step's latest run.
  - **Stop chain:** `stopChain`.
- **Fix:** `pump()` dropped a request that arrived after its loop's last check but before `finally` cleared it. A verify job releasing the lease hit exactly that gap and stranded the retry in the queue. `finally` now pumps again.

**Restart (WS31-65, CH-A4, [[spec-familiar]] D20)** — `settleStep` checks a step's `interrupted` run for `recovery.stopReason === RESTART_REASON` before the ordinary `run` failure:

- **Clean** (no `recovery.dirtyFiles`): the step fails with kind `restart` and the reason "interrupted: Kleron restarted mid-step", and retries on its own as above (it counts against `familiar.chain.retries`). Previous attempt reads "Kleron stopped (a quit or crash) partway through it" and says the commits it made are still on the branch.
- **Dirty:** the step fails with kind `restart` and the reason "Kleron stopped while <card> had uncommitted changes"; its output lists the dirty files. The chain parks at once (`parkOnRestart`): no retry and no coordinator turn, so nothing runs on its own. It raises a `blocked` notice on `chain:<id>`. The chain item adds `discard-retry` to its actions: Retry, Discard changes and retry, Skip card, Continue in chat, Stop chain. The run's own `run` item stays out of the feed.
  - **Retry** keeps the changes. The new session's Previous attempt lists the files, says they are still in the worktree, and asks it to review and commit what is right.
  - **Discard changes and retry** resets the worktree (`FamiliarGit.resetChanges`: `reset --hard` and `clean -fd`, refused unless the worktree is on the card branch), keeping the branch's commits. It clears the run's `dirtyFiles`, rewrites the step's failure to say the owner discarded them, then retries as Retry does. Same IPC as Retry (`familiar:chains:retry`) with a third `discardChanges` argument.
- An `interrupted` run from any other cause (a timeout after writes) keeps the ordinary `run` path.

### 4.8 Surfaces

- **Board:**
  - The workstream's context menu and Manage Workstreams detail get **Assign to Familiar…** (pick a mandate, a filter and an optional cap per landing) and **Release**.
  - An "Owned by Familiar" badge shows on the workstream.
  - Cards in a step get the existing Familiar assignee chip.
- **Familiar panel:** the Runs tab groups runs by chain. A **Chains** section above the table shows the steps (merged, current, pending, human-only), the phase branch, spend, and Pause / Resume / Stop / Release.
- **Brief:** a `BriefContributor` adds chain progress: steps merged since the last brief, the current step, what is blocked, and what is waiting on you.
- **Palette:** **Familiar: Assign workstream…** and **Familiar: Show chains**.
- **Later hooks:**
  - The summary-feed card model (WS31-29) gains a `chain` card kind, and WS31-31 renders a living chain card.
  - WS31-37's `@` scoping gains `@chain` (pause, skip, reorder by priority).

**As built (WS31-46):**

- **Plan:** `RunEngine.planChain` (IPC `familiar:chains:plan`) runs `chainPlan` in `chainSelect.ts`. That is `chainSelect`'s order, plus the cards it can't reach yet (`blocked`) and `humanOnly`. It takes `{ ownershipId }`, or Assign's mandate, workstream and filter before an ownership exists. For a chain that hasn't landed, it plans on from the steps, with the step it's on counted as merged (the same rule as the prompt's plan). A landed or stopped chain plans the next landing. Assign's preview and the Chains section both read it, so the preview matches what the chain runs.
- **Assign** (`FamiliarAssignWorkstreamModal.vue`, through `useFamiliarActions.assignWorkstream`): the mandate form's `StepperModal` shell, in four steps. **Workstream** has the workstream and the mandate (active project mandates on the board's project). **Cards** has the include and exclude label typeaheads and the order preview. **Limits** has the optional cap per landing (PR). **Checks** lists the mandate's checks; a mandate with none shows a warning and needs **Run without checks**. A refused submit jumps to the step with the error. The palette's **Familiar: Assign workstream…** opens it with no workstream picked.
- **Board:** `useWorkstreamFamiliar` gives the items, Assign to Familiar… or Show chain and Release. They appear on right-click of a Streams view group header, and as buttons in the Manage Workstreams detail view. A card with a workstream gets the same choice, in its context menu and in `KanbanCardPopover`. That is **Assign <tag> to Familiar…** while the workstream is unowned, and a **<tag> chain** submenu with Show chain and Release once it's owned. An "Owned by &lt;name&gt;" `UBadge` shows on the Streams header and in the detail view, and a cat icon on the workstream list row.
- **Chains section** (`FamiliarChains.vue`, at the top of the Runs list): one card per active ownership, plus any released ownership whose chain hasn't ended. Each shows the workstream, status, phase branch and base, spend (`chainSpend`, over the runs the store holds) with its cap, and the step rows: merged (sha), current, failed, skipped, landing, then pending, blocked and human-only from the plan. A row opens its run, or the card on the board when it has none. The plan is re-read on the `chains` and `runs` topics and when the board's cards change. The runs table groups a chain's step and land runs under one collapsible row, using TanStack grouping; any other run is a group of one.
- **Brief:** `chainBrief.ts`, registered as the `chains` contributor. Per ownership it shows the steps merged in the window, the step being worked, a wait, a parked step or landing, and what waits on you: pending approvals on the chain's runs, the next-landing gate with the PR link (or "mark … Done once it merges"), and human-only cards.
- **Settings:** `familiar.chain.maxCoordinatorTurns` (default 3, 0–10) is stored for WS31-48. The three chain settings sit in a **Chains** group in `SettingsFamiliar.vue`.

### 4.9 Token efficiency, summarized

| Work | Who does it | Cost |
|---|---|---|
| Ordering, eligibility, branching, merging, checks, the PR body | Host | 0 tokens |
| One card | A fresh routed session per card, with the handoff only | Sized to the card |
| Reading specs | The agent, by name, delegated when long | Cheap tier |
| Retry | A fresh session plus the clipped failure | One card's worth |
| Coordinator | Only after a second failure, at most 3 per landing | Small |
| Landing | A mechanical run at the cheapest tier | Small |

## 5. Data shapes (draft)

```ts
// src/shared/familiar/types.ts
export type ChainStatus = 'running' | 'waiting' | 'parked' | 'landing' | 'landed' | 'stopped'

export interface WorkstreamOwnership {
  id: string
  mandateId: string
  projectRoot: string
  workstream: string // tag, e.g. 'WS31'
  filter?: { labels?: string[]; excludeLabels?: string[] }
  capUsd?: number // per landing (PR)
  status: 'active' | 'released'
  createdAt: number
}

export interface CheckBaseline {
  takenAt: number
  sha: string
  results: { command: string; exitCode: number; failures: string[] }[]
}

export interface ChainStep {
  taskId: string
  runIds: string[]
  outcome: 'pending' | 'merged' | 'failed' | 'skipped'
  mergedSha?: string
  startedAt: number
  endedAt?: number
}

export interface Chain {
  id: string
  ownershipId: string
  base: { branch: string; sha: string }
  phaseBranch: string
  baseline: CheckBaseline | null
  status: ChainStatus
  waitReason?: string
  steps: ChainStep[]
  coordinatorTurns: number
  createdAt: number
  landedAt?: number
}

// Mandate gains:          checks: string[]; humanLabels?: string[]
// RecoveryRecord gains:   chain?: { chainId: string }
// FamiliarNote gains:     chainId?: string; taskId?: string; handoff?: boolean
```

Settings, all `tier: 'ungated' // sub-setting of familiar.enabled`:

- `familiar.chain.retries` (default 1)
- `familiar.chain.maxCoordinatorTurns` (default 3)
- `familiar.chain.checkTimeoutMinutes` (default 15)

## 6. Cards (cut 2026-10-28)

Phase labels: `p2.4` is the chain core, `p2.5` is the summary feed and steering (WS31-28..38), and `p2.6` is the chain follow-ups. Owning WS31 with the filter `labels: ['p2.5']` makes the chain work exactly the P2.5 cards.

| Card | Scope | Depends on |
|---|---|---|
| **WS31-39** Chain model | Types, `ownerships` and `chains` tables, notes scope columns, IPC and preload, Assign and Release in main | — |
| **WS31-40** Scheduler | `chainSelect` (eligibility, order, stop points), live pickup, run window (removed, CH-A3), caps and quota waits, Pause / Resume / Stop | 39 |
| **WS31-41** Host checks | The mandate `checks` field and form, baseline, comparing new failures, timeout and audit, `node_modules` in the worktree | 39 |
| **WS31-42** Phase branch | Cut per landing, `recovery.base` set to the phase tip, fast-forward merge on pass, Discard and Continue in chat on steps, drift detection | 40, 41 |
| **WS31-43** Chain-mode prompt | The chain section, `handoff` notes, routing hints from effort, push and PR set to `never` for steps | 42 |
| **WS31-44** Retry and park | One fresh retry with Previous attempt, the inbox `chain` item, the "exhausted" hook | 43 |
| **WS31-45** Landing | Base merge, PR body with no model, the land run with push and PR approvals, Mark landed cards Done, the next-landing gate | 44 |
| **WS31-46** Surfaces | Assign workstream (board and palette), the Chains section, brief contributor, settings | 45 |
| **WS31-47** P2.4 acceptance | Fixture workstream FX, then owning WS31 filtered to `p2.5` | 39–46 |
| **WS31-48** Coordinator (`p2.6`) | A bounded turn on second failures and landing conflicts | 44, 45, WS31-35 |
| **WS31-49** Feed and steering hooks (`p2.6`) | The `chain` card kind and living card, `@chain` | 46, WS31-29, 31, 37 |

Order: 39 → 40 and 41 → 42 → 43 → 44 → 45 → 46 → 47. WS31-40, 42 and 44 all edit `RunEngine.ts`, so the chain of dependencies keeps them serial. WS31-48 and 49 follow once their P2.5 dependencies land.

## 7. Open questions

1. ~~**Filtering P2.5.**~~ Resolved 2026-10-28: WS31-28..38 carry the `p2.5` label. WS31-38 also has `verification`, so it is human-only.
2. **Base drift in the middle of a chain.** If the integration branch moves a lot during a long chain, should the host merge the base into the phase branch between steps, not only at landing? The default is landing-only, to keep steps cheap.
3. **Human-only cards in the middle of a chain.** If a human-only card blocks later cards (for example a manual verification gate in the middle of a phase), the chain waits on it. Should it land a partial chain at that point instead?
