---
title: 'Explore: Rethinking Familiar'
created: '2026-11-21T13:00:00.000Z'
updated: '2026-11-21T13:00:00.000Z'
---
# Explore: Rethinking Familiar

**Status:** exploration, 2026-11-21. The decisions moved into [[spec-familiar-squad]] (WS37), which is now the source of truth; this doc keeps the reasoning and the landscape.
**Why:** Familiar was designed as a guarded worker: every action classed, tiered and approved. It was meant to be an autonomous agent that acts on your behalf. Starting with heavy guardrails produced most of the complexity: accesses, directives, filing, 19 classes × 4 tiers, run-kind layers, one-shot and standing grants, MCP trust, approval resume loops, the chain coordinator and supervisor. The WS31 hardening work is parked. `ws31/policy-review` (WS31-100) is unmerged.

## Owner direction so far

- **Owner:** closer to Grok Bot than to the current Familiar. One Familiar, not a fleet of bots.
- **Owner:** "directives" don't map to how people think about work. Replace them.
- **Owner:** rethink it, don't just cut features. Decide what code to reuse, and build on the Hub and Spaces.
- **Owner:** it acts on your behalf anywhere Kleron reaches. The Hub is where you meet it, not where it is confined.
- **Owner:** hard lines so far: it never pushes to main and never modifies itself. Both need more exploration (§4).
- **Owner:** what it should do day to day is unknown. Find out by exploring, while keeping Kleron's ideology: local-first, solo developer, your own agent CLIs.
- **Owner:** it should ship with solid defaults grounded in what Kleron is for: app design and development, project management, and so on (§7).
- **Owner:** Kleron is distributed as a build from a private repo, so "the Kleron source" is not a user concern. "Modifies itself" means its own configuration and install (§4).
- **Owner:** "Job" as the top-level unit is questionable. Explore goal-oriented archetypes, and whether those mean more than one Familiar (§5).

## Decisions (interview)

