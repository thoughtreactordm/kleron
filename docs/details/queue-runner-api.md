# Feature Charter: Queue Runner API

## Summary

A standalone, Dockerized Node.js/TypeScript HTTP service that executes queued development tasks unattended — polling a Notion Kanban for cards in a target status, dispatching Claude Code agents in isolated git worktrees, producing branches and PRs, and reporting results back to Notion and the user. AllUrBase connects to this service as a remote control plane, providing scheduling management, live log streaming, and run history visualization.

**The goal:** tag N cards in Notion before bed, wake up to N pull requests — without running Electron headlessly, managing shell scripts, or babysitting cron jobs.

## Problem

1. **Idle subscription capacity** — Claude Max subscriptions include rolling 5-hour usage windows that go unused during sleep, travel, and AFK time. No built-in mechanism exists to consume this capacity autonomously.

2. **Shell script sprawl** — automating agent runs today requires per-project shell scripts, cron entries, and manual orchestration. There is no unified interface for scheduling, monitoring, or controlling these runs.

3. **Electron is wrong for headless execution** — AllUrBase's agent dispatch pipeline (renderer composable → IPC → main process spawn → PTY registry) is designed for interactive desktop use. Running a full Electron binary headlessly in Docker brings Chromium overhead, GPU process scaffolding, platform-specific packaging issues, and fragile auth token management — none of which a batch runner needs.

## Solution

Decouple execution from visualization by splitting into two pieces:

| Concern                                                                                  | Component        | Where it runs               |
| ---------------------------------------------------------------------------------------- | ---------------- | --------------------------- |
| **Execution** (spawn agents, manage worktrees, push branches, create PRs, update Notion) | Queue Runner API | Docker container on homelab |
| **Control & Visualization** (schedule management, live logs, run history, queue preview) | AllUrBase UI     | Electron desktop app        |
| **Shared contracts** (stream event types, run/card types, parser logic)                  | Shared package   | Consumed by both            |

The Queue Runner API is a lightweight Node.js service with REST + WebSocket endpoints. AllUrBase connects to it as a client, sending commands and receiving live updates. The API can also run fully standalone (triggered by its own scheduler or external cron) with no UI dependency.

### Monorepo Structure

The runner lives alongside the existing app in an npm workspaces monorepo. The app stays at the repo root to avoid disrupting the existing electron-vite build pipeline. New packages are added under `packages/`:

```
allurbase/
├── src/                          # Electron app (unchanged location)
│   ├── main/
│   ├── preload/
│   ├── renderer/
│   └── shared/                   # App-internal shared code (settings schema, etc.)
├── packages/
│   ├── runner/                   # @allurbase/runner — Queue Runner API
│   │   ├── src/
│   │   │   ├── services/         # RunOrchestrator, CardExecutor, NotionClient, etc.
│   │   │   ├── routes/           # Fastify route handlers
│   │   │   ├── store/            # SQLite schema, RunStore
│   │   │   └── index.ts          # Entry point
│   │   ├── Dockerfile
│   │   ├── tsconfig.json         # Extends ../../tsconfig.base.json
│   │   └── package.json
│   │
│   └── shared/                   # @allurbase/shared — Cross-package types & utilities
│       ├── src/
│       │   ├── stream-parser.ts  # Extracted from StreamParserService (EventEmitter-based)
│       │   ├── stream-events.ts  # StreamEvent, HandoffData, AgentCostData types
│       │   ├── run-types.ts      # RunSummary, CardResult, RunConfig types
│       │   ├── notion-types.ts   # NotionCard, QueuePreview types
│       │   └── index.ts          # Barrel export
│       ├── tsconfig.json
│       └── package.json
│
├── electron.vite.config.ts       # Unchanged — builds src/ only
├── package.json                  # Root workspace config
├── tsconfig.base.json            # Shared TS config (consumed by all packages)
└── CLAUDE.md
```

**Why this layout:**

- **Zero migration cost** — the app stays at root, electron-vite config and all existing paths are untouched
- **Shared types are atomic** — changing a WebSocket event schema in `@allurbase/shared` updates both the runner and the app in the same commit
- **Independent builds** — electron-vite builds the app, `tsup` (or `tsc`) builds the runner, each has its own `tsconfig.json` extending a shared base
- **Docker builds cleanly** — the runner's Dockerfile copies only `packages/runner/` and `packages/shared/`, never touches `src/` or Electron dependencies
- **Future-proof** — the app can be promoted to `packages/app/` later if warranted, but there's no pressure to do it now

**Root `package.json` workspace config:**

```jsonc
{
  "name": "allurbase",
  "private": true,
  "workspaces": ["packages/*"]
  // ... existing app dependencies and scripts remain here
}
```

**Package dependency graph:**

```
@allurbase/shared  ← no internal deps (pure types + extracted parser)
     ↑       ↑
     │       │
  app (root)  @allurbase/runner
```

