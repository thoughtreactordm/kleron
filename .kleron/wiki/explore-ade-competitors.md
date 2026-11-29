---
title: 'Explore: ADE competitor landscape'
created: '2026-11-28T22:41:11.171Z'
updated: '2026-11-28T22:41:11.171Z'
---
# Explore: ADE competitor landscape

**Status:** exploration, 2026-11-28. Desk research only: no competitor was installed or run. Feature claims come from each project's own README or site, plus a few directory listings. Licenses, star counts and agent counts change fast, so re-check before quoting any of them.
**Why:** to see how the open-source "ADE" tools closest to Kleron handle project management (kanban, specs, issue trackers), and where Kleron's tooling stands against them.

## Summary

- The basic loop is now a commodity: one card per task, a git worktree per card, a CLI agent per worktree, then diff review and merge or PR. At least five free projects ship it, and one well-known project (Vibe Kanban) has already died.
- What remains open is what Kleron leans into: specs and knowledge as the source of truth, persistent autonomous agents, and one local command center across projects.
- The risk is breadth. Competitors compete on agent count (15–31 CLIs, mostly through ACP) and tracker count, and that is what shows up in comparison tables.
- Kleron is a closed build from a private repo, and every tool below is open source, mostly AGPL-3.0, Apache-2.0 or MIT.

## The field

| Tool | License / status | Board model | Notable ideas |
|---|---|---|---|
| **Kandev** (`kdlbs/kandev`) | AGPL-3.0, active | Kanban plus a pipeline view. Each workflow step can use a different agent (plan → implement → review). Workflows export as YAML. Data lives in SQLite in `~/.kandev`. | Pulls issues from GitHub, GitLab, Jira, Linear and Sentry. One task can span several repos, with a worktree and PR per repo. Agents get MCP tools to create subtasks, message sibling tasks and read their conversations. Runs locally, in Docker, on Kubernetes, over SSH or on Sprites. Automations run on a schedule or a webhook. Go backend with a Tauri shell. |
| **Kangentic** | AGPL-3.0 | **The columns control the agent.** To Do has no session. Planning starts the agent in plan mode, Executing in its normal permissions, and Done suspends and archives it. Each column can use a different agent and run automations on enter, turn end and leave. | When a card changes agent, the next one gets the path to the previous agent's own session file, not a summary. A column can be capped at one agent at a time. Cards show context-window usage. Local-only database. |
| **Cline Kanban** (`cline/kanban`) | Apache-2.0, research preview | Run `npx kanban` in a repo. The sidebar chat breaks work into cards. | ⌘-click links cards into **dependency chains**: finishing one starts the next, and with auto-commit or auto-PR the chain runs unattended. You can comment on diff lines and the comments go back to the agent. Gitignored files are symlinked into the worktree. |
| **Multica** (`multica-ai/multica`) | Apache-2.0 plus hosting and branding conditions | You assign an issue to an agent like a colleague. It comments as it works, raises blockers and hands the work back for review. Has projects, workflows and Gantt views. | "Autopilots" run recurring work on a schedule (standups, audits). Skills are reusable playbooks. Every tool call is replayable, with tokens per run. **Team-first** (Postgres, roles, scopes): its README says it is probably not for a solo developer. Supports 31 CLIs. |
| **Emdash** (YC) | Open source (sources disagree between MIT and Apache-2.0) | Worktree per agent. You send a Linear or Jira ticket to an agent. | Supports many agents (README says 27), remote machines over SSH, and a review → PR → CI checks → merge flow. |
| **Nimbalyst** (successor to Crystal) | MIT | Kanban of agent sessions, with status stored in markdown frontmatter. | **Closest in spirit to Kleron's wiki:** a local WYSIWYG markdown editor for specs and plans, where you review and approve the agent's edits. Has an extension system and an iOS app. |
| **Backlog.md** (`MrLesk/Backlog.md`) | MIT | One markdown file per task, kept in the repo. It has a terminal board and a web board. | MCP server covering tasks, milestones, Definition-of-Done defaults and docs, plus a workflow guide agents can read. Its tasks-as-files-in-git approach is the one Kleron moved away from in WS30 (see [[spec-kanban-upgrades]]). |
| **Aperant** (formerly Auto-Claude) | AGPL-3.0. 2.x is in maintenance, and 3.0 is being rebuilt with cloud features | Kanban with a planner → coder → QA loop. Claude only. Electron. | AI roadmap and ideation (competitor analysis, finding vulnerabilities), changelog generation, Linear sync, AI conflict resolution on merge. |
| **Vibe Kanban** (`BloopAI/vibe-kanban`) | **Sunset on 2026-04-10.** Now community-maintained | Kanban issues → workspaces (branch, terminal, dev server). | Has a built-in preview browser with devtools. Bloop shut down because almost all users were on the free tier. The cloud features (shared issues and orgs) were removed and it went fully local. |
| **Codeg** | Apache-2.0 | To-do board through create → review → merge. | A lead agent hands subtasks to other agent types. Runs as desktop, server or Docker, with mobile clients. |

