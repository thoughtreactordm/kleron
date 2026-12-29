---
title: 'Spec: Familiar Squad'
created: '2026-11-21T15:00:00.000Z'
updated: '2026-12-29T02:26:24.945Z'
---
# Spec: Familiar Squad

**Status:** first-pass draft, 2026-11-21. Workstream **WS37**, depends on WS35 (the Hub). UX is still open: design mocks come next, and cards are cut only after they settle. Every section marked **UX: mock pending** waits on them.
**Source:** design interview with the project owner, recorded in [[explore-familiar-rethink]]. Decisions below are the owner's answers unless marked *proposed*.
**Supersedes:** [[spec-familiar]], [[spec-familiar-sidekick]], [[spec-familiar-p3]], [[spec-familiar-chains]], [[spec-familiar-summary]], [[spec-familiar-hardening]]. Parts of [[spec-familiar-connectors]] and [[spec-familiar-avatar]] carry over, as noted.

## Summary

Familiar becomes a small **squad**: a few autonomous Familiars. Each one owns a **domain**: an outcome such as "main stays green" or "the board stays honest". Familiars notice work, do it unattended in a worktree through ordinary Hub-dispatched chats, open a PR, and report. They come back to you only for the few things that are yours to decide.

The squad is bounded by hard caps so it never turns into a fleet. Guardrails live in the environment (hooks, worktrees, PR review), not in a per-action approval system. Accesses, directives, filing, tiers, grants, MCP trust and approval resume loops are all gone.

Two Familiars ship switched on:
- **Vivi**, an orange soft frog with a yellow accent: the Development domain.
- **Cid**, a slate soft owl with no accent: the Project management domain.

Familiars are never gendered: use the name, or "it".

**Terminology (Owner):**
- **Familiar:** one domain's agent: Vivi or Cid. Capitalised, plural "Familiars". Not "animal", "bot" or "agent".
- **The squad:** your Familiars together.
- **The species** (frog, owl) is only the avatar.

## Why

The first Familiar was designed as a guarded worker: every action classed, tiered and approved. It was meant to be an autonomous agent acting on your behalf. Leading with heavy guardrails produced most of its 46k lines and most of its UI.

The rest of the industry converged on a simpler loop:
1. A trigger starts an agent run in an isolated environment.
2. The run ends in a PR or a message.
3. Memory improves the next run.

The landscape is in [[explore-familiar-rethink]] §1.

## Decisions

| # | Decision |
|---|---|
| R1 | The top-level unit is a **responsibility**, called a **domain**: an outcome a Familiar owns, not a role. |
| R2 | No simulated company, job titles, org chart or hierarchy. |
| R3 | Hard lines: a Familiar **never pushes to main** and **never modifies itself** (§6). |
| R4 | The main guardrail is against **ballooning**, in the spirit of the 80% quota reserve. |
| R5 | The board gains an **Agent To Do** column. To Do is the human's; Agent To Do is the squad's slush pile. A card shows the avatar of the Familiar working it. |
| R6 | No up-front routing config: no rules, match lists or per-domain filters. |
| R7 | Hard caps, all **defaults the user can raise**, with no ceilings (amended 2026-11-21: "use at your own risk"; arbitrary limits drive people away): **10 domains** switched on; **2 working** at once; nothing new starts past the **80% quota reserve**; **one job per domain** at a time. |
| R8 | Each domain is **its own Familiar**, with its own name, avatar and memory. Peers only: only you create them, and they never spawn others or direct each other. |
| R9 | The app routes, not a persona: **Jev**'s typed choice picks the domain from each domain's outcome line, and the reason shows on the card. Dragging a card onto an avatar overrides the pick. |
| R10 | When Jev isn't confident, the inbox **asks once**, offering the top two domains. The card waits, and your answer feeds routing memory. |
| R11 | Defaults ship. You add a domain by **describing it in a sentence**: a Familiar drafts the file and you accept it. Domains can be switched off and removed. |
| R12 | In the Hub, `@name` talks to one Familiar. An unaddressed message is routed like a card, and the reply names the Familiar that answered. |
| R13 | Jobs run **unattended in an isolated worktree**, with no prompts mid-job. Hooks enforce the hard lines. Everything else runs and is reported. |
| R14 | Four things always wait for you: **merging any PR**, **posting as you**, **spending money** beyond subscriptions and the reserve, and **deleting** (remote branches, cards, docs, files outside the worktree). |
| R15 | **Current behaviour.** Closing to tray keeps jobs running. Quitting the app parks jobs. **Runtime target** ([[charter-kleron-cloud]] §2). With background operation on, quitting Desktop detaches the client. The runtime retains the jobs, queue, checks and schedules. A real runtime shutdown parks resumable work. Transferring ownership is a separate action. |
| R16 | A **new, small core** on Hub dispatch. The reusable engines are ported. The old engine is deleted at parity. |
| R17 | Branch `<familiar>/<ws>-<n>-<slug>` (e.g. `vivi/ws9-4-dock-tabs`); worktree folder `vivi-ws9-4-dock-tabs`. A Familiar may push only its own `<familiar>/*` branches. A collision takes a `-2` suffix. No UUIDs. |
| R18 | Switched on by default: **Development** (Vivi) and **Project management** (Cid). App QA and design, and Docs and releases, ship switched off. |
| R19 | Each Familiar keeps its own notes, and all share one "about you" scope. Memory is **schema-fied**: a Familiar never combs one big file (§9). Repo conventions become proposed `AGENTS.md`/`CLAUDE.md` edits. |
| R20 | ntfy carries "needs you" and done pings. Discord is for `@`-messaging a Familiar and answering its asks, and each Familiar posts as itself. |
| R21 | Domain files live in `~/.kleron/familiars/<familiar>.md`, outside every repo. Anything squad-related in a project's `.kleron/` is gitignored by default for new projects. |
| R22 | There is no separate brief engine: the brief is Cid's morning pass. |
| R23 | Asks join the Hub's **Needs you**; there is no separate Familiar inbox. Finished work *is* the job chats: "recent work" lists them with their outcome, with no separate feed store. |
| R24 | Familiars are tiles in the **Spaces strip**, in its bottom section (where the Familiar button is today), kept apart from spaces. |
| R25 | Each Familiar has **one ongoing Hub thread**. It compacts itself to stay bounded. Each job is its own chat, linked from the thread. |
| R26 | **One shared allowance** for the whole squad, on top of the reserve. |
| R27 | A card's lifecycle: the Familiar opens a PR and the card moves to **In Review**. Your merge moves it to **Done**. A stuck job returns the card to Agent To Do and puts it in Needs you. |
| R28 | Build the core directly, with no prototype phase. |
| R29 | Vivi is an orange soft frog with a yellow (amber) accent: the Development Familiar. Cid is a **slate** soft owl with no accent: the Project management Familiar (U5). |
| R30 | Jobs without a card (a CI failure, a PR comment, the morning pass) appear only in the Familiar's thread and job chats, never on the board. |
| R31 | A new workstream, WS37. The open WS31 cards were deleted on 2026-11-21. `ws31/policy-review` (WS31-100) is abandoned. |
| R32 | **Owner:** Familiars coordinate through **shared work, not messages**. A Familiar that finds work in another domain files a card into **Agent To Do**, with context in the body and a "Filed by <Familiar> · from <card or job>" line linking its job chat. Routing (R9) sends it on as usual, and a free Familiar picks it up at once. A Familiar never picks the recipient, starts another's job, or shares a job: whoever checks out a card owns it. |
| R33 | **Owner:** hand-off **depth of one**. A card filed from a job that itself came from a hand-off can't be handed off again without you. That attempt becomes an ask in Needs you. There is no per-job cap on cards filed. |
| R34 | **Owner:** no Familiar-to-Familiar questions mid-job. A Familiar reads shared state instead: the board, the wiki, PRs, and other Familiars' job chats and checkpoints. When the answer isn't there, it asks you in Needs you. The receiving job of a hand-off gets the originating job's checkpoint summary in its prompt. |
| R35 | **Owner:** **Professor** returns as a **built-in Familiar domain**, off by default. Its outcome is "you stay fluent in your own codebase", and its output is for **you**, not for agents' context (the old Professor's failure). Two outputs: **What changed and why** digests, which pull decisions and their reasons out of merged PRs, job chats and spec decision tables, and spaced **quizzes** in its thread, drawn from real decisions. It writes only to its thread (and wiki digests). It never touches code or agent memory. Its output is capped (one digest a week, a few questions a day). |
| R36 | **Owner:** Professor's Familiar is **Rydia**, an emerald fox. Quizzes come in **both** formats: multiple choice (with the reason and the source) and open questions Rydia grades. Wrong answers come back sooner (spaced review). Digests go to **both** places: a short version in Rydia's thread and the full one as a weekly wiki doc. |
| R37 | **Owner (2026-11-22):** a card job lands on its **workstream's integration branch**. A workstream may name one (`integrationBranch`, e.g. `ws37/integration`). Its card jobs branch from it, not from whatever the main checkout has out, commit locally without pushing or opening a PR, and Kleron **fast-forwards** the branch when they finish. That narrows R14 for these jobs: the local merge into the integration branch is the Familiar's, and every other merge stays yours. Familiars never cut integration-to-version or version-to-`main` PRs. A card whose workstream names no branch keeps the PR flow. |