Both the app and the runner depend on `@allurbase/shared`. Neither depends on the other. The app imports shared types for its Queue Runner panel; the runner imports them for its core services.

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                     AllUrBase (Electron)                        │
│                                                                 │
│  Queue Runner Panel                                             │
│  ├─ Settings: API URL, auth token                               │
│  ├─ Queue Preview: GET /queue → list pending cards              │
│  ├─ Run Controls: POST /runs, POST /runs/:id/stop              │
│  ├─ Live Logs: WS /runs/:id/stream → terminal tab or timeline  │
│  ├─ Schedule: GET/PUT /schedule → cron config UI                │
│  └─ History: GET /runs → past runs with card results            │
│                                                                 │
│  Existing Systems (untouched)                                   │
│  ├─ Terminal panel (can host live log streams)                   │
│  ├─ Timeline panel (can render run events)                      │
│  └─ Settings store (stores Runner API connection config)        │
└───────────────────────┬─────────────────────────────────────────┘
                        │ REST + WebSocket
                        ▼
┌─────────────────────────────────────────────────────────────────┐
│              Queue Runner API  (Docker / Node.js)               │
│                                                                 │
│  HTTP Layer (Fastify)                                           │
│  ├─ POST   /runs              Trigger a queue run               │
│  ├─ GET    /runs              List all runs (paginated)         │
│  ├─ GET    /runs/:id          Run detail + card results         │
│  ├─ WS     /runs/:id/stream   Live event stream (per-run)      │
│  ├─ POST   /runs/:id/stop    Graceful stop after current card   │
│  ├─ DELETE /runs/:id/abort   Immediate kill                     │
│  ├─ GET    /queue             Preview queued cards from Notion   │
│  ├─ GET    /schedule          Current cron config               │
│  ├─ PUT    /schedule          Update cron expression + toggle   │
│  ├─ GET    /config            Current runner configuration      │
│  ├─ PATCH  /config            Update runner configuration       │
│  └─ GET    /health            Liveness + auth status check      │
│                                                                 │
│  Core Services                                                  │
│  ├─ RunOrchestrator     Sequences card execution for a run      │
│  ├─ CardExecutor        Spawns agent, manages lifecycle         │
│  ├─ StreamParser        Parses stream-json (extracted from AUB) │
│  ├─ NotionClient        Polls cards, updates statuses/comments  │
│  ├─ GitOpsService       Worktree, branch, push, PR creation     │
│  ├─ Scheduler           node-cron based scheduled triggers      │
│  ├─ NotificationService Discord/webhook/ntfy dispatch           │
│  ├─ RunStore            SQLite persistence for run history       │
│  └─ AuthProbe           Validates Claude CLI + gh + git auth    │
│                                                                 │
│  Config: config.json (volume-mounted) + env var overrides       │
└─────────────────────────────────────────────────────────────────┘
```

## Queue Runner API — Detailed Design

All runner code lives in `packages/runner/`. Shared types and the extracted stream parser live in `packages/shared/`.

### Technology Stack

| Layer          | Choice                                                  | Rationale                                                                 |
| -------------- | ------------------------------------------------------- | ------------------------------------------------------------------------- |
| Runtime        | Node.js 22+ (LTS)                                       | Matches AllUrBase's stack, TypeScript throughout                          |
| HTTP framework | Fastify                                                 | Lightweight, schema validation built-in, WebSocket plugin                 |
| WebSocket      | `@fastify/websocket`                                    | Native integration, per-route upgrade                                     |
| Notion SDK     | `@notionhq/client`                                      | Direct API access, no MCP dependency                                      |
| Git            | `simple-git`                                            | Same library as AllUrBase's gitService                                    |
| GitHub CLI     | `gh` (shelled out)                                      | PR creation, already battle-tested in AllUrBase workflows                 |
| Scheduling     | `node-cron`                                             | In-process, no OS cron dependency, dynamic reconfiguration                |
| Persistence    | SQLite via `better-sqlite3`                             | Single-file, survives container restarts, zero config                     |
| Notifications  | Outbound HTTP (Discord webhooks, ntfy, generic webhook) | Pluggable, no external dependencies                                       |
| Agent CLI      | `claude` (Claude Code CLI)                              | Spawned via `child_process.spawn`, stream-json output                     |
| Build          | `tsup`                                                  | Fast, zero-config TS bundler — produces single `dist/index.js` for Docker |

### Configuration

Configuration is loaded from a volume-mounted `config.json` with env var overrides for secrets:

```typescript
interface RunnerConfig {
  // Notion
  notion: {
    integrationToken: string // env: NOTION_TOKEN
    databaseId: string // which Kanban to poll
    queueStatus: string // default: "Queued for Auto"
    inProgressStatus: string // default: "In Progress"
    reviewStatus: string // default: "In Review"
    failedReturnStatus: string // default: "Not Started"
  }

  // Execution
  execution: {
    maxCardsPerRun: number // default: 5, safety limit
    failureMode: 'stop' | 'skip' // stop on first failure or continue
    inactivityTimeoutMs: number // default: 300_000 (5 min), kill stalled agents
    agentCommand: string // default: 'claude'
    agentFlags: string // default: '-p --verbose --output-format stream-json'
    promptTemplate: string // Mustache-style template with {{card_title}}, {{card_url}}, etc.
    allowedTools: string[] // Claude --allowedTools whitelist (optional)
    branchPrefix: string // default: 'claude/'
    shell: string // default: 'bash'
  }

  // Projects (multi-project support from V1)
  projects: Array<{
    id: string // unique identifier
    name: string // human label
    path: string // absolute path to repo root (mounted in container)
    defaultBranch: string // default: 'main'
    notionDatabaseId?: string // override per-project (optional)
  }>