| # | Decision |
|---|---|
| R1 | **Owner:** the top-level unit is a **responsibility**: an outcome Familiar owns. Think of it as a *domain* ("main stays green", "the board stays honest"), not a role. |
| R2 | **Owner:** no simulated company of agents with job titles, no org chart, no hierarchy. |
| R3 | **Owner:** hard lines: never push to main, never modify itself (§4). |
| R4 | **Owner:** the main guardrail is against **ballooning**, in the spirit of the 80% quota reserve: Familiar must stay small and bounded, never a fleet or a swarm. |
| R5 | **Owner:** the kanban board gains an **Agent To Do** column. To Do becomes the human's to-do. Agent To Do is the slush pile the squad picks from. A card shows the avatar of the domain working it. This replaces the manual flow of dragging a card to In Progress, then into the chat composer, then sending it. |
| R6 | **Owner:** no up-front routing config. Rules, match lists and per-domain filters were the first design's foot-gun. The squad decides which domain takes a card. |
| R7 | **Owner:** hard caps, all four: about 5 domains on at once; about 2 working at once; nothing new starts past the 80% quota reserve; one job per domain at a time. |
| R8 | **Owner:** each domain is **its own Familiar**: name, avatar, memory, and you can talk to it directly. Peers only: only you create them, and they never spawn others or direct each other. |
| R9 | **Owner:** the app routes, not a persona. Jev's typed choice picks the domain for a card from each domain's one-line description, and the reason shows on the card. Dragging a card onto an avatar overrides the pick. |
| R10 | **Owner:** when Jev isn't confident, the inbox asks once, offering the top two domains. The card waits in Agent To Do. Your answer goes into routing memory. |
| R11 | **Owner:** Kleron ships a default set of domains. You add one by describing it in a sentence: a familiar drafts the rest and you accept. Domains can be **switched off and removed**. |
| R12 | **Owner:** in the Hub, `@name` talks to one Familiar. An unaddressed message is routed like a card, and the reply names the Familiar that answered. |
| R13 | **Owner:** jobs run unattended in an isolated worktree, with no prompts mid-job. Hard lines are enforced by hooks (pre-push, shell). Everything else runs and is reported. |
| R14 | **Owner:** besides the hard lines, four things always wait for you: **merging any PR**, **posting as you** (comments, issues, messages others read: familiars draft, you send), **spending money** beyond subscriptions and the reserve, and **deleting** (remote branches, cards, docs, files outside the worktree). |
| R15 | **Owner:** closing the window keeps the squad working from the tray; quitting parks its jobs. Design so that a job can later be **handed off to a Detached Space** (spec-hub P4/P5: an SSH host such as an always-on laptop or a homelab) when the desktop quits: its worktree is copied over and the job resumes there. A job's state must therefore be portable: the branch, the worktree, and a checkpoint record. |
| R16 | **Owner:** build a new, small core on Hub dispatch. Port the reusable engines (§3). Delete the old engine once the new one reaches parity for what is used. |
| R17 | **Owner:** a job's branch is `<familiar>/<ws>-<n>-<slug>` (e.g. `otter/ws9-4-dock-tabs`), and its worktree folder is `otter-ws9-4-dock-tabs`. The pre-push hook lets a Familiar push only its own `<familiar>/*` branches. A collision takes a `-2` suffix. No UUIDs. |
| R18 | **Owner:** domains switched on by default: **Development** and **Project management**. App QA and design, and Docs and releases, ship switched off. |
| R19 | **Owner:** each Familiar keeps its own notes, and all of them share an "about you" file. Repo conventions become proposed `AGENTS.md`/`CLAUDE.md` edits. **Owner:** memory is schema-fied so a Familiar never combs one big file (§6, shape *proposed*). |
| R20 | **Owner:** ntfy carries "needs you" and done pings. Discord is for `@`-messaging a Familiar and answering its asks, and each Familiar posts as itself. |
| R21 | **Owner:** each domain is a markdown file in `~/.kleron/familiars/<familiar>.md`. The frontmatter holds name, Familiar, the one-line outcome used for routing, triggers and on/off; the body is the playbook. The folder is global, outside every repo. Anything squad-related that lands in a project's `.kleron/` is gitignored by default for new projects. |
| R22 | **Owner:** there is no separate brief engine. The brief is the Project management domain's morning pass, written from the other Familiars' job logs. |
| R23 | **Owner:** asks join the Hub's existing cross-space **Needs you**; there is no separate Familiar inbox. Every job is a chat conversation, so finished work *is* those chats. "Recent work" is just a list of the squad's job chats with their outcome (a PR link, done, stuck), not a separate feed store. |
| R24 | **Owner:** the Familiars are tiles in the **Spaces strip**, in its bottom section where the single Familiar button sits today, kept visually apart from spaces. A tile shows the Familiar's state (working on X, idle, needs you) and opens its thread. |
| R25 | **Owner:** each Familiar has **one ongoing Hub thread**: you talk to it there and it reports there. Each job is a separate chat in its space, linked from the thread. The thread compacts itself so it stays bounded. |
| R26 | **Owner:** **one shared allowance** for the whole squad, on top of the 80% reserve. Familiars draw from it, and the Hub shows what's left. |
| R27 | **Owner:** a card is done like this. The Familiar opens a PR, and the card moves to **In Review** with its avatar. Your merge moves it to **Done** automatically. A stuck job returns the card to Agent To Do with a note and puts it in Needs you. |
| R28 | **Owner:** **build the core directly**, with no prototype phase. §8's dogfood becomes using P1 itself. |

## 1. Landscape (as of 2026-11)