### UX decisions (mock rounds)

Mocks are built from real Nuxt UI and the app theme (`.claude/mocks/squad`), in the artifact "Familiar Squad — mock 1".

| # | Decision |
|---|---|
| U1 | **Owner:** hovering a Familiar's strip tile opens its **peek**, mimicking a space's peek, in `SpacePeek`'s layout: status, asks, the running job, next up, a three-up tally, then actions. A click opens its **thread**. Build: generalise `SpacePeekPopover` (tab-join included) to take any peek body, rather than copying it. |
| U2 | **Owner:** squad asks in Needs you are **grouped by Familiar**, in a collapsible group per Familiar. The Familiar groups come first, and items within a group run oldest to newest. Routing asks (the app asking, R9) follow in their own section, also oldest to newest. Your own chats' prompts keep today's flat rows. |
| U3 | **Owner:** keep the **Squad box** in the Hub's right column. It holds a roster line per Familiar (what each is doing), the next scheduled thing, the allowance and quota meters, and a **Pause squad** switch (running jobs park, nothing new starts). No tallies: those stay in the peek (U1). |
| U4 | **Owner:** Agent To Do cards reuse `KanbanCard`'s existing Familiar assignee chip ("Vivi · next up"), with the routing reason in its tooltip. |
| U5 | **Owner:** Cid's fur is **slate**, which keeps it clear of the theme's amber primary. |
| U6 | A Familiar tile matches a space tile: `UChip` with a success dot while working and a warning count when it needs you. Waiting is dimmed and asleep. No custom rings. |
| U7 | **Owner:** the squad list (switch on and off, add, edit, remove) opens from the Squad box's settings cog **and** from a Squad tab in Settings. |
| U8 | **Owner:** the off-by-default built-ins are **Eiko**, a purple (violet) rabbit for App QA and design, and **Cecil**, a white cat for Docs and releases. The palette has no white yet (§10). |
| U9 | **Owner:** built-in Familiars are **removable** like any other. Kleron can restore a built-in from the squad list's menu. |
| U10 | **Owner:** the first-run card **replaces the onboarding wizard's Familiar step**. If Familiars are off, the Hub's Squad box shows **Activate Familiars**, which opens the same flow as a modal. There is no "Familiar is now a squad" migration text: the old Familiar had one user. |
| U11 | **Owner:** old Familiar data is **dropped**: notes, directives, policies and run history. New Familiars start fresh, with no habits carried over. |
| U12 | **Owner:** "Not now" leaves the Familiars off, with Activate Familiars in the Squad box. |
| U13 | **Owner:** the old Familiar panel is **removed**. **Clicking** a Familiar's tile opens an **expanded popover** anchored to the tile, so you stay in your space. It holds the Familiar's thread, a composer, its controls, and jumps to its thread in the Hub or to a job chat. Hover still shows the peek (U1). |
| U14 | **Owner:** **Take over** stops the Familiar, moves the card to In Progress under you, keeps the worktree, and turns the job chat into **your ordinary chat** in that space, so you carry on there. |
| U15 | **Owner:** you can steer a running job from its job chat **and** from the Familiar's thread. |
| U16 | **Owner:** the collapsed **job brief** stays. It must carry relevant context, and it is hidden by default. |
| U17 | **Owner:** a job goes **stuck after 3 failed tries**. The ways out are Give a hint and retry, Take over (U14), and Move the card to To Do. |
| U18 | **Owner:** a squad pause shows as a pause button above the Familiar tiles in the strip; click it to resume. A single Familiar can also be paused from its peek or popover. Pausing parks a running job **at its next step**. When the allowance is spent, **each job** that would spend raises its own "Allow once" ask. |
| U19 | **Owner:** the **app** drafts a new Familiar's file from your sentence, and no Familiar shapes its peers. *Proposed*, on the owner's "is a cheap model right?": the draft goes through Smart Routing as a `writing` task under the default routing profile, rather than a fixed cheap model. Routing profiles are already your option, so there is no new setting. |
| U20 | **Owner:** Cecil uses **pastel stone** fur until the avatar kit gets a white. |
| U21 | **Owner:** the click popover (U13) closes on **Escape or a click outside**, like other popovers. Its header holds Pause, Domain file, and Open thread in the Hub; job lines hold Open job. |
| U22 | (P2 interview, 2026-11-22) The P2 bullet "The shared allowance and its Hub readout" shipped in P1 (WS37-11 and WS37-12). It is dropped from P2. Any gaps become fix cards. |
| U23 | (P2 interview, 2026-11-22) Memory storage is **one markdown file per entry** at `~/.kleron/familiars/memory/<scope>/<id>.md`. The frontmatter holds `type`, `scope`, `keys`, `summary`, `usedAt` and `createdAt`, and the body is the markdown body. This replaces the "(proposed)" storage line in §9. |
| U24 | (P2 interview, 2026-11-22) Memory is written through an MCP tool, `kleron_squad_remember`, which does add, update and retire. Main enforces the cap of 50 per Familiar and the merge-or-retire-first rule. "About you" writes become a `memory` ask in Needs you. The end-of-job checkpoint nudge prompts the Familiar to use the tool. |
| U25 | (P2 interview, 2026-11-22) The U16 job brief always lists the matched entries as summary lines, up to about 1.5k tokens, ordered "about you" first and then by `usedAt`. Bodies come from a `kleron_squad_recall` tool, which bumps `usedAt`. An entry with no keys always matches within its scope. |
| U26 | (P2 interview, 2026-11-22) The Familiar retires memory itself, silently. The end-of-job nudge lists entries unused for 20 or more jobs (so N = 20) and asks it to merge or retire them. You get no ask, but you can still see and delete entries. |
| U27 | (P2 interview, 2026-11-22) The Settings → Squad tab gets a **Memory** section per Familiar. It lists summaries with type and scope badges. Clicking an entry opens its `.md` in the EditorPanel, and each entry has a delete action. No new panel. |
| U28 | (P2 interview, 2026-11-22) A Familiar's ongoing Hub thread loads the same scoped summaries as a job, and also gets the remember tool. |
| U29 | (P2 interview, 2026-11-22) Routing memory: Jev's routing prompt gets your last N `squad_routes` answers (card title, labels and workstream, mapped to the chosen Familiar) as few-shot examples. There is no new memory type and no new scope. |
| U30 | (P2 interview, 2026-11-22) Discord identity is a **hybrid**. Chat replies go through a channel webhook with the Familiar's name and avatar. Asks post from the bot, with the Familiar's name and avatar as the embed author, because plain channel webhooks can't carry interactive buttons. Pairing needs the Manage Webhooks permission. |
| U31 | (P2 interview, 2026-11-22) With `connector.allowApprove` on, every ask kind can be answered from Discord, merges included. Answering from your own Discord account counts as you, so R14 is satisfied. There is no extra confirm step on merge. |
| U32 | (P2 interview, 2026-11-22) ntfy defaults: only "needs you" is on. Brief, done and stuck can each be switched on. |
| U33 | (P2 interview, 2026-11-22) A reply to a message that came from Discord also posts to Discord. Thread messages sent from the Hub stay in the Hub. |
| U34 | (P2 interview, 2026-11-22) The brief is **one Cid job in a Hub chat**, not tied to a space and with no worktree. It reads every space's board, PRs and last day of job chats through the Hub tools (the WS35-21 space arg), without waking cold spaces. The P1 per-space morning slots fold into it. |
| U35 | (P2 interview, 2026-11-22) The brief has two parts only. First, Needs you across all spaces, ranked with the oldest or blocking asks first. Second, overnight results (PRs opened, cards done, jobs stuck), one line each with a link. No suggested picks and no spend line. |
| U36 | (P2 interview, 2026-11-22) Today's brief is pinned in the Hub and posted to Cid's thread. If Discord is paired, it is also posted there as a webhook message. |
| U37 | (P2 interview, 2026-11-22) P2 cards branch off and merge locally into a new `ws37/p2-integration` branch. It is cut from `0-28-0/integration`, because `ws37/integration` (P1) is already merged there. |
| U38 | (P2 interview, 2026-11-22) The Jev routing confidence threshold is **0.67**: the `familiar.squad.routingConfidence` default moves from 0.7. |
| U39 | (P2 interview, 2026-11-22) P2 skips design mocks. Its UI is small (the Squad-tab Memory list and the brief pin), so cards are cut straight from the spec. |
| U40 | (2026-11-30, amends U34) A Hub job's chat still only reads, but it isn't a dead end. Once the brief's own turn has ended, so that the owner is the one talking in the chat, the Familiar can start a job in a named space with `kleron_squad_start_job`, as a thread does (R25). While the brief runs, the call is refused, so an unattended run never starts work by itself. A Hub job's space note names its space with `space` on `kleron_squad_remember`, as a thread's does (U28). Plain Hub chats keep H32: code changes are dispatched. |

