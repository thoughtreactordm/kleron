# Feature Charter: Agent Queue Runner

## Summary

A headless, automated agent execution mode that watches a Notion Kanban for cards in a designated status, works them sequentially using Claude Code, and produces branches + PRs for human review. Designed to run unattended on a homelab (Unraid) to leverage idle Max subscription usage windows overnight or on-demand.

The goal: tag N cards in Notion before bed, wake up to N pull requests.

## Problem

Claude Max subscriptions include rolling 5-hour usage windows that go unused during sleep, travel, and other away-from-keyboard time. There is no built-in mechanism to consume idle subscription capacity autonomously. Cloud-based scheduled tasks (`/schedule`) bill separately from the subscription and don't leverage the included usage.

Meanwhile, many development tasks are well-scoped enough (card spec + tests + implementation) that an agent can execute them without human intervention, given a clear spec and exit criteria.

## Solution

AllUrBase gains a **Queue Runner** mode — a headless execution pipeline that:

1. Polls or is triggered to read a Notion database for cards in a target status (e.g., "Queued for Auto")
2. For each card, dispatches a Claude Code agent in an isolated worktree
3. The agent implements the card spec, commits, pushes a branch, and opens a PR
4. Moves the card to "In Review" on success, or back to "Not Started" with a failure comment on critical error
5. Proceeds to the next card until the queue is empty or a fatal error halts the run
6. Sends a notification summary when the run completes

## How It Fits Into AllUrBase

AllUrBase already has the core primitives:

| Existing Capability     | Queue Runner Usage                                                      |
| ----------------------- | ----------------------------------------------------------------------- |
| **WorktreeService**     | Isolate each card's work in its own worktree                            |
| **StreamParserService** | Parse agent output into structured timeline events                      |
| **Terminal + PTY**      | Execute `claude -p` in managed terminal sessions                        |
| **Timeline Panel**      | Visualize queue run history, per-card event streams                     |
| **Git integration**     | Branch creation, commit, push, PR via `gh`                              |
| **Settings system**     | Store Notion token, target status, cron expression, notification config |

The Queue Runner is essentially an **automated orchestrator** that sequences the existing dispatch workflow without a human clicking "Run."

## User Experience

### Configuration (Settings Panel)

New settings section: **Queue Runner**

- **Notion Integration Token** — secret, stored in electron-store (encrypted)
- **Target Database ID** — which Kanban to poll
- **Queue Status** — the status value that marks cards as ready for auto-execution (default: "Queued for Auto")
- **Agent Prompt Template** — customizable prompt sent to Claude for each card, with `{{card_id}}`, `{{card_url}}`, `{{project_path}}` variables
- **Branch Prefix** — default `claude/` to match GitHub conventions
- **Schedule** — cron expression (e.g., `0 2 * * *`) or manual-only
- **Max Cards Per Run** — safety limit (default: 5)
- **Failure Mode** — "stop on first failure" or "skip and continue"
- **Notification Channel** — Discord webhook URL, or system notification, or none

### In-App Controls

- **Queue panel** (sidebar or dedicated view) showing:
  - Queued cards (fetched from Notion)
  - Currently executing card with live terminal/timeline output
  - Completed cards with status (success/failure) and PR links
  - Run history
- **Manual trigger button** — "Run Queue Now"
- **Kill switch** — "Stop After Current Card" (graceful) and "Abort" (immediate)
- **Toggle** — Enable/disable scheduled runs

### Headless Mode

AllUrBase can run headless for unattended operation:

```bash
# From homelab cron or SSH
allurbase --headless --run-queue
```

This launches Electron in headless mode (no window), executes the queue runner, and exits when complete. Logs go to a configurable path. This is the mode used by cron jobs on the Unraid box.

Alternatively, the GUI can be left open on the homelab and accessed via remote desktop — the queue runs in the app with full timeline visibility.

## Queue Runner Pipeline (Per Card)