  // Scheduling
  schedule: {
    enabled: boolean // default: false
    cron: string // default: '0 2 * * *' (2 AM daily)
    timezone: string // default: 'America/New_York'
  }

  // Notifications
  notifications: {
    enabled: boolean
    channels: Array<{
      type: 'discord' | 'ntfy' | 'webhook'
      url: string // webhook URL or ntfy topic URL
      events: ('run:complete' | 'run:failed' | 'card:complete' | 'card:failed')[]
    }>
  }

  // API Security
  api: {
    port: number // default: 7600
    host: string // default: '0.0.0.0'
    bearerToken: string // env: RUNNER_API_TOKEN
  }
}
```

### Core Services

#### RunOrchestrator

The top-level coordinator for a single queue run. Manages the lifecycle of fetching cards, dispatching them sequentially, and producing a run summary.

```
State machine:
  idle → fetching → executing → completing → idle
                  ↘ stopping (graceful) → idle
                  ↘ aborting (immediate) → idle
```

**Responsibilities:**

- Fetch queued cards from Notion (filtered by `queueStatus`, limited by `maxCardsPerRun`)
- Iterate cards, delegating each to `CardExecutor`
- Track per-card results (success/failure/skipped)
- Respect `failureMode` (stop vs skip)
- Handle graceful stop (finish current card, skip remaining)
- Handle abort (kill current card process immediately)
- Emit run-level events to WebSocket subscribers
- Persist run results to `RunStore`
- Trigger notifications on completion

**Concurrency guard:** Only one run can be active at a time. `POST /runs` returns 409 if a run is already in progress.

#### CardExecutor

Handles the full lifecycle of executing a single Notion card.

**Pipeline per card:**

```
1. Read card from Notion
   ├─ Extract: title, spec body, acceptance criteria, linked files
   └─ Resolve project (from card property or default)

2. Set card status → inProgressStatus

3. Create git worktree
   ├─ Branch: {branchPrefix}{card-slug}  (e.g., claude/add-user-auth)
   ├─ Location: .worktrees/{branch-name}
   └─ Base: project's defaultBranch (freshly fetched)

4. Render prompt from template
   ├─ Variables: {{card_title}}, {{card_url}}, {{card_spec}}, {{card_todos}},
   │             {{project_path}}, {{branch_name}}, {{acceptance_criteria}}
   └─ Inject CLAUDE.md context if present in project root

5. Spawn agent process
   ├─ child_process.spawn(agentCommand, [...flags], { cwd: worktreePath })
   ├─ Pipe rendered prompt via stdin
   ├─ Capture stdout → StreamParser → structured events
   ├─ Capture stderr → error log
   └─ Start inactivity timer (reset on each stdout chunk)

6. Monitor execution
   ├─ Stream events to RunOrchestrator → WebSocket subscribers
   ├─ Track cost accumulation (from parser:cost events)
   └─ Detect stall (inactivity timeout) → kill process

7a. On success (exit code 0):
   ├─ git add -A && git commit (if uncommitted changes remain)
   ├─ git push origin {branch}
   ├─ gh pr create --title "{card_title}" --body "{rendered PR body}"
   ├─ Set card status → reviewStatus
   ├─ Add PR URL as Notion comment
   └─ Clean up worktree

7b. On failure (exit code != 0, stall, or exception):
   ├─ Capture last N lines of output as failure context
   ├─ Set card status → failedReturnStatus
   ├─ Add failure summary as Notion comment
   ├─ Clean up worktree (force)
   └─ Return failure result to orchestrator
```

#### StreamParser (from `@allurbase/shared`)

The stream parser lives in `packages/shared/src/stream-parser.ts` — extracted from AllUrBase's `StreamParserService` with Electron dependencies removed. Both the runner and the app import from `@allurbase/shared`.

**Key adaptation:** Replace Electron `BrowserWindow.webContents.send()` with an EventEmitter pattern. The parser emits typed events that consumers wire up to their own transport (WebSocket in the runner, IPC in the app).

```typescript
// packages/shared/src/stream-parser.ts
class StreamParser extends EventEmitter {
  feed(chunk: string): void
  finalize(): HandoffData | null

  // Events emitted:
  //   'event'   → StreamEvent
  //   'cost'    → AgentCostData
  //   'handoff' → HandoffData
}
```

**Extraction strategy:** The JSON extraction state machine (brace-depth tracking, string boundary detection, ANSI stripping) in the existing `StreamParserService` is pure logic with zero Electron coupling. The extraction is:

1. Move the parsing core and types into `packages/shared/`
2. Update AllUrBase's `StreamParserService` (in `src/main/`) to import from `@allurbase/shared` and wrap the EventEmitter with IPC dispatch — a thin adapter, not a rewrite
3. The runner's `CardExecutor` consumes the same `StreamParser` directly via EventEmitter

This means parser bugs are fixed once, in one place, for both consumers.

#### NotionClient

Wraps `@notionhq/client` with domain-specific methods.

```typescript
class NotionClient {
  // Querying
  fetchQueuedCards(databaseId: string, status: string): Promise<NotionCard[]>
  fetchCard(pageId: string): Promise<NotionCard>

  // Status updates
  setCardStatus(pageId: string, status: string): Promise<void>

  // Comments
  addComment(pageId: string, richText: string): Promise<void>