## 1. Concepts

- **Squad:** the set of Familiars switched on, at most `squad.maxDomains` (default 10, R7).
- **Familiar / domain:** one markdown file (§2), made of an identity, an outcome line, triggers and a playbook. The Familiar *is* the domain; there is no separate "role" object.
- **Job:** one goal a Familiar works until it ends.
  - A job is one dispatched chat in a space, running in its own worktree.
  - A card job ends in a PR (or stuck).
  - A non-card job (R30) ends in a report in the thread, or a PR when it changed code.
  - Jobs are internal: you see them as chats, not as a separate list.
- **Thread:** the Familiar's one ongoing Hub conversation (R25). You talk to it there, and it reports there.
- **Hand-off:** a card one Familiar files for another domain, routed like any card (R32–R34). It is the only way Familiars coordinate.
- **Ask:** something only you can do, which lands in Needs you (R14, R10). An ask never blocks a running job mid-flight: the job hands the ask back and either finishes the rest or parks (§6.3).

## 2. Domain files

Path: `~/.kleron/familiars/<familiar-id>.md` (R21). Kleron seeds Vivi and Cid on first run, plus the two switched-off domains (R18).

```md
---
id: vivi
name: Vivi
avatar: { species: frog, color: orange, accent: yellow }
outcome: Keeps main green and your open PRs moving.   # Jev routes on this line
on: true
triggers:
  - agent-todo          # takes cards routed from Agent To Do
  - ci-failed           # a failing check on main or on its own branches
  - pr-activity         # review comments, failing checks, conflicts on open PRs
  - schedule: 'mon 09:00'   # weekly dependency and branch hygiene
agent: null             # optional brand/model; null uses the routing default
---
# Playbook

How Vivi works its domain, in plain prose: what "green" means here, what to try
first, when to hand back.
```

- **Triggers** come from a small built-in vocabulary (*proposed*): `agent-todo`, `ci-failed`, `pr-activity`, `issue-opened`, `release-tag`, `board-change`, and `schedule: '<days> <HH:MM>'`. No filters or match rules (R6).
  - A schedule may name the playbook section its slot's job works, on the next line: `section: Monday hygiene` (WS37-18). Without one, the job is told to do what the playbook says for that schedule.
- **Familiars never write these files** (R3). They propose a diff that you accept: in the thread, or in Needs you for a new domain (R11).
- Removing a file removes the domain. Switching one on past the cap is refused with "switch one off first" (R7).
- Shipped defaults and their playbooks:
  - **Vivi** (Development): keep main green, mind your open PRs, weekly dependency and branch hygiene, and work Agent To Do cards that are code.
  - **Cid** (Project management):
    - a morning pass across live spaces, which is the brief (R22);
    - keep the board honest: cards whose PRs merged, stale In Progress, missing acceptance criteria;
    - turn a ready spec into draft cards for you to accept;
    - work Agent To Do cards that are PM work.
  - **Off by default:**
    - App QA and design: Preview smoke after changes, token and contrast drift.
    - Docs and releases: docs follow code, release notes on a tag.
    - Their Familiars are TBD.

## 3. The board

- **Agent To Do** is a new column (`agent-todo`) between To Do and In Progress (R5). It is added for new projects, and once to existing boards.
- **Routing (R9, R10):**
  - When a card enters Agent To Do, Jev gets the card (title, body, labels, workstream) and every switched-on Familiar's `outcome` line.
  - It returns `{ familiar, confidence, reason }`.
  - Above the threshold, the card is claimed: the avatar and reason show on it.
  - Below the threshold, Needs you gets one ask offering the top two Familiars.
  - Dragging a card onto a Familiar's strip tile (or onto its avatar on the card) assigns it directly.
- **Pickup:** a claimed card waits in Agent To Do until its Familiar is free (R7). It then moves to In Progress with the avatar.
- **Lifecycle (R27):**
  - The PR opens → In Review.
  - Your merge → Done, picked up by the existing GitHub poll.
  - Stuck → back to Agent To Do with a note on the card, and an ask in Needs you.
- Non-card jobs never touch the board (R30).
- **UX: mock pending:** the column, a claimed card, a routing ask, drag-to-avatar.

**As built (WS37-5):**
- The column came with board version 3. A v2 board gains it once, before In Progress. A v3 board you removed it from stays as you left it.
- Routing is level-triggered (`SquadRouting.sweep`). Each board change in a live space compares the board with its open routes, so a quit mid-route, a card dragged out or a `git pull` all settle the same way. Routes are rows in `squad.db` (`squad_routes`). They are kept after they close, and your answers (`by: 'you'`, with the two options) are the routing-memory input for P2.
- **Candidates:** switched-on Familiars within the domain cap, whose triggers include `agent-todo`. When there's only one, it claims the card with no Jev call. When there are none, the card waits as "Not routed" until one switches on.
- **Jev has no free-text answer.** Its typed `choice` gives a pick and probabilities, so the reason is built from them: "Routed to Vivi (90% sure): <outcome line>". The runner-up for the ask comes from the probabilities.
- **An unavailable or failing Jev** asks you, giving the error as the reason.
- **A claim is a queued job** (`SquadHost.startJob`), so the host's caps decide when it starts. When the job starts, the card moves to In Progress.
- **A card that leaves the column before its job starts** cancels the route. The queued job is withdrawn (`withdrawJob`) and any open ask is dismissed.
- **A dismissed route ask** leaves the card "Not routed", and it isn't asked again. Drag the card onto a Familiar to hand it over.
- The route ask carries `spaceId` and `title` as well as the card id. Until Needs you lands (WS37-11), you answer it from the card's "Asked you" chip, which opens a menu with the two Familiars. `actOnAsk('do')` refuses it, because it needs a pick.
- **The drop target is the whole Familiar chip on a card**, since the avatar alone is too small to hit. A card from another column moves into Agent To Do. A card whose job has started can't be reassigned.