Also relevant but not direct peers: GitKraken **Kepler** (closed, public preview), which connects Jira, Linear, Trello and GitHub/GitLab Issues and shows a live "Agent Graph". **Conductor** (closed, macOS) has cloud microVMs. GitHub **Spec Kit** is the spec → plan → tasks method with no board, and its scale (reportedly about 150k stars) shows how much demand there is for spec-driven work.

## Where Kleron is ahead

1. **Specs and wiki are first-class.** Only Nimbalyst comes close. Everyone else treats docs as "attach context to a project" at best. A git-tracked, Obsidian-compatible wiki that agents can read and write through MCP is a real differentiator.
2. **Agents manage their own cards.** `task_in_review`, `task_blocked`, `report_progress` and card-aware nudges are about as deep as Multica's or Kandev's agent MCP, and deeper than the rest.
3. **The Familiar squad** ([[spec-familiar-squad]]). Domain-owning autonomous agents with scheduled triggers, hand-offs, memory, Discord and pings go further than Multica's autopilots or Kandev's automations. None of the others has a persistent agent per domain.
4. **Hub and Spaces** ([[spec-hub]]). Several projects stay live with one shared inbox and attention signal. Most competitors are one board per repo.
5. **Delegate routing to cheaper models, and preview readback tools.** Neither turned up anywhere else. Vibe Kanban had a preview browser, but agents couldn't read from it.
6. **Solo-first.** Multica says it isn't for solo developers, and Vibe Kanban's cloud-team model is what failed commercially. Both support golden rule 3.

## Third-party trackers

Almost every tool only **pulls** issues in. Writing back to the tracker is rare and shallow, which supports Kleron's pull-only decision ([[spec-kanban-upgrades]]). The real differences are in what a ticket becomes once it's inside the tool.

### Four approaches

**1. The ticket becomes prompt context** (Emdash, Kepler)
- **Emdash** connects to 12 trackers: Linear, Jira, GitHub, GitLab, Asana, Trello, Monday, Plane, Forgejo, Featurebase, Plain and Notion. You pick an issue when creating a task. It is linked one issue per task and shows up as a context pill (provider, key, title, URL, description, status, assignees, project) that you can edit before it goes into the prompt.
  - It never changes the ticket. The only "write-back" is that a PR made from the task names the issue in its description footer.
  - Auth is pasted API keys. GitHub uses OAuth, the `gh` CLI or device flow.
- **Kepler** (closed) reads 11 providers, including Jira Server / Data Center and Azure DevOps Server. An Action button hands an issue to an agent with its context attached, and creates a task if there isn't one.
  - It doesn't read priority, due dates, Trello checklists or Linear cycles. Comments are read-only and aren't passed to the agent.
  - The only write-back is closing, reopening or deleting GitHub.com issues. Agents reach trackers through GitKraken's own MCP server, on the account's primary connection.
  - A "Choose what's visible" filter hides orgs, repos or projects per provider. Several accounts per provider are supported.

**2. Import into a backlog, then promote to the board** (Kangentic)
- It has the most complete import: GitHub Issues and Projects, Azure DevOps, Jira, Linear, Trello, GitLab, Asana, plus **Obsidian notes and repo folders**.
- You choose which rows to import. The import dialog keeps a per-project cache, syncs only what changed for GitHub Issues, Azure DevOps, Jira, Linear and GitLab, and skips items you've already imported.
- Moving an item to a column turns it into a card, and if that column auto-starts agents, a session starts right away.
- Each tracker's extra fields (Jira priority and due date, Linear cycle and estimate, GitLab milestone and weight) are written into a section of the card's description rather than modelled as fields.
- It doesn't write back. GitHub and Azure auth go through the `gh` and `az` CLIs, so it stores no credentials. Other tokens go in the OS secure store.
- The GitKraken roundup says Kangentic has no tracker integration. Its own docs show that is wrong.

**3. Pull issues into the kanban and link PRs** (Kandev)
- It pulls from GitHub, GitLab, Jira, Linear and **Sentry**, the only bug or error tracker found anywhere. Bitbucket and Azure DevOps come as plugins from a marketplace.
- It links tasks to PRs and shows review activity inline. Its docs don't say whether it writes back, or how pulling is filtered.

**4. Be the tracker** (Multica)
- No import at all. GitHub is used only for PR linking: a `MUL-123` tag in the PR title links it, and merging the PR moves the Multica issue.
- Users asked for GitHub and Jira mirroring (issue #1120). In October 2026 a maintainer said full issue mirroring is outside the scope of that feature.

**None:** Cline Kanban, Backlog.md, Codeg and Conductor have no tracker integration. Aperant's README claims GitHub and GitLab import plus Linear sync but doesn't say how, and 2.x is in maintenance mode.

### How Kleron compares

- **The mapping is different, and arguably better.** Everyone else maps one ticket to one task or card. Kleron maps one ticket to a **workstream**, which can hold many local cards. That fits how real tickets break down for agent work. Only Kandev's subtasks come close.
- **Pull-only is the norm, not a gap.** Nobody does real status sync. Kepler closes GitHub issues, Multica updates its own issues, and Emdash writes to the PR. Kleron's rule (pull-only, and agents use the vendor's MCP if they need to write) matches Kepler's design.
- **Linking may already come for free.** If a workstream's tag defaults to the ticket key and branches are `<tag>/<slug>`, then Jira's and Linear's own GitHub integrations already link those branches and PRs to the ticket. That is the same convention Multica uses with `MUL-123`. Not yet checked that Kleron's branch names really carry the ticket key.
- **Kleron normalises on status category, not status names.** None of the others describe how they handle status mapping, so this may be a quiet strength.
- **Gaps:**
  - **Fewer trackers.** Kleron has GitHub, Linear, Jira Cloud and plain links; others have 10–12, including GitLab, Azure DevOps and Jira Server.
  - **No bug or error trackers.** Sentry exists only in Kandev.
  - **No import picker.** Kangentic's cached, deduplicated, incremental picker that promotes into a column is the most polished flow found.