```
1. Fetch card from Notion API
   └─ Read spec, todos, metadata

2. Set card status → "In progress"

3. Create worktree
   └─ git worktree add .worktrees/claude-{card-id} -b claude/{card-slug}

4. Dispatch agent in worktree
   └─ claude -p "{rendered prompt template}" --allowedTools "..."
   └─ Stream output → timeline events (persisted)

5. On success:
   ├─ Push branch
   ├─ Open PR (gh pr create)
   ├─ Set card status → "In Review"
   ├─ Add PR URL as comment on Notion card
   └─ Clean up worktree

6. On failure:
   ├─ Set card status → "Not started"
   ├─ Add failure summary as comment on Notion card
   ├─ Log full output
   └─ Clean up worktree
   └─ Check failure mode: stop or continue?

7. Notify (after all cards or on critical failure)
```

## Technical Considerations

### Auth Persistence

- Claude Max auth token must persist across headless sessions. Need to verify token lifetime and implement refresh if needed.
- GitHub CLI (`gh`) auth via SSH key or credential store — no interactive login prompts in headless mode.
- Notion integration token is long-lived (internal integrations don't expire).

### Usage Window Awareness

- The runner does NOT need to know about usage windows directly. If Claude hits a rate limit, it will stall. The runner should detect stalls (no output for N minutes) and either wait or pause gracefully.
- Optional: track estimated token usage per card to predict how many cards fit in a window.

### Concurrency

- V1: Sequential card execution (simple, predictable, one agent at a time)
- V2: Parallel execution using multiple worktrees (leverages AllUrBase's existing parallel worktree support from Phase 3)

### Safety

- Max cards per run prevents runaway execution
- Each card runs in an isolated worktree — no cross-contamination
- Cards produce PRs, not direct merges — human review is always in the loop
- Kill switch available both in-app and via signal (SIGTERM from cron wrapper)

### Failure Handling

- Agent exits non-zero → card marked failed with log excerpt in Notion comment
- Agent stalls (no output timeout) → kill process, mark failed
- Network failure (can't reach Notion/GitHub) → halt run, notify
- Auth expiry → halt run, notify with specific "re-auth needed" message

## Notion Side Setup

Users need to:

1. Create a Notion internal integration at notion.so/my-integrations
2. Share their Kanban database with the integration
3. Add "Queued for Auto" as a status option on their Kanban (or configure a different status name in settings)
4. Write clear specs on cards they want auto-executed — the agent only knows what the card says

## Out of Scope (V1)

- **Card prioritization or ordering** — V1 processes cards in the order Notion returns them. Ordering logic (priority field, manual sort) is a V2 concern.
- **Multi-project support** — V1 targets one repo at a time. The active project in AllUrBase determines the repo.
- **Agent model selection per card** — V1 uses whatever Claude model is configured globally.
- **Automatic merging** — PRs are always created for human review. Auto-merge is deliberately excluded.
- **Cost tracking integration** — Phase 3's cost tracking (WS-G) could feed into this later, but V1 doesn't estimate or limit by cost.

## Success Criteria

- User can tag 5 Notion cards as "Queued for Auto" before bed
- Cron or manual trigger starts the queue runner on the homelab
- Each card produces an isolated branch, conventional commits, and a PR
- Failed cards are commented with failure context and returned to "Not Started"
- User receives a notification when the run completes
- User reviews PRs in the morning from GitHub — no terminal interaction needed
- Zero risk of data loss: worktree isolation, PR-only (no direct merge), kill switch available

## Open Questions

1. **Should the queue runner be a Phase 3 workstream or a later phase?** It depends heavily on the orchestration protocol (WS-C) and parallel spawn (WS-D) work.
2. **Electron headless mode** — does `allurbase --headless` need special build configuration, or can the existing Electron app run windowless with a flag?
3. **MCP tool access in headless mode** — does the Notion MCP connector work without the renderer process, or does it need the main process IPC bridge?
4. **Token refresh** — what is the Claude Max OAuth token lifetime? Can it be refreshed programmatically, or does it require browser interaction?