  // Health
  testConnection(): Promise<boolean>
}

interface NotionCard {
  id: string
  url: string
  title: string
  status: string
  spec: string // extracted from page body (markdown)
  todos: string[] // checkbox items
  acceptanceCriteria: string[]
  properties: Record<string, unknown> // raw properties for template rendering
  projectId?: string // mapped to config.projects[].id if card has a project property
}
```

**Card spec extraction:** The Notion API returns block children, not markdown. The client must walk the block tree and render it to markdown (or a structured text format) suitable for an agent prompt. Use `@notionhq/client`'s block iteration + a lightweight block-to-markdown converter.

#### GitOpsService

Handles all git operations for card execution. Uses `simple-git` (same as AllUrBase).

```typescript
class GitOpsService {
  // Worktree lifecycle
  createWorktree(repoPath: string, branch: string, baseBranch: string): Promise<string>
  removeWorktree(worktreePath: string, branch: string): Promise<void>
  cleanupStaleWorktrees(repoPath: string): Promise<void>

  // Branch operations
  fetchLatest(repoPath: string, branch: string): Promise<void>
  pushBranch(worktreePath: string, branch: string): Promise<void>

  // Commit (for uncommitted agent leftovers)
  stageAndCommit(worktreePath: string, message: string): Promise<boolean>

  // PR creation (shells out to gh CLI)
  createPullRequest(opts: {
    worktreePath: string
    title: string
    body: string
    base: string
    head: string
    draft?: boolean
  }): Promise<{ url: string; number: number }>
}
```

**Branch naming:** `{branchPrefix}{slugified-card-title}` (e.g., `claude/add-user-authentication`). Collision handling: append `-{n}` suffix if branch exists.

#### Scheduler

In-process cron scheduling via `node-cron`.

```typescript
class Scheduler {
  configure(cron: string, timezone: string, enabled: boolean): void
  start(): void // Register cron job
  stop(): void // Unregister cron job
  getNextRun(): Date | null // Next scheduled execution time
  isEnabled(): boolean
  trigger(): void // Manual trigger (same as POST /runs)
}
```

The scheduler simply calls `RunOrchestrator.startRun()` when the cron fires. If a run is already active, the scheduled trigger is skipped (logged, not queued).

#### NotificationService

Dispatches notifications to configured channels via outbound HTTP.

```typescript
class NotificationService {
  notify(event: NotificationEvent): Promise<void>
}

type NotificationEvent =
  | { type: 'run:complete'; runId: string; summary: RunSummary }
  | { type: 'run:failed'; runId: string; error: string }
  | { type: 'card:complete'; cardTitle: string; prUrl: string }
  | { type: 'card:failed'; cardTitle: string; error: string }

// Channel adapters
interface NotificationChannel {
  type: 'discord' | 'ntfy' | 'webhook'
  send(payload: NotificationPayload): Promise<void>
}
```

**Discord adapter:** POST to webhook URL with embed formatting (card title, PR link, status, cost).
**ntfy adapter:** POST to topic URL with title/body/priority/tags.
**Generic webhook:** POST JSON payload to URL (for custom integrations).

#### RunStore

SQLite-backed persistence for run history and card results.

```typescript
// Tables
runs {
  id: TEXT PRIMARY KEY,        // UUID
  status: TEXT,                // 'running' | 'completed' | 'failed' | 'stopped' | 'aborted'
  startedAt: TEXT,             // ISO 8601
  completedAt: TEXT | NULL,
  triggeredBy: TEXT,           // 'schedule' | 'manual' | 'api'
  totalCards: INTEGER,
  successCount: INTEGER,
  failureCount: INTEGER,
  skippedCount: INTEGER,
  totalCostUsd: REAL,
  config_snapshot: TEXT        // JSON snapshot of execution config at run time
}

card_results {
  id: TEXT PRIMARY KEY,
  runId: TEXT REFERENCES runs(id),
  notionCardId: TEXT,
  notionCardUrl: TEXT,
  cardTitle: TEXT,
  projectId: TEXT,
  status: TEXT,                // 'success' | 'failed' | 'skipped'
  branch: TEXT | NULL,
  prUrl: TEXT | NULL,
  prNumber: INTEGER | NULL,
  errorSummary: TEXT | NULL,
  costUsd: REAL,
  inputTokens: INTEGER,
  outputTokens: INTEGER,
  startedAt: TEXT,
  completedAt: TEXT,
  durationMs: INTEGER
}

run_events {
  id: INTEGER PRIMARY KEY AUTOINCREMENT,
  runId: TEXT REFERENCES runs(id),
  cardResultId: TEXT | NULL REFERENCES card_results(id),
  type: TEXT,                  // StreamEvent type or run-level event
  message: TEXT,
  timestamp: TEXT,
  metadata: TEXT | NULL        // JSON blob for extra fields
}
```

**Retention:** Configurable max age (default 30 days) with automatic pruning on startup.

#### AuthProbe

Validates that all required auth tokens and CLI tools are functional before a run starts. Called by `RunOrchestrator` as a pre-flight check.

```typescript
class AuthProbe {
  async checkAll(): Promise<AuthStatus>
}