| Product | Trigger | Where it works | Output | Memory | Guardrails |
|---|---|---|---|---|---|
| [Grok Bot](https://x.ai/news/introducing-grok-bot) (xAI, Aug 2026) | Always on; you hand it work | Its own cloud computer, shared by your bots | Work in your tools | Learns a task you demonstrate once and saves it as a template | Isolation; inherits whatever logins you give it |
| [Claude Code Routines](https://code.claude.com/docs/en/routines) (Apr 2026) | Schedule, API, GitHub event | Anthropic cloud | PRs, messages | Repo CLAUDE.md and auto memory | Cloud sandbox, PR review |
| [Cursor Automations](https://cursor.com/docs/cloud-agent/automations) (Mar 2026) | Schedule, GitHub/GitLab, Slack, Linear, webhook | Cursor cloud agents | PRs, Slack replies; pulls a human in when needed | A memory tool that learns from past runs | Cloud sandbox, PR review |
| [OpenClaw](https://github.com/openclaw/openclaw) (open source) | A heartbeat every ~30 min that reads `HEARTBEAT.md`, plus cron and chat messages | Your machine | Actions and chat-app messages | `MEMORY.md` plus indexed transcripts; skills as markdown | Little; skill security is a known problem |
| Cloud PR agents (Devin, Codex cloud, Jules, Copilot coding agent) | Assign an issue or task | Cloud VM | A pull request | Repo instruction files | The PR is the gate |

**The pattern they converged on:** a trigger (a schedule, an event or a message) starts an agent run with tools in an isolated environment. The run ends in a PR or a message. Memory improves the next run. Guardrails come from the environment (sandboxes, branch protection, PR review), not from classifying each action and asking first.

**What Kleron has that they don't:** it is local-first and works across every project you have open (spaces). It runs your own Claude, Codex and Cursor subscriptions. Work happens in ordinary chats you can watch or take over. It knows your board and wiki.

## 2. What Kleron already has to build on

- **Hub dispatch (WS35-24/25):** `kleron_space_dispatch` wakes a space in the background and starts a normal chat there, in a worktree if wanted, under that space's own permission mode. `kleron_space_result` reads back done, failed, running or needs-you. `kleron_spaces_list` shows every space's board, branch, agents and asks.
- **The Hub inbox (WS35-22):** permission prompts and questions from every live space, with Allow and Deny right there.
- **The chat permission system:** permission modes, worktree isolation, per-run shell hooks (`cli-per-run-shell-hooks`).
- **Familiar is shut out of all of this today** (`gateHub` refuses Familiar sessions). It runs a parallel engine with its own policy gate.

## 3. Code reuse (survey 2026-11-21, approximate)

About 29k lines of main-process code sit under `src/main/familiar/`. `RunEngine.ts` alone is 7.9k lines.

- **Reuse as-is (about 5k):**
  - the scheduler and the `gh` wrapper;
  - worktree plumbing, and the git and shell command parsers (`policy/git.ts`, `policy/shell.ts`);
  - the Discord gateway and REST client;
  - the GitHub inbound and release watchers;
  - ntfy push, attachments and link previews;
  - the upkeep runners and audit parsers, the catalog diff;
  - chain checks, and chain landing text.
- **Mine for parts (about 12k):** the run lifecycle (launch, execute, resume, steer, finish), the prompt builders, the store plumbing, the event-polling core, the brief, the notifier, close-to-tray uptime, and routing and billing.
- **Likely removed (about 11k):** access and directive lifecycle, filing and the Jev directive question, tiers and grants, the approvals layer, proposals, the chain coordinator, supervisor and selection, `cards.ts`, upkeep findings triage, and the Familiar-specific Discord command and approval layer.
- **Renderer (about 12.6k):** the avatar, voice, inbox list and reading pane, and the brief body carry over. The policy page, directive form and access form go.

## 4. Guardrails, environment-first

The industry practice is to enforce limits where the agent can't argue with them:

- **Never pushes to main:**
  - GitHub branch protection on main;
  - a pre-push hook in every worktree Familiar uses that refuses `refs/heads/<default>`;
  - a git wrapper that leaves out `push --force`, `branch -D` and `reset --hard` against shared refs.
  - The command parsers in `policy/git.ts` can drive that hook. No tier table is needed.
- **Never modifies itself:** its settings, responsibilities, hard lines and memory rules change only when you change them. It may propose a change, and you apply it. Kleron's install and app data (`userData`, the settings file, its own database) are off limits to its tools. For Kleron's maintainers, working cards in the Kleron repo is ordinary development: it goes through PRs and never touches main, like any other repo.
- **Everything else:** it acts, then reports. The audit log, the run log and the inbox are how you find out afterwards, not how it gets permission first.

## 5. Concepts (draft vocabulary)

### 5.1 The top level: goal-oriented archetypes

Making "Job" the top level puts the unit of work first. People hand a teammate **responsibilities** ("keep CI green", "keep the board honest", "get releases out"), not a queue of jobs.

**Draft:** the top level is a small set of goal-oriented archetypes (working names: *responsibilities* or *roles*). Each one has:
- **the outcome it owns** ("main stays green");
- **how it notices** (triggers: a schedule, events, a heartbeat);
- **what it does about it** (a playbook it can follow);
- **how it reports** (inbox, brief, ping, or quiet).

Kleron ships a default set (§7). You switch them on, tune them, or write your own. Jobs become the internals: a responsibility starts jobs, and you can also ask Familiar for something directly in chat.

**Risk:** this could turn into directives under a new name. The difference has to hold:
- a responsibility carries no permissions, budgets, tier tightening or filing rules;
- it is an outcome with a playbook;
- the guardrails stay global (§4).

### 5.2 One Familiar or several?

| Option | What it is | For | Against |
|---|---|---|---|
| A. One Familiar, many hats | One identity, voice and memory. Roles are hats it wears | One thing to talk to; matches the owner's "one Familiar" | Hats blur in the inbox unless each item says which hat sent it |
| B. Several bots (Grok Bot, Cursor) | Each role is its own named bot with its own avatar and memory | Clear ownership; obvious parallelism | Fleet management again: more setup, more surfaces, more of what we're escaping |
| C. One Familiar, roles as teammates it runs | You talk to one Familiar. Each role keeps its own memory slice and history, can run at the same time, and is labelled in the inbox | Clear like B, simple like A | A bit more structure than A |

**Leaning:** C. Revisit after the dogfood (§7). If roles start to feel like separate people, that is the signal for B.

### 5.3 Jobs and routines (now internals)

- **Job:** one goal Familiar owns until it is done.
  - A job may be one step ("fix the flaky test") or many ("work WS9", "these 5 cards"). Each step is an ordinary dispatched chat in a space.
  - Familiar moves to the next step when the last one lands, and asks you only when it is stuck.
  - This replaces both "goal runs" and "chains". A chain is a job with a list of steps, without the separate coordinator, supervisor and land runs.
- **Routine:** folded into responsibilities. A routine was a trigger plus instructions, which is a responsibility's "notices" and "does". A one-off scheduled ask ("tomorrow at 9, check X") can stay a plain scheduled message to Familiar.
  - Possible store: a markdown file per responsibility (as OpenClaw does it), so you can read, edit and version them.
- **Memory:** see §6.

## 6. Memory: what harnesses do and don't

**What the harnesses already handle:**
- Instruction files you write: `CLAUDE.md` and `AGENTS.md`.
- Notes the agent writes for itself: Claude Code auto memory (`~/.claude/projects/<repo>/memory/`) and Codex Memories (opt-in, distilled from past chats).
- Every chat Familiar dispatches gets these for free from its brand's CLI.

**What they don't cover:**
- **Across brands:** what Claude learned, Codex never sees.
- **Across projects:** what holds for all of your projects.
- **About you:** how you like work handed back, what you said no to, your rhythm.
- **About Familiar's own work:** what it did, what is in flight, what broke last time.

**So Familiar's memory would be a small brand-agnostic layer:**
- a few markdown files it reads on every wake (about you, per-space notes, the job log);
- chat search for history (`kleron_chat_search`).
- It does not duplicate repo conventions. When it learns one, it proposes an edit to that repo's `AGENTS.md` or `CLAUDE.md`.
- This is close to OpenClaw's `MEMORY.md` plus transcript search. WS31 keyed notes are a partial start.

**Schema-fied shape (*proposed*, R19).** Memory is many small typed entries, not one file:
- **An entry** is one fact. It has `type` (preference, convention, fact, lesson), `scope` (global "about you", a space, or a domain), optional `keys` (paths, workstream tags, card labels), a one-line `summary` and a short body.
- **Loading:**
  - A job gets only the entries whose scope matches its space and domain and whose keys overlap the card's workstream, labels or touched paths.
  - If many still match, it sees their one-line summaries and pulls bodies on demand.
  - Nothing is combed in bulk.
- **Bounded (R4):**
  - a cap per Familiar (for example 50 entries) and a short body limit;
  - over the cap, the Familiar must merge or retire entries before it adds one.
  - A stale entry (unused for N jobs) is offered for retirement.
- **Writing:** a Familiar adds or updates an entry when it ends a job, from what it learned. Entries about you are proposed, and you accept them (R3: no self-modification of rules).

## 7. Grounded defaults for Kleron

These are drawn from what Kleron is for, and each leans on something Kleron already has. Default on/off could follow the experience modes (WS24): Lite gets a couple, Advanced gets the full set.

| Area | Responsibility | Notices | Does | Builds on |
|---|---|---|---|---|
| Development | **Keep main green** | CI fails, or lint/typecheck breaks on main | Opens a fix on a branch with a PR; reports | `events/ci.ts`, Hub dispatch, chain checks |
| Development | **Mind open PRs** | Review comments, failing checks, merge conflicts on your PRs | Addresses comments, rebases, re-runs; asks when it disagrees | `github.ts`, `events/ghInbound.ts` |
| Development | **Dependency hygiene** | Weekly; a security advisory | Audits, bumps safe patches on a branch, files the rest as cards | upkeep `dependencies` template |
| Development | **Branch tidiness** | Weekly | Lists merged or stale branches and worktrees; prunes its own | upkeep `staleBranches` template |
| App design and QA | **Smoke the app after changes** | A merge, or a dev server restart | Opens Preview, screenshots key routes, checks console and network errors, files regressions | WS18 preview tools (screenshot, console, network, input) |
| App design and QA | **Design consistency** | Weekly, or on UI-heavy merges | Checks token and colour drift, contrast, and stray custom CSS against the design system | colour audit, theme tokens |
| Project management | **Morning pass** | Each morning | One brief per space: what moved, what's stuck, what's ready next | brief, `kleron_spaces_list` |
| Project management | **Keep the board honest** | Card or PR events | Moves cards whose PRs merged, flags stale In Progress, fills missing acceptance criteria | kanban tools, `events/board.ts` |
| Project management | **Work a workstream** | You switch it on for a workstream | Takes the top ready card, works it to a PR, then the next | Hub dispatch; chain selection (`chainSelect.ts`) |
| Project management | **Spec to cards** | A spec marked ready | Drafts cards from it for you to accept | wiki and kanban tools |
| Knowledge | **Docs follow code** | Merges touching documented areas | Flags or drafts doc updates (the `doc-refine` idea, done continuously) | upkeep `docDrift` template |
| Release | **Release prep** | A tag, or a release branch | Drafts release notes from merged PRs, checks the version bump | `tags.ts`, `github.ts`, `chainLand.ts` |

## 8. Finding out what it should do

The owner hasn't lived with an autonomous agent yet, so the use cases are guesses. Proposal: before any rebuild, run a short dogfood on what already exists. Use Hub dispatch, plus a few routines kept as markdown and fired by hand or by a basic schedule, for 1–2 weeks. Write down what was useful, what was noise, and where you wished it had acted without asking. The rebuild's scope comes from that log, not from guesses.

Candidate routines to try:
- **Morning board pass:** each live space's stale cards, blocked work, and what is ready to pick up.
- **CI watcher:** when CI fails on a branch it or you pushed, open a fix chat.
- **Card worker:** work the top ready card in a chosen workstream, one at a time, and open a PR for each.
- **Dependency and drift sweep:** weekly audit plus doc drift, filed as cards rather than inbox noise.
- **Inbound triage:** new GitHub issues and PRs summarized, with draft cards.
- **Release notes:** draft notes from merged PRs when a tag lands.

## Open questions

1. Default Familiars: which Familiar and name for the Development and Project management domains?
2. Jobs without a card (CI failed, a PR comment, the morning pass): do they appear on the board, or only in the Familiar's thread and job chats?
3. The workstream number and release line for the rebuild, and what happens to the open WS31 cards.