**As built (WS37-6):**
- **The card follows its job by edge, not by sweep.** The host reports each job state change (`onJobState`), and `SquadRouting.jobChanged` moves the card once. A level-triggered board would fight your drags. Jobs without a card return early (R30).
- **The PR opens:** a job whose last reply links a PR goes `in-review` (`prState: 'open'`), and its card moves to In Review. The chip reads "Vivi · PR #12, waiting for your merge".
- **"The existing GitHub poll"** is the host's own `pollReviews`. It runs `gh pr view <url> --json state` on each in-review job, at most once a minute (`PR_POLL_MS`), beside the pump rather than in it. A merge ends the job `done` with `prState: 'merged'` and moves the card to Done. A PR closed unmerged also ends the job, saying so, but leaves the card where it is for you.
- **No PR (owner, 2026-11-22):** a job that finishes without linking a PR (a board job, or a push that failed) ends `done`, and its card moves to In Review. The chip reads "Vivi · finished, no PR", and its tooltip names the branch the work is on. You check it and move the card to Done yourself.
- **Stuck:** after `familiar.squad.maxTries` failed attempts, or a start that can't happen (space gone, held by another instance), the host files a `stuck` ask (`raisedBy: 'host'`) and then ends the job `stuck`.
  - The card moves back to Agent To Do under a new route state, `stuck`, which is open and so holds the card against being routed again.
  - The "note on the card" is the chip's tooltip: the route reason (the three ways out) above the last error. Nothing is written into the card file.
  - **A CLI that dies counts as a failed try (WS37-17).** A Claude session that exits without Kleron asking it to (no stop, idle timeout, park or Stop), while a turn is open or background tasks are pending, reports `agent:error` naming the signal or exit code. A chat parked on background tasks counts as running in its space, so its parked reply isn't read as the job's result.
- **The ways out:**
  - `SquadHost.retryJob(jobId, hint)` is **Give a hint and retry**. The job queues again with fresh tries, and its stuck asks close. The hint is stored on the job (`hint`) and told to every later attempt. The route goes back to `claimed`, and the card moves to In Progress again once the job runs. Pickup now waits for a retried job to leave `queued`.
  - `SquadRouting.moveStuckToTodo(jobId)` is **Move to To Do**. The route closes, the stuck asks close as done, and the card's chip goes.
  - Dragging a stuck card out of the column counts as your answer too: its ask closes as done, not dismissed.
  - **Take over** is WS37-13.
  - Until Needs you and the job chat show them (WS37-11, WS37-13), the first two are the dev seams `squad:dev-retry-job` and `squad:dev-stuck-to-todo`.

## 4. Jobs

- **Start:** a trigger fires for a Familiar. The squad host checks the caps (R7, R26).
  - It then calls Hub dispatch (`kleron_space_dispatch` internals) for the target space, with `worktree: true` and an unattended permission mode (R13).
  - The prompt is assembled from the playbook, the card or event, and the matching memory (§9).
- **Names (R17):**
  - branch `<familiar>/<ws>-<n>-<slug>` for card jobs;
  - `<familiar>/<slug>` for event jobs (e.g. `vivi/fix-ci-lint-2026-11-21`);
  - the worktree folder mirrors the branch with `/` as `-`.
- **State:** a `Job` record (§10) holds the Familiar, space, card, branch, worktree, chat id, state and a checkpoint. Keep local paths, worktree bindings and chat identifiers on this host. A future handoff needs an approved summary, base revision and evidence (§6 of [[charter-kleron-cloud]]).
- **End:**
  - The job reads its outcome from the chat (the existing `dispatchOutcome`).
  - It posts one line to the Familiar's thread, linking the job chat and any PR.
  - It updates the card (R27) and writes memory (§9).
- **As built, landing (R37):**
  - **Base:** `readCard` resolves the card's workstream `integrationBranch`, and `startJob` stores it as `job.base` (squad 007). Dispatch cuts the worktree from `refs/heads/<base>`. A base that isn't a local branch fails the dispatch as lasting (`MissingBaseError`), so the job is stuck with why, not retried.
  - **Brief:** with a base, the code rules say "commit on your branch: don't push, don't open a pull request, and don't merge, whatever your playbook says about pull requests". Without one, the PR rules stand.
  - **Landing (`landJob.ts`):** when the chat reports done, `SquadHost` lands the job off the pump, one landing at a time. Tracked changes left uncommitted hold it. A job with no commits of its own is done with nothing landed. If the base moved on since the cut, the job's commits are rebased onto it first, and a conflict aborts the rebase. The base is then fast-forwarded: with `merge --ff-only` in the worktree that has it checked out (git refuses rather than touch a change of yours there), else with a compare-and-swap `update-ref`. No merge commits.
  - **After:** landed, the job is `done` with `landedOn`, its card goes to **Done**, and the thread line reads "Landed on <base>". Refused, it is stuck with the reason, and Give a hint and retry reruns it in the same worktree, so the Familiar can rebase and resolve the conflict itself.
- **Steer and take over:** a job is an ordinary chat. You can open it, type into it, or stop it like any chat.
- **Parked:**
  - When the runtime stops, park resumable jobs. Reconcile unfinished attempts and missed schedule slots before retrying. Reattaching a client must never trigger a second job or schedule occurrence (R15).
  - Over the quota reserve or the allowance: they wait, with the reason on the Familiar's tile.
- **As built (WS37-18), schedule jobs:**
  - **Firing:** each switched-on Familiar's `schedule:` is a source on the ported scheduler (`scheduler.ts`), run by `squadSchedules.ts`. Its state is one `squad_schedules` row per Familiar and schedule in `squad.db`, the same shape as the old `schedule_state`, through the shared `scheduleStateTable`. Slots are compared with that row, not with timer time, so a slot fires once across restarts and sleep. The scheduler ticks on the pump's beat (15 s) and on the OS `resume` / `unlock-screen`. It reads slots with `nextWallSlot` in the system zone, the same math as the Squad box's "Next".
  - **Which space (decided):** a slot queues **one job per live space**, through `SquadHost.startJob` with `trigger` set to the schedule. Each job covers its own space only. That matches Vivi's per-repo hygiene. For P1, Cid's morning pass was one pass per space. WS37-26 made it the single cross-space brief: one Hub job (below). A slot with no space open records an error and is not retried. Closed spaces are left alone, like Agent To Do.
  - **Missed slots (decided):** a slot missed while Kleron was quit or asleep runs **once, on launch or wake: the most recent one**, however many passed. A slot missed while Familiar was off, or while that Familiar was switched off, is skipped. These are the ported scheduler's own rules (spec-familiar §13 Q2).
  - **Pause and caps:** a paused squad or Familiar doesn't stop the slot firing. Its job parks (`parkedBy: 'pause'`) and runs on resume. A slot whose earlier job in that space hasn't ended (queued, running or parked) folds into it, so a long pause runs each schedule once, not once per slot. Caps, quota and allowance hold it like any job.
  - **The job:** its title is the section's name (else `Scheduled pass (<schedule>)`), and its branch is dated (`vivi/monday-hygiene-2026-11-23`). Its brief names the section and the space. A job a pause held before it ever ran still posts its "started" line on resume (`jobLineEvent`'s `firstStart`).
  - `squad:dev-start-job` stays as a harness seam for starting a job on cue. The app's own starts are cards, thread messages and schedules.