interface AuthStatus {
  claude: { ok: boolean; error?: string } // `claude --version` or auth check
  gh: { ok: boolean; error?: string } // `gh auth status`
  git: { ok: boolean; error?: string } // `git config user.name` etc.
  notion: { ok: boolean; error?: string } // API test call
}
```

If any check fails, the run is aborted with a specific "re-auth needed" notification.

### API Endpoints — Detail

#### `POST /runs`

Trigger a new queue run.

```typescript
// Request body (all optional — defaults from config)
{
  projectId?: string           // limit to one project (default: all configured projects)
  maxCards?: number            // override maxCardsPerRun for this run
  cardIds?: string[]           // explicit card IDs instead of polling (skip Notion query)
  dryRun?: boolean             // fetch and validate cards without executing
}

// Response: 201 Created
{
  id: string
  status: 'running'
  startedAt: string
  cards: Array<{ id: string; title: string; projectId: string }>
}

// Response: 409 Conflict (run already active)
{
  error: 'run_active'
  activeRunId: string
}
```

#### `GET /runs`

List runs with pagination.

```typescript
// Query params: ?limit=20&offset=0&status=completed

// Response: 200
{
  runs: Array<RunSummary>
  total: number
}
```

#### `GET /runs/:id`

Full run detail including per-card results.

```typescript
// Response: 200
{
  id: string
  status: string
  startedAt: string
  completedAt: string | null
  triggeredBy: string
  cards: Array<{
    id: string
    notionCardId: string
    title: string
    status: string // success | failed | skipped | running | pending
    branch: string | null
    prUrl: string | null
    errorSummary: string | null
    costUsd: number
    durationMs: number
  }>
  summary: {
    totalCards: number
    success: number
    failed: number
    skipped: number
    totalCostUsd: number
    totalDurationMs: number
  }
}
```

#### `WS /runs/:id/stream`

WebSocket endpoint for live event streaming during an active run.

```typescript
// Server → Client messages:
{ type: 'run:status'; status: string }
{ type: 'card:started'; cardId: string; title: string }
{ type: 'card:event'; cardId: string; event: StreamEvent }
{ type: 'card:complete'; cardId: string; status: string; prUrl?: string }
{ type: 'card:failed'; cardId: string; error: string }
{ type: 'run:complete'; summary: RunSummary }

// Client → Server messages:
{ type: 'ping' }             // keepalive
```

Late-joining clients receive a burst of recent events (last 100) on connection to catch up.

#### `POST /runs/:id/stop`

Graceful stop — finish the current card, skip remaining.

#### `DELETE /runs/:id/abort`

Immediate abort — kill the current agent process, mark remaining cards as skipped.

#### `GET /queue`

Preview what would be executed without starting a run.

```typescript
// Response: 200
{
  cards: Array<{
    notionCardId: string
    title: string
    url: string
    projectId: string | null
    hasSpec: boolean          // whether card body is non-empty
    hasTodos: boolean
  }>
  projectsResolved: number
  projectsUnresolved: string[]   // card titles with no matching project
}
```

#### `GET /health`

```typescript
// Response: 200
{
  status: 'ok' | 'degraded'
  version: string
  uptime: number
  auth: AuthStatus
  scheduler: {
    enabled: boolean
    cron: string
    nextRun: string | null
  }
  activeRun: string | null // run ID if one is in progress
}
```

### Docker Setup

The Dockerfile lives at `packages/runner/Dockerfile`. The build context is the repo root so it can access both `packages/runner/` and `packages/shared/`. The app's `src/`, Electron deps, and dev tooling are never copied into the image.

```dockerfile
# packages/runner/Dockerfile
# Build context: repo root (docker build -f packages/runner/Dockerfile .)
FROM node:22-slim AS builder

WORKDIR /build

# Copy workspace root config + both relevant packages
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/ packages/shared/
COPY packages/runner/ packages/runner/

# Install workspace deps (npm will link @allurbase/shared automatically)
RUN npm ci --workspace=packages/shared --workspace=packages/runner

# Build shared first (runner depends on it), then runner
RUN npm run build --workspace=packages/shared \
 && npm run build --workspace=packages/runner

# --- Production image ---
FROM node:22-slim

# Install git, gh CLI, and claude CLI
RUN apt-get update && apt-get install -y git curl openssh-client \
    && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
       | dd of=/usr/share/keyrings/githubcli-archive-keyring.gpg \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
       | tee /etc/apt/sources.list.d/github-cli.list > /dev/null \
    && apt-get update && apt-get install -y gh \
    && npm install -g @anthropic-ai/claude-code \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy built output + production deps only
COPY --from=builder /build/packages/runner/dist/ ./dist/
COPY --from=builder /build/packages/runner/package.json ./
COPY --from=builder /build/packages/shared/dist/ ./shared/dist/
COPY --from=builder /build/packages/shared/package.json ./shared/

# Install production deps only (no workspace link needed — shared is bundled)
RUN npm ci --production --ignore-scripts

EXPOSE 7600