- **Cheap ideas that fit pull-only:**
  - Have Kleron's PR flow name the linked ticket in the PR description, like Emdash. This writes to the PR, not the tracker.
  - Use the `gh` CLI's sign-in instead of storing a token, like Kangentic.
  - Inject the ticket's details into the agent's context when work on the workstream starts, as an editable pill like Emdash's. Not yet checked whether Kleron does this already.

## Ideas worth taking (or rejecting on purpose)

| Idea | Seen in | Fit for Kleron |
|---|---|---|
| Columns set the agent's mode (plan or execute), its brand and its automations | Kangentic | Good. The Agent To Do column is a partial version already. Per-column plan or execute modes would fit naturally. |
| Card dependency chains: finishing one card starts the next | Cline Kanban | Good and cheap. Fits Familiar jobs and workstream sequencing. |
| Hand-off passes the previous agent's native session file instead of a summary | Kangentic | Worth a look for squad hand-offs ([[ws37-7-handoffs]]). It is simpler than a summary and loses nothing. |
| Inline diff comments sent back to the agent | Cline Kanban, Vibe Kanban | **Gap.** Kleron's diff cards have no line comments today (confirmed by the owner, 2026-11-28). Strong quality-of-life feature, and a common one across the field. |
| More agents through ACP | Kandev, Emdash, Multica, Kangentic | Probably cheap now that `AcpChatSession` is shared (agy, Kiro). This is the easiest checklist comparison for people to make. Specced as a generic Custom ACP agent in [[spec-custom-acp-agents]]. |
| Per-step pipelines with a different agent at each step | Kandev, Aperant | Conflicts with the domains-not-roles direction. A light version could be "review with a different brand". |
| Multi-repo tasks with a PR per repo | Kandev | Conflicts with the WS19 one-active-repo bet ([[ws19-workspaces]]). A conscious no for now. |
| Remote executors (Docker, SSH, Kubernetes) | Kandev, Emdash, Vibe Kanban | Conflicts with local-first. Skip. |
| Wider tracker coverage (GitLab, Azure DevOps, Jira Server, Sentry) | Emdash, Kepler, Kangentic, Kandev | Low to medium. Pull-only GitHub, Linear and Jira cover the main ones. GitLab and Jira Server matter most for workplace use. See "Third-party trackers". |
| Ticket named in the PR description; ticket context injected at workstream start | Emdash | Good and cheap. Both fit pull-only. |
| Cached import picker that promotes tickets straight into a column | Kangentic | Worth a look if workstream binding needs a browse flow. |
| AI roadmap and ideation, changelog from finished cards | Aperant | A possible job for the PM Familiar (Cid). |

## Open questions

- Should column modes and dependency chains become WS37 P2 or WS30 follow-up cards?
- Is the brand count worth chasing, or does Kleron state plainly that it supports a curated set?
- Do workstream branches carry the ticket key, so that Jira's and Linear's own integrations link them automatically?
- Does starting work on a bound workstream already give the agent the ticket's details?

## Sources

- GitKraken, "Best ADEs for multi-agent coding in 2026": https://www.gitkraken.com/blog/best-ades-for-multi-agent-coding-in-2026
- Kandev: https://github.com/kdlbs/kandev
- Kangentic: https://kangentic-com.pages.dev/features/agent-orchestration/
- Cline Kanban: https://github.com/cline/kanban
- Multica: https://github.com/multica-ai/multica
- Emdash: https://www.ycombinator.com/companies/emdash and its issue docs at https://emdash.com/docs/issues
- Kepler issue tracker integrations: https://help.gitkraken.com/kepler/issue-tracker-integrations/
- Kangentic backlog import: https://kangentic-com.pages.dev/guide/backlog/
- Multica GitHub sync request (issue #1120): https://github.com/multica-ai/multica/issues/1120
- Nimbalyst: https://www.nimbalyst.com/
- Backlog.md: https://github.com/MrLesk/Backlog.md
- Aperant: https://github.com/AndyMik90/Aperant
- Vibe Kanban: https://github.com/BloopAI/vibe-kanban and the shutdown post at https://vibekanban.com/blog/shutdown
- GitHub Spec Kit: https://github.blog/news-insights/product-news/spec-driven-development-with-ai-get-started-with-a-new-open-source-toolkit/
