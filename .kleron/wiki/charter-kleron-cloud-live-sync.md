---
title: 'Charter: Kleron Cloud — Live Sync & Agent Coordination'
created: '2026-12-23T02:14:37.483Z'
updated: '2026-12-23T02:14:37.483Z'
---
# Charter: Kleron Cloud — Live Sync & Agent Coordination

> **Status:** Draft Charter (for cross-comparison)
> **Date:** 2026-12-22
> **Related:** [[spec-kleron-remote]], [[spec-familiar]], [[spec-hub]], [[spec-workspaces]]

---

## 1. Problem Statement & Core Thesis

Relying on git commits, branches, and pull requests to coordinate teammates and agents fails for structural reasons—not merely because `.kleron/` creates repo churn:

- **Batch latency:** Nothing is visible to another machine, teammate, or agent until someone commits, pushes, and (usually) merges. By the time a PR opens, parallel agents have already diverged or duplicated work.
- **Branch isolation:** A spec edited on `feat/a` is invisible to agents running in worktrees on `feat/b`.
- **Conflict friction:** Concurrent writes to shared JSON/Markdown state (`board.json`, card files, specs) produce noisy diffs, overwrites, and git-checkout wipes (Kleron already maintains `BoardBackupService` solely to auto-heal `.kleron/board` after branch switches).
- **Zero ephemeral awareness:** Git cannot represent live execution state—who is actively editing which files right now, which agent is blocked waiting on an answer, or which checks just failed.

Moving flat files to a separate git branch, a second git repo, or Dropbox-style folder sync does **not** fix this. It reproduces the same batch latency, conflict modes, and blindness to live execution in a second location.

### Core Thesis

**Demote git back to what it excels at** (immutable source code history, branches, releases) and introduce **Kleron Cloud** as a **live, local-first state and coordination plane** for work, knowledge, presence, and agentic handoffs—replacing disjointed Discord/Slack status chatter with structured signals produced directly by the work itself.

---

## 2. Principles & Relationship to Golden Rule 3

Rather than working around Golden Rule 3 (*"Kleron's core is built for one person working on their own machine; collaboration stays at the edges"*), this charter proposes an explicit, clean architectural boundary that preserves its intent without crippling live coordination:

1. **Local-first completeness:** Every Space operates against a local SQLite store with 0 ms read/write latency. Solo, offline Kleron requires no account, no server, and no background network activity.
2. **Sync is an attached transport, not a mandatory dependency:** Connecting a Space to a Sync Server attaches a WebSocket sync engine to the exact same local store. Disconnecting degrades gracefully back to full local operation.
3. **Self-hostable parity:** Hosted Kleron Cloud runs the exact same open Sync Server binary and protocol that anyone can self-host (single Docker container, LAN, or Tailscale).
4. **Actionable coordination, not multiplayer theater:** No gimmicky 1:1 cursor-chasing in code editors. Sync exists to eliminate manual status updates, prevent collisions early, unblock paused agents, and propagate decisions live.
5. **Strict terminology hygiene:** Never reuse reserved Kleron terms—**Hub** (home surface, `[[spec-hub]]`), **Space** (workspace container), **Kleron Remote** (single-desktop phone PWA, `[[spec-kleron-remote]]`), or **Familiar** (local assistant, `[[spec-familiar]]`). This charter uses **Sync Server / Kleron Cloud**, **Sync Room** (a Space's remote channel), **Lease** (ephemeral presence/touch claim), and **Escalation** (routable `ask_user` / `blocked` interrupt).

---

## 3. Goals & Non-Goals

### Goals
- **Sub-second propagation** of Kanban board, cards, workstreams, wiki/specs, check runs, and decisions across machines, teammates, and live MCP agent sessions.
- **Conflict-free concurrent edits** by humans and agents across both structured fields and long-form markdown specs.
- **Live execution awareness:** active agent status, real-time file touch-maps (collision warnings before merge conflicts), routable `ask_user`/`blocked` escalations, and live decision nudges pushed into running agents.
- **Pre-PR review & handoff:** attach live diffs, check runs, and preview screenshots to `In Review` cards so teammates (or review agents) can iterate before a GitHub PR exists.
- **Unified local storage:** eliminate the current split brain between `.kleron/` flat files and `userData` SQLite (`chat.db`, `task_worktrees`, `check_runs`).

### Non-Goals (v1)
- Replacing git for source code storage, branching, merging, or releases.
- Real-time 1:1 multiplayer code editing or cursor streaming in CodeMirror code tabs.
- Syncing full raw chat transcripts by default (selective sharing / structured handoffs only).
- Requiring a Kleron Cloud account or hosted-only service.
- Shipping a standalone headless daemon in v1 (following `[[spec-familiar]]` D2: connected desktop instances act as live nodes first; headless worker runners are a later phase).

---

## 4. Architecture: The Three-Class Live Data & Sync Model

```mermaid
flowchart LR
  subgraph Client["Kleron Desktop (Electron Main)"]
    UI["Renderer UI (Vue / Pinia)"]
    MCP["KleronMcpService (CLI & ACP Agents)"]
    SVC["Kanban / Wiki / Workstream Services"]
    DB["Local Space SQLite (WAL + FTS5 + Yjs)"]
    SYNC["SyncClient (Outbox + Yjs + Presence)"]
    UI <-->|"IPC + windowBroadcast"| SVC
    MCP <-->|"Direct service calls"| SVC
    SVC <--> DB
    DB <--> SYNC
  end

  subgraph Server["Sync Server (Self-Hosted or Kleron Cloud)"]
    WS["Multiplexed WebSocket Gateway"]
    OPLOG["Class A: Op Log + State Store"]
    YRELAY["Class B: Yjs Delta Store / Relay"]
    PRES["Class C: In-Memory Presence + TTL"]
    BLOBS["Side-Channel: Ephemeral Patch / Media Blobs"]
    WS --> OPLOG
    WS --> YRELAY
    WS --> PRES
  end

  SYNC <-->|"TLS WebSocket"| WS
  SYNC <-->|"HTTPS Content-Addressed"| BLOBS
```

### Identity Prerequisite: Decouple Space IDs from Local Paths
Today `src/main/services/chatDbRouting.ts` and `src/main/services/BoardBackupService.ts` key storage by `sha256(pmRootPath)`. Cross-machine sync requires a **stable `space_uuid`** independent of filesystem layout. Each machine keeps a local binding table mapping `space_uuid ↔ local pmRoot / repo folders` (e.g., `C:\Users\micha\Projects\kleron` on Windows and `~/src/kleron` on macOS bind to the same Space).

### Three Sync Classes Over One Multiplexed WebSocket

Trying to force all state through one primitive (git, file sync, or CRDTs) breaks down. Kleron's live data divides cleanly into three classes:

| Class | Data | Sync Mechanism | Conflict Strategy | Persistence |
|---|---|---|---|---|
| **Class A: Structured State** | Board columns, card metadata, workstreams, check runs, escalations & answers, decision records | Optimistic SQLite write + `sync_outbox` op log + server monotonic `server_seq` | **Field-level HLC LWW** (per-field merge, never per-file) | Local SQLite + Server DB |
| **Class B: Collaborative Text** | Wiki docs, card bodies / specs | **Yjs CRDT** binary updates + materialized plain markdown & FTS5 index | Character-level CRDT merge (human + agent safe) | Local SQLite + Server delta log/snapshots |
| **Class C: Ephemeral Presence** | Active agent runs, file/worktree touch-maps, worker availability, live waiting/responding state | In-memory Pub/Sub + 15–30 s TTL heartbeats | Last heartbeat wins; auto-expires on crash/sleep | Memory only (never persisted) |

#### Class A — Structured Operational State (Linear / Replicache Pattern)
- Every local mutation commits immediately to local SQLite (0 ms UI lag) and appends an idempotent op to `sync_outbox`:
  `{ opId, spaceId, entityType, entityId, field, value, hlc, actor: { userId, machineId, agentId? } }`.
- When connected, `SyncClient` flushes `sync_outbox`; the server stamps a monotonic `server_seq`, persists the op, and fans out deltas to subscribed peers.
- Because merges are **per-field**, moving Card #42 to `In Review` on Machine A while updating its priority or attaching a check run on Machine B merges cleanly with zero conflicts.
- Offline edits queue in `sync_outbox`; on reconnect, the client pulls `server_seq > last_seen_seq`, reconciles per field by HLC, and flushes queued ops.
- **Built-in history:** The op log provides an attributed audit trail (human vs. specific agent and machine) without reinventing version control.

#### Class B — Collaborative Long-Form Text (Yjs + Agent Diff Bridge)
- Wiki docs and card bodies store compact Yjs state + incremental updates in SQLite, synced as binary frames over the same WebSocket.
- CodeMirror 6 (already Kleron's editor) has mature Yjs bindings (`y-codemirror.next`) for live human co-editing.
- **Agent write bridge (critical):** Agents do not emit keystrokes—they call `kleron_wiki_update` or `kleron_kanban_update_card` with markdown. Main-process `WikiService` / `KanbanService` computes a minimal Myers diff against the current `Y.Text` and applies targeted Yjs insert/delete operations. An agent updating §4 never clobbers a human simultaneously editing §1.
- **Instant MCP reads & search:** Every Yjs update synchronously refreshes a materialized `body_markdown` column, SQLite FTS5 index, and wikilink/backlink table so `kleron_wiki_search` and `kleron_wiki_read` never pay CRDT decoding overhead.

#### Class C — Ephemeral Presence & Execution State
- Broadcasts live signals git cannot model:
  - **Active runs:** `{ cardId, actor, model, machineId, phase, checkState, updatedAt }`.
  - **Touch-map leases:** `{ machineId, actor, cardId, branch, files: string[] }` derived from active worktrees, agent file edits, and dirty git status.
  - **Worker readiness:** online machines/capabilities eligible for task dispatch.
- TTL-bounded (15–30 s heartbeat). If a laptop closes or an agent crashes, its lease expires automatically—no zombie locks.

#### Side-Channel: Ephemeral Artifact & Patch Blobs
- Pre-PR unified diffs, preview screenshots, and bulky check logs travel over content-addressed HTTPS (`PUT/GET /spaces/:id/blobs/:sha256`) with configurable retention/TTL, referenced by hash from Class A records. This keeps the WebSocket delta stream small and prevents megabyte payloads from bloating SQLite op logs.

---

## 5. Integration with Kleron's Existing Codebase

This architecture fits Kleron's existing process boundaries cleanly without rewriting the app shell:

- **Existing SQLite infrastructure:** Kleron already runs per-space `better-sqlite3` in WAL mode with schema migrations and FTS5 (`src/main/services/ChatDatabase.ts`, `src/main/services/migrations/`). Extending the Space DB to own board, workstreams, wiki, and sync tables unifies `task_worktrees`, `check_runs`, `cards`, and `wiki_docs` into one transactional store.
- **Service boundary unchanged:** `KanbanService`, `WikiService`, `WorkstreamService`, and `TaskWorktreeService` remain the sole API surface.
- **Zero-change MCP live reads/writes:** Every tool in `src/main/kleron-tools/` (`kanbanFor`, `wikiFor`, `workstreamsFor`) already calls main-process services directly. All CLI and ACP agents immediately gain live cross-machine visibility with no prompt or tool-schema overhaul.
- **Renderer stays event-driven:** Inbound remote deltas apply to local SQLite and emit the existing `windowBroadcast` events (`kanban:changed`, `wiki:changed`, `workstreams:changed`, `task:bindings-changed`, `checks:run-changed`), plus new `sync:status-changed`, `sync:presence-changed`, and `sync:escalation-changed` broadcasts.
- **Respecting renderer-owned chat persistence:** As noted in `[[spec-kleron-remote]]`, `ChatMessage` aggregation/persistence currently runs in the renderer (`useRemoteBridge`). By keeping raw chat transcripts local by default and syncing **structured escalations, answers, review bundles, and handoff briefs** directly in main, Kleron Cloud avoids blocking v1 on refactoring chat persistence out of the renderer.
- **`.kleron/` migration & optional export:** Existing `.kleron/board` and `.kleron/wiki` vaults import into Space SQLite on opt-in/upgrade. An optional **one-way export/mirror** to `.kleron/` (never the source of truth) supports repo snapshots or external tools without Chokidar race conditions or `BoardBackupService` git-wipe recovery.
- **Relationship to `[[spec-kleron-remote]]`:** Kleron Remote remains the lightweight single-desktop phone PWA over Tailscale; Kleron Cloud is the desktop-to-desktop and team Sync Server (which Remote can later consume for a unified multi-machine view).

---

## 6. Core Live Workflows (Replacing Discord/Slack Chatter)

| Former Slack/Discord Message | Live Kleron Primitive |
|---|---|
| *"Anyone touching auth right now?"* | **Collision Warnings (Class C):** Live touch-map leases detect overlapping file/worktree edits before merge conflicts form, alerting both the UI and active agents via soft warnings on tool calls. |
| *"Hey I'm stuck, what should X do?"* | **Routable Escalations (Class A + C):** `kleron_ask_user` / `kleron_task_blocked` publishes a live escalation. You (on another machine) or a teammate answers it; the reply unblocks the paused MCP call on the originating machine and attaches the decision to the card/spec. |
| *"FYI we changed the spec"* | **Live Decision Push (Class A/B → MCP):** Kleron tracks which active agent sessions read a given wiki doc or card. When that doc or a linked decision updates, connected sessions receive a structured context nudge on their next tool boundary/turn. |
| *"Can you take a quick look before I open a PR?"* | **Pre-PR Review Bundles (Class A + Blobs):** Moving a card to `In Review` attaches the live unified diff, check run output, and preview screenshots. Teammates leave inline notes or bounce feedback directly back to the working agent before any PR noise hits GitHub. |
| *"Can you run this on the Mac / GPU box?"* | **Cross-Machine Handoff (Class A + C + Blobs):** Dispatch a card to another online machine/worker with its card state, spec revision, handoff summary, and optional WIP patch—no throwaway WIP branches required. |

---

## 7. Security, Trust & Governance

- **Remote agents are untrusted input:** Another person's agent (or a remote worker) can propose card edits, create escalations, update specs per room ACL, and attach review diffs—but **never execute shell commands, edit local source files, or bypass local `gateOr` approval cards** on your machine.
- **Authentication & device tokens:** Extend `[[spec-kleron-remote]]`'s device-pairing and scoped SHA-256 token model (`read` / `write` / `admin`), with per-device revocation and an append-only audit log.
- **Transport & optional E2EE:** TLS mandatory in transit. Envelope design keeps op values, Yjs updates, and blob payloads cleanly separable from routing headers (`spaceId`, `server_seq`, `docId`) so **per-Space end-to-end encryption** (client-held Space key) can be layered in without redesigning the wire protocol.
- **Experience mode gating:** Ship behind `sync.enabled` with `tier: { min: 'advanced' }` (off by default), honoring Kleron's experience-mode contract (`src/shared/settings/metadata.ts`).

---

## 8. Phased Delivery Roadmap

### Phase 0 — Local Unification (No Server Required)
- Introduce stable `space_uuid` + local path binding table.
- Move canonical board, card, workstream, and wiki storage into Space SQLite (with Yjs doc state, materialized markdown, and FTS5/wikilink index).
- Build one-time `.kleron/` importer + optional one-way `.kleron/` markdown export.
- **Value delivered standalone:** eliminates git-checkout board wipes, removes Chokidar watcher races, unifies `task_worktrees` + `check_runs` + cards transactionally, and gives instant structured doc history.

### Phase 1 — Sync Server MVP (Single User, Multi-Machine)
- Build thin TypeScript Sync Server (shared types from `src/shared/`, WebSocket gateway, SQLite/Postgres backing store, single-container Docker self-host + hosted Kleron Cloud option).
- Implement Class A op-log sync, Class B Yjs doc sync (with agent diff bridge), and Class C presence + routable escalations.
- **Milestone bar:** Start a card on Desktop → agent hits `kleron_ask_user` / `kleron_task_blocked` → answer from Laptop → Desktop agent resumes live and board/wiki stay in lockstep.

### Phase 2 — Live Agentic Coordination
- Active file touch-map leases and pre-conflict collision warnings (UI + MCP soft warnings).
- MCP read-tracking and live decision nudges pushed into running agent sessions.
- Pre-PR `In Review` bundles (ephemeral patch blobs, check output, preview screenshots, live review bounce-back).

### Phase 3 — Multi-User Teams & Worker Dispatch
- Multi-user org/room ACLs, actor attribution (`userId` + `machineId` + `agentId`), and cross-machine card dispatch.
- Per-Space E2EE option and optional headless worker runner for always-on build/agent boxes.

---

## 9. Open Decisions & Cross-Comparison Questions (for Review vs. Astra)

These are the core architectural forks worth comparing explicitly across charters:

1. **Storage cutover scope (Phase 0):** Should SQLite become the canonical local store for *all* Spaces (with optional one-way `.kleron/` export), or should unsynced Spaces stay on `.kleron/` flat files and only synced Spaces use SQLite + CRDT? *(This charter favors unified SQLite to avoid maintaining two storage engines and dual bug surfaces; the tradeoff is changing the "git-tracked `.kleron/` by default" pitch.)*
2. **Sync backend: thin custom server vs. existing local-first framework:** Is a ~2k-LOC custom TypeScript WebSocket server (HLC op log + Yjs + presence) better for self-hosting parity and custom agent nudges, or is adopting a framework (Zero, ElectricSQL, PowerSync, Hocuspocus) worth the external runtime dependency?
3. **Wiki conflict granularity:** Is full character-level Yjs (plus Myers diffing for agent writes) worth the implementation cost, or would block/section-level LWW cover 95% of human + agent edits more simply?
4. **WIP code handoff transport:** Should pre-PR diffs and cross-machine WIP code travel as ephemeral patch blobs on the Sync Server (zero git remote pollution), or via dedicated git refs (e.g., `refs/kleron/wip/<cardId>`)?
5. **Chat sync boundary:** Should v1 keep chat transcripts local and sync only structured escalations/briefs (sidestepping renderer-owned chat persistence), or pull chat persistence into the main process first so full conversations sync live across machines?
6. **E2EE vs. server-side features:** If a Space is end-to-end encrypted, the server cannot index search, generate catch-up briefs, or send rich push notifications. Should E2EE be a per-Space opt-in toggle?