CMD ["node", "dist/index.js"]
```

**Build command** (from repo root):

```bash
docker build -f packages/runner/Dockerfile -t allurbase-runner .
```

The multi-stage build ensures the production image contains zero Electron code, zero dev dependencies, and only the runner + shared package output.

```yaml
# docker-compose.yml (lives at repo root or deployed separately)
services:
  queue-runner:
    build:
      context: .
      dockerfile: packages/runner/Dockerfile
    ports:
      - '7600:7600'
    volumes:
      # Repos (read-write)
      - /mnt/user/repos/project-a:/repos/project-a
      - /mnt/user/repos/project-b:/repos/project-b
      # Auth (read-only)
      - ~/.ssh:/root/.ssh:ro
      - ~/.gitconfig:/root/.gitconfig:ro
      - ~/.claude:/root/.claude # Claude CLI auth (read-write for refresh)
      # Persistence
      - runner-data:/app/data # SQLite DB, logs
      # Config
      - ./config.json:/app/config.json:ro
    environment:
      - NOTION_TOKEN=${NOTION_TOKEN}
      - RUNNER_API_TOKEN=${RUNNER_API_TOKEN}
      - GH_TOKEN=${GH_TOKEN}
    restart: unless-stopped
    deploy:
      resources:
        limits:
          memory: 4G # Claude CLI can be memory-hungry

volumes:
  runner-data:
```

## AllUrBase UI Integration — Detailed Design

### New Settings (schema.ts additions)

```typescript
// Group: Queue Runner
'queueRunner.apiUrl': string           // default: '' (unconfigured)
'queueRunner.apiToken': string         // bearer token for API auth
'queueRunner.autoConnect': boolean     // reconnect on app start (default: false)
```

These follow the existing flat dot-notation pattern and will need corresponding entries in `Settings.vue`.

### Queue Runner Panel

A new panel (sidebar or dedicated view) in AllUrBase that serves as the remote control for the Runner API.

**Panel sections:**

1. **Connection Status** — green/yellow/red indicator + API URL. Fetches `/health` on connect. Shows auth status, scheduler state, active run indicator.

2. **Queue Preview** — fetches `GET /queue` to show pending Notion cards. Each card shows title, project, spec presence indicator. "Run Now" button triggers `POST /runs`.

3. **Active Run** (visible when a run is in progress) — connects to `WS /runs/:id/stream`. Shows:
   - Progress bar (cards completed / total)
   - Current card with live event feed (piped to a terminal-style display or timeline events)
   - Per-card status chips (pending / running / success / failed / skipped)
   - "Stop After Current" and "Abort" controls

4. **Run History** — fetches `GET /runs` with pagination. Expandable rows showing per-card results with PR links, cost, duration. Failed cards show error excerpts.

5. **Schedule** — fetches/updates `GET/PUT /schedule`. Cron expression editor, timezone selector, enable/disable toggle, "Next run at" display.

### Terminal Integration

When viewing an active run's live logs, the user can optionally open a read-only terminal tab that streams the raw agent output from the WebSocket. This reuses the existing terminal panel infrastructure — the tab would be marked as `executionMode: 'remote-stream'` (new mode) with no PTY backing, just WebSocket-fed text.

### Timeline Integration

Run events from the WebSocket can be mapped to `TimelineEvent` objects and rendered in the existing Timeline panel. This provides a unified view of both local agent runs and remote queue runs. The `terminalId` field would use a synthetic ID like `qr-{runId}-{cardId}` to namespace remote events.

## Prompt Template System

The prompt template is central to execution quality. Default template:

```
You are working on the following task card from Notion:

**Title:** {{card_title}}
**Card URL:** {{card_url}}

## Spec

{{card_spec}}

## Acceptance Criteria

{{acceptance_criteria}}

## Checklist

{{card_todos}}

---

**Instructions:**
- Implement the spec above in the current repository.
- Follow existing code conventions (check CLAUDE.md if present).
- Use Conventional Commits: type(scope): description
- Commit after each logical unit of work.
- Do not make changes outside the scope of this card.
- If you encounter a blocker that prevents completion, document it clearly and exit with a non-zero code.