- **As built (WS37-26), the first space-less job: Cid's cross-space brief (U34–U36):**
  - **The seam:** a **Hub job** is a job whose `spaceId` is `HUB_JOB_SPACE` (`''`; `isHubJob`). It has no branch (`''`), no worktree, and no card. Its chat is a Hub chat (`origin: squad-job` in the Hub's db), started over `hub:dispatch-hub` (`HubChatsBackend.dispatchHub`, window side in `useHubDispatch`): there is no space to wake and nothing to cut. Main reads it from the Hub's db (`readHubJobChat`), and since the Hub sends no status report, a turn the session journal holds open (`getActiveTurn`) reads as running.
  - **Only the brief runs there (decided):** `SquadHost.startJob` refuses any other job for `HUB_JOB_SPACE`, since a card or a message is always some space's work. The brief's slot is Cid's `schedule:` whose section is `Morning pass` (`isBriefSlot`, `crossSpaceBrief.ts`). It queues one Hub job, even with no space open; every other slot still queues one job per live space. A slot whose brief job hasn't ended folds into it, as other schedule jobs do.
  - **Read-only:** a Hub job's session runs under the thread's read-only gate (`squadThreadGateFor` → `hubJobVerdict`), in the unattended mode. It gets the Hub tools (board and wiki with a `space` argument, `kleron_spaces_list`), which read cold spaces from disk without waking them, and squad memory across every space (`ANY_SPACE`, as a thread). It doesn't get `kleron_space_dispatch` or `kleron_squad_message`. The Hub refuses `kleron_squad_ask` and `_file_card`, since both need a space, so the brief says to put that under Needs you instead.
  - **Brief and facts:** the job brief asks for two parts only (`## Needs you`, `## Overnight`), with no picks and no spend line. At first launch the host adds **What the squad saw** (`briefFactsSection`). It lists the open squad asks across every space and the live spaces' chats stopped on a prompt, blocking first (stuck, spend, route, hand-off, and a waiting chat) and then oldest first. It also lists the squad's jobs that ended since the last brief (else the last 24 h): PRs opened or merged, done, and stuck, each with its PR link or card id. Cold spaces have no chat prompts to list, since only live spaces report.
  - **Delivery:** when the turn ends, its reply is kept whole in `squad_briefs` (squad `010`) and the job is `done`. Its reply names other jobs' PRs, so it is never read as `in-review`. The thread's done line carries the whole brief. `SquadSummary.brief` pins it in the Hub's Squad box while it is today's (local day), with Open job chat. Whenever the chat app is paired, `SquadConnector.say` posts it there whole, as Cid. The ntfy and OS ping is WS37-25's (`SquadPings`, `familiar.notify.brief`, off by default), and it posts no chat app line of its own for the brief, so the brief isn't posted twice.
  - The built-in Cid playbook's Morning pass now reads "one brief across every space, from the Hub". A `cid.md` seeded earlier keeps its wording, and the job brief's section governs either way.
- **As built (WS37-13), job chats:**
  - **Which chat is a job's:** a space chat whose `origin` is `squad-job`. `provideSquadJobChat` in Chat.vue follows the job (`squad:job`, refetched on `squad:changed`), and the job's parts inject it. A job can have several chats, one per attempt: only the current one (`job.chatId`) offers Stop and Take over; an earlier one reads "Earlier attempt".
  - **Header:** the avatar, the title, the state (`Running · 14m`), "<Familiar>'s job in <space> · <branch> · worktree · unattended", then Take over, Stop and Open card.
  - **Brief (U16):** a user message that starts `# Job brief` folds into a collapsed block. Its label names the sections it carries (playbook, card or message, hand-off, memory, where it got to, your hint).
  - **Notices:** hand-offs are WS37-7's widget. A hand-back is the `kleron_squad_ask` call's widget: what waits for you and a **Needs you** button while the ask is open, then "Answered". A user message sent while the job was the Familiar's reads "<Familiar> read this at its next step." Mid-turn, it waits in the chat's queue, as in §7's steering.
  - **Stop (decided):** the header's Stop, and the composer's stop or Escape while the job runs, end the job **stuck** ("You stopped it"), with a stuck ask. A stopped turn would otherwise read as done and send half the work to In Review.
  - **Take over (U14):** `SquadHost.takeOver` ends the job in a new terminal state, `taken-over`. It closes the job's stuck and spend asks (post and delete drafts stay yours), stops the turn and ends the chat's session, and takes the squad hooks out of the worktree (`releaseSquadHooks`). The next message starts a fresh session outside the unattended mode and the hard-lines gate. `SquadRouting` closes the card's route, moves it to In Progress and checks it out to the chat (`assignTaskToConversation`). The window puts the chat back on your permission mode. The job chat adopts the job's worktree into the worktrees store, so the next message works there, including after a restart (main cut it, so the window had no record of it). The header becomes "You took over from <Familiar> at <time>…", and the thread gets a "You took over" line.
  - **Stuck ending (U17):** a stuck job's current chat ends with why and the three ways out (`SquadStuckActions`). Needs you's stuck rows share it, so Take over is there too and opens the chat.

## 5. Caps (R4, R7, R26)

| Cap | Default | Enforced at |
|---|---|---|
| Domains switched on | 10, raisable (R7) | switching a domain on, accepting a new one |
| Jobs running at once | 2, raisable (R7) | job start (queue) |
| Jobs per Familiar | 1 | job start |
| Quota reserve | 80% of any subscription window | job start (existing `providerUsage`) |
| Shared allowance | `$` per week, API-billed brands only | job start, and charging during a job |
| Thread size | compacted past a token budget | thread append (R25) |
| Memory entries per Familiar | 50 | memory write (§9) |

The caps are settings with defaults and no ceilings (R7). Raising them is the user's call on their attention, quota and machine. The settings description says so plainly.

## 6. Guardrails

### 6.1 Hard lines (R3), enforced where an agent can't argue

| Line | Enforcement |
|---|---|
| Never push to main | A git `pre-push` hook installed in every squad worktree refuses any ref outside `refs/heads/<familiar>/*`, and any force-push or `--delete`. Git hooks fail **closed**: a non-zero exit stops the push. Recommend GitHub branch protection on main as well. |
| Never modify itself | The per-run shell hooks (`cli-per-run-shell-hooks`) and the file-write gate refuse writes under `~/.kleron/familiars/`, Kleron's `userData` (settings, DBs) and its install directory. |

These per-run hooks **fail open** on timeout. The pre-push hook is therefore the load-bearing control for main. The self-modification paths are also kept out of the worktree's reach by process cwd and OS permissions (*proposed*: run the agent with those paths read-only where the platform allows it).

**As built (WS37-3):**
- The pre-push hook goes in through worktree config (`extensions.worktreeConfig`, then `core.hooksPath` for that worktree only). The hooks folder lives in the worktree's private git dir. The main checkout keeps its hooks. In the squad worktree, every other hook runs the project's own, so its commit hooks still run. A force push is caught as a rewrite: the remote's tip must be an ancestor of what's pushed.
- Any session whose cwd is a squad worktree gets the hard-lines tool gate, whether it's a job or you typing into one. Like every tool gate, it answers that session's permission requests, and it allows everything that isn't a hard line.
- Beyond the paths above, the gate also protects the worktree's git dir and the repo's `config`, and it refuses `kleron_change_settings`. It refuses `--no-verify`, hook-path config changes and `GIT_CONFIG*` environment tricks.
- In dev, the "install directory" is the source checkout, so it isn't protected.
- A brand that can't be gated can't run in a squad worktree. Antigravity can since WS40-10, on `agy acp` with a Gemini API key or Vertex only. On the Google subscription its gated session refuses to start.
- The first-run copy is `BRANCH_PROTECTION_NOTE` (`shared/familiar/squad.ts`).

### 6.2 Waits for you (R14)

A command in one of these classes is refused in the job with a message telling the agent to hand it back with `kleron_squad_ask`. The job then carries on with the rest of its work. The ask lands in Needs you, and **you** do the action (one click runs it from the host) or dismiss it.

| Class | Detected by | Ask shows |
|---|---|---|
| Merge any PR | `gh pr merge`, `git merge` into a non-Familiar branch, then push | Covered by R27: the PR is in In Review; no separate ask |
| Posting as you | `gh pr comment`, `gh issue create/comment`, connector sends, email | The draft text, with **Send** |
| Spending money | Paid API calls past the subscription and reserve; the allowance hit | Why, and **Allow once** or **Raise allowance** |
| Deleting | `git push --delete`, card or doc deletes, `rm` outside the worktree | What would go, with **Delete** |

The existing git and shell parsers (`policy/git.ts`, `policy/shell.ts`) do the detection. No tiers, classes table, grants or MCP trust.

### 6.3 Everything else

It runs, and it is visible afterwards:
- the job chat;
- the audit log (`audit.ts`);
- the thread line;
- for card jobs, the PR.

## 7. The Hub and the strip

- **Strip (R24):** the Familiars sit as tiles in the bottom section of the Spaces strip, apart from spaces.
  - A tile shows the avatar, plus a state: idle, working (with the job's short title), waiting (cap or quota), or needs you (badge).
  - Clicking a tile opens the Familiar's thread.
  - A tile is a drop target for cards (R9).
- **Thread (R25):**
  - Each Familiar has one Hub chat, kept in the Hub's chat DB with `origin: { kind: 'squad', familiar }`.
  - You talk to it there. Its job starts, ends and asks appear there as compact lines linking the job chats.
  - `@name` in the main Hub chat routes there (R12).
  - "Recent work" is a filtered view of its job chats (R23).
- **As built (WS37-8):**
  - **The thread** is a Hub chat titled with the Familiar's name, created the first time it's needed, on the Familiar's brand when that brand is runnable. The window owns its messages, as with every chat, so the windowed sort order holds. Main gives its turns the Familiar's steer (who it is, its outcome, its playbook, its last 8 jobs) through the same per-brand path as the mode steer (`sessionSteer`), and a read-only tool gate (`squadThreadGateFor`): reads and Kleron tools pass; file writes, writing shell commands and `kleron_change_settings` are refused with a pointer to `kleron_squad_start_job` (thread-only, takes the space and the message or a card id). A brand that can't be gated can't run a thread.
  - **Job lines** go main → window on `squad:thread-line`. They are posted on queued → running (a resume after a park posts none), in-review, done, stuck, every hand-back ask but stuck (the stuck line says it), and a steer. Each is a system row with a `squad-job-line` part, holding the job chat id, the space, the branch and the PR. The thread's next turn is told of the lines since its last reply.
  - **`!name …`** (not `@`, which stays the file mention; owner's call) in a Hub chat, another Familiar's thread, or the old Familiar rail goes to that Familiar's thread. It's deterministic, in the composer, and `!` at the start of a message lists the switched-on Familiars. The Hub agent doesn't run for it. The Hub chat keeps your message and a route card (`squad-route` part) that reads the reply live from the thread and names who answered. An unaddressed message is the Hub agent's call: Hub chats get a steer naming the squad and `kleron_squad_message`, which Jev routes (`SquadRouting.routeMessage`: the sole Familiar on, else Jev above `routingConfidence`, else a pick between the two best on the card). Main asks the window to deliver it over `squad:deliver`.
  - **Steering (U15):** while the Familiar has a running job, a thread message (typed there, or routed there) goes to the job chat exactly as typing there would: mid-turn it joins that chat's queue, so it lands at the turn's end rather than mid-step. The thread keeps your message and a "Steered" line.
  - **Compaction (R25):** after a thread turn ends or a line lands, past `familiar.squad.threadTokenBudget` (30k, hidden until the Squad tab), the oldest talk is folded into one "Earlier in this thread" summary from a cheap tool-less model (`hostCompletion`), falling back to a plain list of what you said. The newest talk is kept up to half the budget. Job lines are never folded. The CLI session isn't reset: its own compaction bounds the agent's context.
  - **Recent work** is `squad:jobs` (the Familiar's jobs, newest first) and the steer's list. Nothing new is stored.
  - **Open <name>'s Thread** is in the palette for each Familiar that's switched on. A thread shows a header (avatar, state, outcome, Open job chat) and its own empty state.
- **Needs you (R23):** squad asks join the existing cross-space list. Inline actions are Send, Delete, Allow once, pick a Familiar, Open job.
- **As built (WS37-11):**
  - `squad:asks` serves the open asks as `SquadAskView`s: the ask, its Familiar, its job and the space it's credited to (the job's, or a route ask's card's). The renderer's `squadStatus` store reads it in the same refresh as the tiles' statuses, so the tile badges and the Needs you count come from one snapshot. The old Familiar approval rows are gone from Needs you; the `approval` attention kind stays until the old engine is retired.
  - Order (U2): a collapsible group per Familiar in the strip's order, then the routing asks under a split icon, then your chats' prompts. Within each, oldest first. A row with a job chat opens it.
  - Actions: `post` Send, Edit (Send then posts your text) and Dismiss; `delete` Delete and Keep; `spend` Allow once, Raise allowance (a popover that sets `familiar.squad.allowanceUsdPerWeek`, still hidden in Settings) and Wait (dismisses; the job waits for a raise or a new week); `stuck` Give a hint and retry and Move to To Do (Dismiss for a job with no card); `route` one button per Familiar offered; `handoff` File it and Dismiss.
  - A stuck ask a running job hands back itself is a note: it shows Got it, since there's nothing to retry yet. Take over joined the stuck rows with WS37-13 (§4).
  - A raise pumps the squad at once, and a job that launches answers its host-raised spend ask.
  - The dev seams `squad:dev-asks`, `squad:dev-act-ask`, `squad:dev-retry-job` and `squad:dev-stuck-to-todo` became `squad:asks`, `squad:act-ask`, `squad:retry-job` and `squad:stuck-to-todo`.
- **As built (WS37-12):**
  - **The Squad box** (`hub/HubSquadBox.vue`) replaced `HubFamiliar` under Needs you, so the old Familiar inbox is gone from the Hub. It shows a line per switched-on Familiar (avatar, name, the job's title, needs-you count, paused, the wait reason, or idle with its next-up count), the next schedule, the allowance meter, the quota meter, and Pause squad / Resume squad. Its cog opens the Squad settings tab (WS37-14), and it carries the column's collapse button.
  - **Data:** `squad:summary` serves a `SquadSummary`, built by the pure `squadSummary` in `squadStatus.ts`. It holds the squad pause (since when, and how many jobs it parked), this week's paid spend against `allowanceUsdPerWeek` (resetting Monday 00:00) with the per-use jobs that wait on it, the busiest live window across the subscription brands the switched-on Familiars run on, and the next schedule trigger. A Familiar with no `agent` reads Claude's meter, but the host doesn't hold it on quota, so it's never listed as waiting. The `squadStatus` store fetches the summary in the same refresh as the statuses and asks, and refetches it on `usage:update` and on an allowance or reserve change.
  - **Banner (U18):** the box shows one reason at a time: your pause first, then a spent allowance with jobs waiting (with **Raise**, the same `RaiseAllowancePopover` as Needs you's spend ask), then the Familiars a window past the reserve holds. The peek keeps its per-Familiar wait banner.
  - **Pause:** `squad:pause` with no `familiar` pauses the whole squad. A squad pause puts a pause button above the strip's Familiar tiles, and clicking it resumes. Pauses live in `squad_pauses`, so they persist across restarts; `SquadStore.pausedAt` reads the time. Per-Familiar pause stays in the peek and popover (`useFamiliarControls`).
  - **Off (U12):** with `familiar.enabled` off, the box shows **Activate Familiars**, which opens the first-run card as a modal (WS37-14).
  - **Next:** the next schedule slot, which WS37-18's scheduler fires (§4).
- **As built (WS37-14):**
  - **First run (U10, U12):** `hub/SquadMeet.vue` is the "Meet your squad" body. Each Familiar has a switch, its outcome, and what it watches (`describeSquadTrigger`). Under them are the never and waits-for-you lines (`SQUAD_NEVERS`, `SQUAD_WAITS_FOR_YOU`), the weekly allowance and `BRANCH_PROTECTION_NOTE`. Picks stay in `useSquadDraft` until **Start the squad**. Start writes switch-offs first, then switch-ons, then the allowance, then `familiar.enabled`. **Not now** writes nothing.
    - The onboarding wizard had no Familiar step left to replace, so the card is a new **Squad** step after Agents. Its Next and Skip read Start the squad and Not now. It shows only when the picked mode is Advanced, since `familiar.enabled` is `{ min: 'advanced' }`.
    - The Squad box's **Activate Familiars** opens the same body in `hub/SquadActivateModal.vue`.
  - **The squad list (U7, U9):** `hub/SquadList.vue` lives in the new **Squad** settings tab (`SettingsSquad.vue`, section `squad`), and the Squad box's cog opens that tab, now even while the squad is off.
    - Each row has the switch, a Built in badge, and a menu: Open thread (disabled while the squad is off), Edit domain file (`useOpenDomainFile`, shared with the peek), Change look, Reset to built-in, Remove. Reset and Remove ask first.
    - The header menu's **Restore removed built-ins** restores them all, each on while there's room under the cap, else off.
    - Files that don't load are listed with why, and a built-in's can be reset.
    - **Change look** reuses `FamiliarAvatarPicker`, now props-driven (`look`, `save`, `tones`). It hides Tone for the squad (R29) and writes the file's `avatar:`.
  - **Reads while off:** the list goes through `squad:list` and the write channels (`squad:set-on`, `set-look`, `reset-built-in`, `remove`, `restore-built-ins`, `domain-file`, all moved to `installListIpc` in `squadMain`). They use the running roster, or a cold `SquadRoster.prepare()` (seed and load, never watched) while the squad is off. A cold write broadcasts `squad:changed` itself.
    - `SquadRoster` gained `resetBuiltIn` (keeps the switch), `setAvatar`, `list()`, and an `on` argument on `restoreBuiltIn`.
    - Its frontmatter rewrites go through one `withKey`, which replaces a block value's indented lines too, and they refuse an edit that wouldn't load.
    - The list lives in the `squadStatus` store (`list`), refetched with the statuses.
  - **Caps (R7):** main refuses a switch-on past `maxDomains` with "Switch one off first, or raise the cap in Settings" (`DOMAIN_CAP_HINT`). The list and the first-run card disable the switch with the same hint.
    - Remove is refused while the Familiar has an open job.
    - Every `familiar.squad.*` key moved to the `squad` group, unhidden, in the Squad tab. The caps' descriptions call them defaults you can raise at your own risk.
- **Brief (R22):** Cid's morning pass posts to Cid's thread, and the Hub can pin today's. As built (WS37-26): the Squad box pins today's brief above the Familiar lines, open until you fold it (§4).
- **UX: mock pending:** strip tiles and their states, the thread, a job line, the ask cards in Needs you, the Hub with the squad present.

## 8. Off-desk (R20)

- **ntfy:** needs-you and done pings, through WS34's notification layer.
  - **As built (WS37-25):** one event set, `familiar.notify.needsYou/brief/done/stuck` (Settings → Squad → Pings), drives ntfy, the OS notification and the chat app. Only needs-you is on (U32). A stuck job's ask goes out under Stuck or Needs you, and every other ask goes under Needs you. Done is a job that finishes on its own (running → done or in-review), not your merge, and Brief is Cid's morning pass finishing. Pings go through `notify()` as the `familiar` type, so `notifications.ntfy.familiar` and the ntfy `when` still apply. They never fire while a Kleron window has focus. A push names the Familiar and the space, never the job or ask (N7). A click opens Needs you for an ask, or the Familiar's thread for done and brief. Done and brief also post a line in the chat app as the Familiar. The old switches and WS37-15's `familiar.connector.events` aren't carried over.
- **Discord:** the existing transport (`connectors/discord/gateway.ts`, `rest.ts`).
  - `@vivi …` in the paired channel routes to Vivi's thread.
  - Asks post with buttons.
  - Each Familiar posts as itself. Chat replies go through a channel webhook with the Familiar's name and avatar, and asks post from the bot with the Familiar as the embed author, so the buttons work (U30).
  - **As built (WS37-21):**
    - **Hosting:** the squad runs the old `ConnectorHub`, pairing and Discord adapter itself (`squadMain` → `squadConnector.ts`). The pairing, thread map and floors moved to squad.db (squad `008`), with the queries shared through `connectors/connectorTables.ts`. Settings → Squad → **Chat app** has the switch, the bot token, Connection, Pairing (Pair, Send test, Unpair) and Answer Asks.
    - **One webhook per Familiar** in the paired channel, made on pairing, on each fresh session and when a Familiar is switched on. It is reused after that, and its avatar is re-uploaded when the look changes. If someone deletes one in Discord, it is made again.
    - **Avatars:** Discord can't draw the kit's SVG, and Kleron serves nothing. The window rasterizes each Familiar's look (the idle badge crop, 256 px PNG, `rasterizeAvatar.ts`) and hands it to main (`squad:avatar-renders`). Main uploads it once as that webhook's avatar, and **Discord's own CDN** then serves it (`cdn.discordapp.com/avatars/<webhook>/<hash>.png`). That URL is also the embed author's icon on the bot's posts.
    - **Fallback:** the invite asks for Manage Webhooks and Embed Links. Without Manage Webhooks, each Familiar posts from the bot with an embed author (name only, since there is no uploaded avatar to point at). The channel is told why once a session, and webhooks are tried again 10 minutes later.
    - **Asks:** with `needs-you` in `familiar.connector.events`, each open ask raised since pairing is posted once, with Needs you's buttons per kind when `answerAsks` is on: route (each option), Send, Delete/Keep, Allow once/Wait, Keep it/Forget it, File it, and Move to To Do for a stuck card job. Edit, Raise allowance, Give a hint and Take over need the desktop. A press calls the same `actOnAsk`, `routing.answer` and `moveStuckToTodo` as Needs you. The message then loses its buttons and says "**Sent** by @you from Discord, 14:02" or "**Dismissed** by you in Kleron, 14:02". With `answerAsks` off, asks post without buttons and point at Needs you.
    - **Merges:** there is still no merge ask. Per §6.2 a merge is "covered by R27", since the PR waits in In Review, so U31's "merges included" has nothing to answer yet. A merge ask with a Merge button is an open decision.
    - The slash commands (`/tell`, `/status`, `/pause`, `/resume`) are still registered, but they only reply that they aren't wired to the squad yet. `@name` messages are WS37-24.

## 9. Memory (R19)

Memory is small typed entries, stored per Familiar plus a shared "about you" scope, in `~/.kleron/familiars/memory/<scope>/<id>.md`, one markdown file per entry (U23). The frontmatter holds `type`, `scope`, `keys`, `summary`, `usedAt` and `createdAt`, and the body is the markdown body.

```ts
interface MemoryEntry {
  id: string
  type: 'preference' | 'convention' | 'fact' | 'lesson'
  scope: { kind: 'you' } | { kind: 'space'; spaceId: string } | { kind: 'familiar'; familiar: string }
  keys?: string[]        // paths, workstream tags, labels
  summary: string        // one line
  body?: string          // short, capped
  usedAt?: number
  createdAt: number
}
```

- **Load:**
  - A job gets the entries whose scope matches its Familiar and space, plus "you". Of those, it keeps the ones whose keys overlap the card's workstream, labels or touched paths.
  - Over about 1.5k tokens, it sees summaries only and pulls bodies by tool (U25).
  - Nothing is combed in bulk.
- **Write:**
  - At a job's end, the Familiar adds or updates entries.
  - At the cap it must merge or retire one first, and entries unused for 20 jobs are offered for retirement (U24, U26).
  - "About you" entries are proposed, and you accept them (R3).
- **Harness memory:** `CLAUDE.md`, `AGENTS.md`, Claude auto memory and Codex memories still load in every job chat, through its CLI. The squad never copies repo conventions into its own memory. It proposes an edit to those files instead.
- **As built (WS37-22):**
  - **Brief:** a job's memory joins its brief when it first launches (`SquadHost.launchBrief`), so it reads memory as of its start, and retries keep that brief. A `## Memory` section before "How this job runs" lists the matched entries as `id · type · summary` lines up to about 6,000 characters (~1.5k tokens), then counts the rest, and points to `kleron_squad_recall`. Nothing matched: no section. Card keys are the card's workstream and labels.
  - **Nudge:** the brief ends with `## Before you finish`: remember what you learned, never copy what `AGENTS.md`/`CLAUDE.md`/CLI memory already say (propose the edit in the last message instead), and the Familiar's own notes unused for 20 or more of its jobs, to merge or retire without asking. "Unused" counts the Familiar's jobs started since the note was last recalled, or written. It is a section of the brief, not a follow-up turn.
  - **Space notes (decided):** Familiars now write space notes too: `scope: "space"` lands at once, outside the cap, in the job's space or, from a thread, the space it names. A Familiar may update or retire one it sees. They were hand-edited only before.
  - **Threads (U28):** the thread steer lists the same lines for "about you", the Familiar's own notes and every space's (labelled with the space's name), regardless of keys, and says how to keep what the owner says. The steer is the session's system prompt, so it survives the thread's compaction and the CLI's own. Notes written mid-session show from the next session. `kleron_squad_remember` and `kleron_squad_recall` open to the thread (`gateSquadMemory`); the remember tool takes `space` there.

## 10. Data shapes (draft)

```ts
type FamiliarId = string                       // file stem: 'vivi'

interface Familiar {
  id: FamiliarId
  name: string
  avatar: { species: string; color: string; accent?: string }
  outcome: string
  on: boolean
  triggers: SquadTrigger[]
  agent?: string | null
  playbook: string                           // markdown body
}

type SquadTrigger =
  | 'agent-todo' | 'ci-failed' | 'pr-activity' | 'issue-opened' | 'release-tag' | 'board-change'
  | { schedule: string; section?: string }

type JobState = 'queued' | 'running' | 'in-review' | 'stuck' | 'done' | 'parked'

interface Job {
  id: string
  familiar: FamiliarId
  spaceId: string
  cardId?: string
  trigger: SquadTrigger | 'message'
  branch: string
  worktree: string | null
  chatId: string | null
  state: JobState
  waitReason?: string
  checkpoint?: { summary: string; at: number }   // portable for hand-off (R15)
  prUrl?: string
  costUsd: number
  createdAt: number
  endedAt?: number
}

type SquadAsk =
  | { kind: 'route'; cardId: string; options: [FamiliarId, FamiliarId] }
  | { kind: 'post'; jobId: string; target: string; draft: string }
  | { kind: 'delete'; jobId: string; what: string }
  | { kind: 'spend'; jobId: string; why: string; usd?: number }
  | { kind: 'stuck'; jobId: string; note: string }
  | { kind: 'domain'; draft: Familiar }          // a new domain to accept (R11)
  | { kind: 'memory'; entry: MemoryEntry }     // an "about you" entry to accept
```

**Settings:**
- the `familiar.squad.*` keys: `maxDomains`, `maxConcurrent`, `allowanceUsdPerWeek`, `quotaReserve`, `routingConfidence`;
- tier metadata per WS24. *Proposed:* minTier `advanced`, as Familiar today.

### 10.1 Today's `familiar.*` settings (*proposed*, U7)

| Fate | Keys |
|---|---|
| **Keep** | `enabled` (the squad's master switch), `closeToTray`, `keepAwake`, `startAtLogin`, `githubToken`, `linkPreviews.enabled`, `desktopNotifications`, `push.enabled/server/topic/token`, `connector.enabled/provider/discord.token/telegram.token`, `catalogRefresh.enabled`, `events.dailyCap` |
| **Convert** | `maxConcurrentRuns` → `squad.maxConcurrent`; `defaultDailyCapUsd` → `squad.allowanceUsdPerWeek`; `runTimeoutMinutes` → `squad.jobTimeoutMinutes`; `chain.retries` → `squad.maxTries` (3, U17); `chain.checkTimeoutMinutes` → `squad.checkTimeoutMinutes`; `brief.time/weekdays` → the schedule trigger in `cid.md`; `push.approval/brief/finished/parked` and `connector.approval/brief/finished/parked` → one event set (needs you, brief, done, stuck); `connector.allowApprove` → answering asks from Discord |
| **Drop** | `name`, `role` (each Familiar's file has its own), `approvalExpiryHours`, `maxApprovalResumes`, `filing.timeoutMs`, `chain.maxCoordinatorTurns`, `summary.hostFallback`, `summary.quietMinutes`, `timeline.liveDefault`, `brief.enabled` (Cid's switch replaces it), `connector.detail` |

## 11. Code reuse (R16)

See [[explore-familiar-rethink]] §3 for the survey.

- **Ported:**
  - the scheduler, `github.ts` and `worktree.ts`;
  - `policy/git.ts` and `policy/shell.ts`, now as detectors for §6.2;
  - the Discord gateway and REST client;
  - `events/ghInbound.ts`, `events/release.ts`, and the CI poll core;
  - ntfy push, attachments, link previews, `audit.ts`, and the upkeep runners as playbook tools;
  - the avatar system ([[spec-familiar-avatar]]) and close-to-tray uptime.
- **Built on:**
  - Hub dispatch and result;
  - Needs you;
  - chat permission modes and worktree isolation;
  - per-run shell hooks;
  - Jev (the delegate router's typed decision);
  - `providerUsage` for the reserve.
- **Deleted at parity (P3):**
  - accesses, directives and filing;
  - tiers, grants, MCP trust and the approvals layer;
  - proposals, chains (coordinator, supervisor, land), and `cards.ts`;
  - the brief engine;
  - the Familiar panel's Policy, Directives and Runs tabs, and `familiar.db`'s concept tables.

## 12. Phases

1. **P1: Core** (cut 2026-11-21 as WS37-1 to WS37-16). P1 triggers are `agent-todo`, `schedule` and messages; the event triggers come in P3.
   - WS37-1: Squad foundation: Familiar files, shared types and squad settings
   - WS37-2: Squad host: jobs on Hub dispatch, caps and portable job state
   - WS37-3: Hard lines: pre-push hook and the self-modification gate
   - WS37-4: Hand-backs: kleron_squad_ask and the merge, post, spend and delete detectors
   - WS37-5: Agent To Do column and Jev routing with the ask-once fallback
   - WS37-6: Card lifecycle: PR to In Review, merge to Done, stuck after three tries
   - WS37-7: Hand-offs between Familiars: file into Agent To Do, depth of one
   - WS37-8: Familiar threads in the Hub: @name, routed messages, job lines and steering
   - WS37-9: Familiar tiles in the Spaces strip with the hover peek
   - WS37-10: Click popover: a Familiar's thread without leaving your space
   - WS37-11: Squad asks in Needs you, grouped by Familiar
   - WS37-12: Squad box in the Hub and pausing the squad or one Familiar
   - WS37-13: Job chats: job header, job brief and Take over into your own chat
   - WS37-14: First run and the squad list: onboarding step, Activate Familiars, Squad settings tab
   - WS37-15: Switch Familiar over to the squad: settings migration, old panel and approvals retired
   - WS37-16: P1 acceptance: a week with Vivi and Cid
2. **P2: Memory and reach.**
   - Schema-fied memory (U23 to U29).
   - ntfy pings and Discord with per-Familiar identity (U30 to U33).
   - Cid's morning pass as the cross-space brief (U34 to U36).
   - The shared allowance and its Hub readout shipped in P1 (U22).
   - Cards branch off `ws37/p2-integration` (U37), with no mocks (U39):
   - WS37-19: Squad memory store: entry files, remember and recall tools, cap in main
   - WS37-20: Jev routing learns from your answers: few-shot from squad_routes, threshold 0.67
   - WS37-21: Discord per-Familiar identity: webhook replies, bot asks with buttons for every ask kind
   - WS37-22: Memory in jobs and threads: brief summaries, end-of-job nudge, silent retirement
   - WS37-23: Memory section in the Squad settings tab: list, open in editor, delete
   - WS37-24: Discord @name messages route to the Familiar's thread and mirror the reply back
   - WS37-25: ntfy squad pings: one event set, only "needs you" on by default
   - WS37-26: Cid's cross-space brief: one Hub job, needs-you plus overnight results, pinned and posted
   - WS37-27: P2 acceptance: a week with memory, Discord and the morning brief
3. **P3: Port and retire.**
   - The event triggers (`ci-failed`, `pr-activity`, `issue-opened`, `release-tag`).
   - The off-by-default domains, and drafting a domain from a sentence (R11).
   - Delete the old engine and UI, and migrate or drop `familiar.db`.
4. **P4 — Explicit handoff.** Require the receiving host to confirm eligibility and accept a recoverable handoff before the coordinator transfers a shared claim. Retain the original work until receipt. Closing Desktop, losing connectivity or viewing a Detached Space never transfers ownership (R15).

## Open questions

1. ~~**UX:** mocks for §3 and §7 before any card is cut.~~: P1 cut after mocks; P2 skips mocks (U39).
2. ~~The Jev confidence threshold, and how a routing answer is stored as memory.~~: routing answers settled as few-shot (U29), threshold 0.67 (U38).
3. ~~The thread's compaction mechanism and token budget.~~: built in WS37-8 (30k threadTokenBudget).
4. ~~Existing users' Familiar data~~: dropped (U11).
5. ~~The Familiars for the two off-by-default domains.~~ Settled as Eiko and Cecil (U8).
6. ~~Discord per-Familiar identity: channel webhooks, or one bot with an embed per Familiar?~~: settled (U30).
7. Release line: which version WS37 targets, and whether its P1 replaces the old Familiar behind a flag until P3.