{{#custom_instructions}}
## Additional Instructions

{{custom_instructions}}
{{/custom_instructions}}
```

Users can customize this template in `config.json`. The template engine is Mustache-style with section support (`{{#var}}...{{/var}}` for conditional blocks).

## Safety & Guardrails

| Guardrail                     | Implementation                                                             |
| ----------------------------- | -------------------------------------------------------------------------- |
| **Max cards per run**         | Configurable limit (default 5), hard cap of 25                             |
| **Worktree isolation**        | Every card runs in its own git worktree — no cross-contamination           |
| **PR-only output**            | Cards produce PRs, never direct merges. Human review is always in the loop |
| **Inactivity timeout**        | Configurable (default 5 min). Kill stalled agents, mark card failed        |
| **Run timeout**               | Optional total run duration limit (default: none)                          |
| **Auth pre-flight**           | AuthProbe validates all credentials before first card execution            |
| **Concurrency lock**          | Only one run at a time (409 on concurrent trigger)                         |
| **Kill switch**               | Graceful stop (finish current) and abort (immediate kill) via API          |
| **Worktree cleanup**          | Always runs in finally block. Startup sweep removes stale worktrees        |
| **Container resource limits** | Docker memory cap (recommended 4G) prevents OOM from agent processes       |
| **API authentication**        | Bearer token required on all endpoints. Not exposed publicly               |
| **Config snapshots**          | Each run stores a snapshot of its config for auditability                  |

## Failure Handling

### Per-Card Failures

| Failure type            | Detection                           | Response                                                                     |
| ----------------------- | ----------------------------------- | ---------------------------------------------------------------------------- |
| Agent exits non-zero    | Process exit code                   | Mark card failed, add error log excerpt to Notion comment                    |
| Agent stalls            | No stdout for `inactivityTimeoutMs` | Kill process (SIGTERM → SIGKILL after 10s), mark failed                      |
| Worktree creation fails | Git error                           | Mark card failed, log error, continue to next card                           |
| Push fails              | Git error (auth, remote, conflicts) | Mark card failed with specific error context                                 |
| PR creation fails       | `gh` CLI error                      | Branch is still pushed; mark card failed, note branch name in Notion comment |
| Notion API error        | HTTP error                          | Log and retry once. If persistent, skip card (status unchanged)              |

### Run-Level Failures

| Failure type         | Detection                          | Response                                                                          |
| -------------------- | ---------------------------------- | --------------------------------------------------------------------------------- |
| Auth expired mid-run | CLI/API error codes                | Halt run, notify with "re-auth needed" message                                    |
| Network failure      | Connection errors to Notion/GitHub | Halt run, notify with specific error                                              |
| Container OOM        | Process killed by Docker           | Run terminates; next startup cleans up stale worktrees                            |
| All cards fail       | Result tally                       | Run completes normally (all marked failed), notification includes failure summary |

### Failure Mode Toggle

- **`stop`** (default): Halt the run on the first card failure. Remaining cards stay in queue status.
- **`skip`**: Log the failure, move to the next card. Run continues until queue is empty.

## Claude Auth Strategy

The document's core premise — using idle Max subscription capacity — depends on Claude CLI auth working in a Docker container. This is the highest-risk aspect of the system.

### Option A: Max Subscription (CLI Auth)

- Mount `~/.claude` into the container for OAuth token persistence
- Claude CLI uses browser-based OAuth flow for initial auth (must be done once interactively)
- Token refresh is handled by the CLI itself when possible
- **Risk:** If the token expires and cannot auto-refresh, the run fails and the user must re-auth manually
- **Mitigation:** AuthProbe checks auth status before each run. NotificationService sends "re-auth needed" alert immediately

### Option B: Anthropic API Key

- Set `ANTHROPIC_API_KEY` env var in the container
- Rock-solid auth, no expiry concerns, no browser interaction needed
- **Trade-off:** Billed per token, does not use Max subscription included usage
- **Best for:** Users who want reliable automation and are willing to pay API costs

### Option C: Hybrid (Recommended)

- Configure both: Max CLI auth as primary, API key as fallback
- AuthProbe checks CLI auth first. If it fails, switch to API key mode for that run
- Notify user that the run fell back to API billing
- User can re-auth CLI at their convenience without losing overnight runs

## Notion Side Setup

1. Create a Notion internal integration at `notion.so/my-integrations`
2. Share the Kanban database with the integration
3. Add the queue status value (e.g., "Queued for Auto") as a status option on the Kanban
4. Optionally add a "Project" select/relation property to cards (maps to `config.projects[].name`)
5. Write clear specs on cards — the agent only knows what the card says

**Recommended card structure for best results:**

```
# Card Title: [clear, action-oriented title]

## Spec
[Detailed description of what to implement]

## Acceptance Criteria
- [ ] Criterion 1
- [ ] Criterion 2

## Notes
[Any additional context, file paths, constraints]
```

## Out of Scope (V1)

- **Card prioritization or ordering** — V1 processes cards in Notion query order. Priority-based ordering is V2.
- **Parallel card execution** — V1 is strictly sequential. Parallel execution across worktrees is V2.
- **Auto-merging PRs** — PRs are always created for human review.
- **Cost-based limits** — No "stop after $X spent" in V1. Phase 3 WS-G cost tracking could integrate later.
- **Agent model selection per card** — V1 uses the globally configured agent command and flags.
- **Web UI dashboard** — The AllUrBase panel is the UI. No separate web dashboard in V1.
- **Multi-agent per card** — One agent per card. Orchestrator-style multi-agent patterns are future work.

## V2 Roadmap (Future)

- **Parallel execution** — Multiple cards concurrently in separate worktrees (with configurable concurrency limit)
- **Card prioritization** — Sort by Notion priority property, manual ordering, or estimated complexity
- **Per-card agent config** — Card property maps to agent model/flags overrides
- **Cost guardrails** — Integration with cost tracking to enforce per-run and per-card budgets
- **Retry logic** — Configurable retry count for failed cards with exponential backoff
- **Webhook triggers** — Notion webhook to trigger runs on card status change (replaces polling)
- **Run chaining** — Dependent cards that execute in sequence within a run
- **PR status tracking** — Monitor PR review status, re-run on review feedback
- **Web dashboard** — Standalone web UI for monitoring without AllUrBase open

## Implementation Path

### Phase 0: Monorepo & Shared Package Setup

Deliverable: npm workspaces configured, shared package scaffolded, StreamParser extracted.

1. **Configure npm workspaces** — add `"workspaces": ["packages/*"]` to root `package.json`. Create `tsconfig.base.json` with shared compiler options.
2. **Scaffold `packages/shared/`** — `package.json` (`@allurbase/shared`), `tsconfig.json` (extends base), `tsup.config.ts`, barrel `src/index.ts`.
3. **Extract stream event types** — move `StreamEvent`, `HandoffData`, `AgentCostData` from `src/shared/streamEvents.ts` into `packages/shared/src/stream-events.ts`. Update the app's import paths to use `@allurbase/shared`. Leave the original file as a re-export shim during transition if needed.
4. **Extract StreamParser core** — pull the JSON state machine and event emission logic from `src/main/services/StreamParserService.ts` into `packages/shared/src/stream-parser.ts` (EventEmitter-based, no Electron deps). Refactor the app's `StreamParserService` to import from `@allurbase/shared` and wrap with IPC dispatch.
5. **Define shared run types** — create `packages/shared/src/run-types.ts` (RunSummary, CardResult, RunConfig, WebSocket message types) and `packages/shared/src/notion-types.ts` (NotionCard, QueuePreview).
6. **Verify app still builds** — run `npm run build` from root, confirm electron-vite picks up the workspace-linked `@allurbase/shared` without issues.

### Phase 1: Core Pipeline (MVP)

Deliverable: A working queue runner that polls Notion, executes cards, and produces PRs.

7. **Scaffold `packages/runner/`** — `package.json` (`@allurbase/runner`), `tsconfig.json`, `tsup.config.ts`, Fastify entry point. Depends on `@allurbase/shared`.
8. **NotionClient** — fetch queued cards, update statuses, add comments, block-to-markdown conversion
9. **GitOpsService** — worktree create/remove, branch push, PR creation via `gh`
10. **CardExecutor** — agent spawn, `StreamParser` from `@allurbase/shared`, inactivity timeout, success/failure handling
11. **RunOrchestrator** — sequential card loop, failure mode, run state machine
12. **RunStore** — SQLite schema, run/card persistence, event logging
13. **REST endpoints** — `POST /runs`, `GET /runs`, `GET /runs/:id`, `POST /runs/:id/stop`, `DELETE /runs/:id/abort`, `GET /queue`, `GET /health`
14. **Auth** — bearer token middleware, AuthProbe pre-flight checks
15. **Dockerize** — multi-stage Dockerfile (build context = repo root), docker-compose, volume mounts

### Phase 2: Scheduling & Notifications

16. **Scheduler** — `node-cron` integration, `GET/PUT /schedule` endpoints
17. **NotificationService** — Discord webhook adapter, ntfy adapter, generic webhook
18. **Config hot-reload** — watch `config.json` for changes, apply without restart

### Phase 3: AllUrBase Integration

19. **Settings additions** — `queueRunner.*` keys in schema.ts + Settings.vue
20. **Queue Runner panel** — Vue component connecting to REST + WebSocket API
21. **Live log streaming** — WebSocket → terminal tab or timeline events
22. **Run history view** — paginated list with expandable card results

### Phase 4: Live Streaming & Polish

23. **WebSocket endpoint** — `WS /runs/:id/stream` with late-join catchup
24. **Timeline integration** — map WebSocket events to `TimelineEvent` objects using shared types from `@allurbase/shared`
25. **Error UX** — connection loss handling, reconnect logic, degraded state indicators

## Open Questions

1. **Claude CLI auth in Docker** — What is the exact OAuth token lifetime for Max subscriptions? Can `claude auth refresh` be run non-interactively? This needs hands-on testing in a container.
2. **Notion block-to-markdown fidelity** — How well do complex Notion blocks (tables, toggles, databases) convert to markdown that an agent can parse? May need a "supported block types" guide for card authors.
3. **`gh` CLI in Docker** — Does `GH_TOKEN` env var suffice, or does `gh auth login` need to run once? (Likely just the env var, but needs verification.)
4. **Unraid-specific networking** — Does the container need host networking for git SSH, or is bridge mode sufficient with SSH key mounts?
5. **Run log retention** — Should `run_events` be stored in SQLite (queryable but grows fast) or rotated log files (lighter but less queryable)?
6. **API versioning** — Should the API have a version prefix (`/v1/runs`) to allow the runner and app to evolve independently? Likely yes, since they ship on different cadences (Docker image vs Electron release).
7. **electron-vite workspace resolution** — Does electron-vite correctly resolve `@allurbase/shared` via npm workspace symlinks, or does it need an explicit alias in `electron.vite.config.ts`? Needs testing during Phase 0.
8. **Shared package publish strategy** — `@allurbase/shared` is workspace-internal only (not published to npm). Confirm that `tsup` bundling in the runner inlines shared code so the Docker image doesn't need workspace symlinks at runtime.
9. **Root `package.json` split** — The app's dependencies currently live in the root `package.json`. Should they stay there (simpler, app-at-root) or migrate into a `packages/app/package.json` eventually? Deferring is fine for V1, but worth deciding before the dep list grows further.

## Success Criteria

- User configures 3 repos and a Notion Kanban in `config.json`
- User tags 5 cards as "Queued for Auto" across those repos before bed
- Cron fires at 2 AM, runner starts, AuthProbe passes
- Each card produces an isolated branch, conventional commits, and a PR
- Failed cards get commented with failure context and returned to "Not Started"
- Successful cards are moved to "In Review" with PR link in Notion comment
- Discord notification arrives: "Run complete: 4/5 succeeded, 1 failed. PRs: [links]"
- User reviews PRs in the morning from GitHub
- User opens AllUrBase, connects to runner API, sees run history with per-card details
- Zero risk of data loss: worktree isolation, PR-only output, kill switch available
