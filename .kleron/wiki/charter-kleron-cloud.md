---
title: Kleron Cloud — Local-first project coordination
created: '2026-12-23T04:20:52.937Z'
updated: '2026-12-23T17:00:00.000Z'
---
# Kleron Cloud — Local-first project coordination

**Consolidated proposal · 22 December 2026 · Revised after cross-review & design interview (23 December 2026)**

**Recommendation.** Make live project coordination part of Kleron Desktop. Offer Kleron Cloud as an optional service that extends the same workflows across devices, people and workers. Start by proving the value on one machine with two independent agents.

The first experiment uses two worktrees on one desktop with sync disabled. Section 3 covers the boundaries between Cloud, Remote and Familiar Squads. Section 9 records the design decisions locked in the design interview and the empirical tests that remain before expanding. This charter sets a direction. A storage migration, a hosted launch and any change to Golden Rule 3 each need a separate decision.

## 1. The problem we want to solve

At 10:00 a developer decides that only blocking dependencies should prevent a card from starting. One agent is implementing scheduling. Another is building the board. They work in different files, so neither sees a merge conflict. At 10:20 a reviewer discovers that the board disables cards the scheduler would start.

The team had the answer twenty minutes earlier. The developer had no easy way to see who still needed it.

Kleron should shorten the time between a decision and the affected work reflecting it. A developer should be able to answer once, see who received the answer and verify the outcome before opening a pull request. Git remains available for code, review and any documents the owner chooses to commit. Coordination must work between commits and across branches.

### How that morning should go

1. Both cards link to the same spec. Kleron shows which revision each session read through its tools, alongside the relevant work in progress.
2. The developer answers a question on the scheduling card. They confirm the answer as a project decision and link it to the changed requirement.
3. Kleron alerts both sessions. The board agent acknowledges the change. The scheduler is mid-turn, so its card shows **Pending** until the session can receive the update.
4. The reviewer opens the two cards and checks the same example against both implementations. An informational link leaves the card available. A blocker prevents a start. The checks identify the revisions they tested.
5. A month later, someone asking why the board behaves this way can follow the decision to its author, rationale, examples and any later replacement.

This should work with two local worktrees. Put one agent on a teammate’s desktop and answer from a laptop, and the same cards, controls and history should tell the story.

## 2. What belongs on every desktop

A person can manage a project offline, by hand, without an account, subscription or sync service. Agents retain the connectivity requirements of their chosen providers. Connecting a project to Cloud uses User and Organization accounts (see §9) and extends the same board, wiki and review tools to more participants.

| Capability | On one machine | When connected |
| --- | --- | --- |
| Project state | One board, wiki and revision history across worktrees | Authorized copies catch up even when devices are online at different times |
| Awareness | See work in progress, dependencies, observed edits, blockers and check results | Include permitted remote activity, its source and when it was last seen |
| Coordination | Claim a card, route a question, record a decision and review the result | Answer elsewhere, coordinate exclusive starts and transfer work |
| Project memory | Search decisions, evidence and previous attempts | Share selected records while keeping private context local |

### Awareness, coordination and conversation

**Awareness is automatic within the chosen sharing scope.** Use facts Kleron already observes. A changed file is evidence of an edit. An agent’s declared scope is an intention. Neither establishes that a task is complete. Show the difference, warn about relevant overlaps and let stale activity expire. Collecting these signals requires no model call.

**Coordination follows explicit rules.** A dependency can prevent dispatch. A changed decision can flag a review. A question can reach the person allowed to resolve it. Target sessions by linked cards, dependencies, revisions read and relevant file overlap. File overlap warrants a warning. Only an explicit project rule can block work.

**Conversation is optional.** Keep Delegator for bounded jobs. If a running session needs another session’s judgment, start with one explicit question, one response, a time and cost limit, and a request for evidence. No automatic reply chains or further delegation. An agent’s answer remains a proposal until an authorized person accepts it. Defer autonomous negotiation until a concrete task demonstrates a need.

**Model context has a budget.** Combine repeated events into one notice per relevant change. Give each session a token and notification budget, with details available on demand. If that budget runs out, keep unresolved decisions visible on the card and in the UI. Never mark a withheld notice as delivered. Measure added tokens, extra turns and interruptions per task.

The initial scope excludes multiplayer code editing, a general chat replacement, automatic transcript sharing and a new unattended remote runner.

## 3. Where Cloud, Remote and Familiar Squads meet

A developer might see the same card on a desktop, a phone and a teammate’s laptop. All three should agree on who owns the work and whether a question has been answered. Each device still has its own permissions.

| Component | Responsibility | Boundary |
| --- | --- | --- |
| Kleron Desktop | Own the local project copy, show decisions, run sessions and enforce local permissions. | Works with sync disabled. The Hub remains the home surface and a Space remains a local workspace. |
| Kleron Cloud | Deliver selected project state across time and devices. Confirm shared claims, resolutions and transfers. | Project membership alone grants no control over a desktop, its private chats or its tools. |
| Kleron Remote | The early prototype explores a phone paired with one running desktop. A paired user could inspect or control that desktop within the granted scope. | Pairing alone grants no shared project role. Keep direct access possible without Cloud. A sleeping host cannot act on a phone command. |
| Familiar Squads | On the executing desktop, route eligible work to a Familiar, enforce pauses, allowances and job limits, and return results or requests to the owner. | A synced card is visible work. Automatic pickup requires local opt-in, eligibility and a confirmed claim. A teammate’s edits cannot enable a squad or raise its allowance. |

### One request, several ways to see it

Suppose a Familiar working on the board needs to know whether informational links block a start. It files a request in **Needs you** and continues other work. The owner may see the request through the Hub, an existing connector or, eventually, Remote. They can deliberately share the project question with a teammate. The private job transcript stays on the host.

- **Answering a project question** records an attributed resolution against that question and revision. An authorized teammate can supply it. The owner can see it from the original request.
- **Approving a local action** requires the executing desktop to validate the operator, device scope and still-open request. Answering a requirement never approves a shell command, a purchase or a post as the owner.
- **Resuming a session** depends on its actual state. A Squad request can leave the job running. Closing the request must never launch another copy of the job.

Give each request a stable ID across views. If the phone and desktop answer the same request, show the accepted outcome on both and retain the other reply as an alternative. If the phone displays an old prompt after a transfer, show the new owner and require a fresh decision. Never replay an old approval against a new job.

### Where the designs can conflict

- **Two squads see one eligible card.** Today a Squad job can reassign a local card binding. For a shared card, confirm ownership before dispatch, including retries and manual starts. A local binding cannot override a shared claim. Separate checkout by a chat from exclusive ownership of the card. A pause, exhausted allowance or disabled Space still prevents a local start.
- **Two desktops run the same schedule.** A card claim cannot prevent duplicate jobs when the schedule itself creates the cards. Keep schedules local by default. Before sharing a schedule, choose a designated runner or confirm one start per scheduled occurrence. Test sleep, clock changes and restart.
- **Several channels notify one person.** Reuse the existing Squad request and connector actions. Group repeated notices, let the owner choose where to receive them and reflect completion everywhere. Review what content may cross each channel separately.
- **A phone needs to work while the desktop sleeps.** Explore a limited Cloud view for project questions only. It would need its own device enrollment, keys and permissions. Keep desktop control unavailable until the paired host is reachable. Do not make the phone prototype a dependency of desktop sync.

The current reference points are [[spec-kleron-remote]], [[spec-familiar-squad]], [[spec-squad-hardening]], [[spec-familiar-connectors]] and [[spec-settings-squad]]. The phone workflow above is a proposal. The first experiment needs neither a phone client nor a new Squad scheduler.

## 4. Shared identity, ownership and recovery

For a connected project, link each local Space explicitly to a durable project ID. Reuse existing Space and folder identities where possible. Map each shared repository ID to its local checkout. Git remotes and folder names can suggest a match, but a person confirms ambiguous mappings.

For shared file references, pair the repository ID with a relative path using forward slashes. Preserve case. Include the base commit for patches. Two repos may both contain `src/index.ts`. An unmapped repo, ambiguous case or path outside its root must stop automatic application and prompt for review. Test moved projects and multiple worktrees across operating systems. Existing chat and board backup locations depend on local paths, so verify those bindings before moving data.

| Change | Behavior |
| --- | --- |
| Card fields, comments and checks | Save locally. Combine independent edits. Preserve attributed entries and surface incompatible workflow changes. A delayed check belongs to the revision it tested. |
| Wiki and card text | Save edits offline. Preserve the author’s starting revision with every merge strategy. Keep history and flag competing requirements for review. |
| Live activity | Send temporary updates that expire. A silent machine’s status becomes **Unknown**. Silence never releases ownership or starts replacement work. |
| Exclusive claims, accepted resolutions and handoffs | The standalone desktop confirms local actions. Connected projects use one shared coordinator. Record a request ID and outcome so retries cannot start work twice. |

### When an owner disappears

An authorized human can **Force reclaim** a card after reviewing the last known activity and the risk of duplicate work. Record who acted, why, the previous owner and the new assignment. Each ownership change advances a number called the claim revision.

If the old agent returns with revision 4 after a transfer to revision 5, it cannot complete, release or transfer that card. Check the revision at the point where each ownership-dependent action takes effect, including queued retries. Preserve late work as a reviewable proposal. Independent edits such as a comment can still be accepted. An offline process may continue editing its own files, so show that risk before reclaiming.

### What users see during an outage

Show the last successful sync, queued uploads, rejected changes, conflicts and last confirmed progress for each device where known. Report backup and restore status separately. A connected socket says little about whether work is safe.

People can edit, draft replies and record intent offline. Wait for confirmation before starting exclusive work, accepting a binding answer or transferring ownership in a shared project. People may continue independently with a visible duplication warning. Reconnect without silently losing work, even after the service has compacted old history.

The coordinator confirms at most one authorized resolution per open question. A later correction records which decision it replaces and alerts affected work. An uncertain result after a crash requires reconciliation before retry.

### Disconnecting, leaving and taking a copy

A temporary disconnect keeps membership and pending work. Leaving a project ends participation. Before voluntary departure, show unsent changes, outstanding claims, retained data and available export options. Offer to transfer responsibilities. Voluntary exit of the last Project Admin is blocked until another admin is promoted or the project is archived. If a sole admin vanishes permanently, remaining members fork their local copy into a new project ID with full history and fresh ownership.

Define the project’s retention and export policy before inviting people. Voluntary exit offers a clean export or fork under a new project ID, preserving attribution and dropping claims, keys and automation. Forced removal revokes sync and keys immediately and preserves the departing member’s existing local copy and unsent drafts. On removal, stop delivering new project changes to the former member and renew access keys. Previously downloaded copies may remain readable offline. A returning device must reconcile permissions before uploading pending edits. Preserve rejected work locally for review under the applicable policy.

## 5. What an agent actually receives

**Document edits.** Return a revision on read. For whole-document writes, use the revision the agent read (`baseRev`) to identify its intended changes. Apply those changes against current text only when safe. If the base is unavailable, ask for a fresh read. If edits overlap ambiguously or an applicable decision has changed, hold the edit for review. A revision mismatch tells us the text changed. Determining whether the change affects a requirement needs linked decision history or human review.

Trial Yjs for collaborative text. Keep revision checks with or without it. Test an agent editing section four while a human revises section one, two edits to the same sentence and a newer decision that invalidates otherwise compatible text. Verify that an unrelated spelling correction does not halt work.

**Delivery.** Persist pending updates in `project.db` before any delivery attempt. Show **Pending** until there is evidence of receipt. Never mark an update **Acknowledged** without an explicit receipt or tool acknowledgement. **Delivered** means the session received the update. **Acknowledged** means the agent or operator explicitly confirmed the revision. Only review and checks show whether the work reflects it.

| Situation | Delivery path |
| --- | --- |
| Tier 1: verified mid-turn steer (Codex App Server `turn/steer` with a `turnId` receipt; HTTP agentic `steer()`) | Deliver during the turn where supported. Avoid delivering the same notice through another path. |
| Tier 2: MCP and in-process tools (`KleronMcpService` currently returns JSON-stringified text blocks) | Compact text notice on the next tool result. Preserve the response schema. Never append prose to a JSON value. Test existing acknowledgement paths before adding a tool. |
| Tier 3: non-MCP providers (e.g., Muse), or no further calls or no reliable receipt | Next-turn system preamble plus a chat UI banner. Keep it visible until the operator or a supported turn handles it. |
| Hidden chat, disconnected client or closed renderer | Distinguish a hidden chat that can still dispatch from a stopped renderer. Persist pending decisions independently. Never assume a fresh turn ran. |

`kleron_ask_user` may hold a waiting call or outlive a detached one. Answer a live call once. If detached, preserve the answer for the next supported turn. `kleron_task_blocked` marks a card and returns. `kleron_squad_ask` hands a request to the owner while the job can continue. Record which case applies. None requires an automatic agent conversation.

## 6. Storage, API and service responsibilities

### Introduce SQLite in two steps

**Stage 1.** Keep existing wiki and board files in place. Store new coordination records in an isolated local `project.db`. Keep the board and wiki authoritative in Markdown during this stage. Track read revisions, decisions, questions, receipts and acknowledgements. Compute a content fingerprint on read and retain the base text needed for safe comparisons. Use stable record identities across renames. If a rename is uncertain, ask before relinking. Recheck fingerprints after restart or external edits so file changes cannot silently inherit an earlier acknowledgement. Disabling the experiment leaves existing project files usable.

**Stage 2.** Trial one SQLite project model for all Spaces on a copy. Keep the same coordination records. A project save and its queued sync change must succeed or fail together.

| Location | Contents and lifetime |
| --- | --- |
| `project.db` | Board, wiki, revisions, decisions, shared check summaries, evidence references and pending updates. Keep local session identifiers out of shared payloads. |
| `chat.db` and local bindings | Private conversations, machine-specific checkout and worktree bindings, raw local run details. Keep machine paths and worktree bindings local. Clearing chats or removing a Space from the Hub must preserve project history and shared claims. |
| Local artifact files | Store large patches, logs and screenshots by content hash locally. Use opaque identifiers for transfer. Track which records still need them. Set storage limits, expiry and cleanup rules. Back up required evidence or mark its expiry clearly. |

Existing projects stay usable during evaluation. Before switching, import a copy, verify card IDs, wiki links, attachments and permissions, and demonstrate rollback. Provide automatic [consistent backups](https://sqlite.org/backup.html), a tested restore and readable Markdown export. Owners can commit exports and preview external edits before importing them. A branch checkout cannot silently replace newer project state.

Keep bulk imports, backup, compaction and expensive indexing off the interactive path. Test worker threads for long operations and incremental processing for frequent updates under load. Fetch summaries for lists and full content on demand. Keep chat pagination. Update changed records without reloading an entire board or wiki. Measure typing, scrolling, memory, disk growth and recovery with several Spaces open and synchronization active.

**Local evidence from the original 98-document sample.** A warm-cache Node test measured median reads of 3.48 ms for Markdown and 1.83 ms for full SQLite rows. Both retained about 3.6 MB per result in JavaScript. A query for just names, titles and timestamps took 0.036 ms and retained about 20 KB. The 1.78 MB of files occupied 2.74 MB in the test database with full-text search. These figures support fetching less data. They exclude Electron rendering, native cache memory, collaborative edit history and sync traffic.

### Keep the interfaces independent

Extend the existing project services behind the desktop UI and MCP tools. Version the synchronization protocol separately. Add fields compatibly where safe, detect unsupported operations and test older clients against newer peers. A client that cannot safely apply a change must preserve its local copy and explain what needs updating.

### Cloud stores encrypted changes and confirms a small set of actions

A laptop uploads an edit and goes to sleep. The desktop starts tomorrow. It needs a retained copy of that change. A relay that only forwards live traffic cannot deliver it once the laptop is offline.

Use the same server software and protocol for self-hosted and managed deployments. A client uploads only the project changes and snapshots approved for sharing, encrypted before transfer. Make connection opt-in per project.

| Responsibility | Who handles it |
| --- | --- |
| Edit, merge, search, index and export project content | Authorized desktop clients |
| Retain encrypted snapshots and changes, route temporary activity and deliver pending updates | Sync service |
| Admit or remove members | Project administrators authorize changes. The service enforces access and clients verify membership. |
| Confirm an exclusive claim or resolution | The service checks access and orders requests against the current revision using opaque IDs. Clients independently verify the actor, authority and decision before acting. |
| Run tools, apply a patch or grant execution permission | The receiving machine under its operator’s policy |

For review before a pull request, share a selected patch, base commit, checks and optional screenshots as an encrypted bundle with an expiry. A handoff adds the card, spec revision and approved summary. The recipient checks the environment and accepts before the coordinator transfers ownership. Preserve the original work until receipt is confirmed. A shared project answer never grants local shell access.

## 7. Privacy, trust and cost

Give the owner three independent choices. What stays on this device? What can project members see? What may an agent send to a model provider? Keep transcripts, personal instructions, Familiar playbooks and credentials private by default. Preview shared material before upload. Apply separate disclosure rules to external connectors. Keep Cloud push notifications content-free.

### What a device must be able to verify

- Default to end-to-end encryption for project content, including titles, paths, decisions and attachments. Keep content keys on authorized devices. Disclose visible metadata such as membership, roles, timing, payload sizes, action types and opaque project and target IDs. Minimize that list in the protocol design.
- Require verifiable authorship and authority for membership changes, claims, transfers and decisions. Evaluate per-device signatures and an authenticated membership history. Project administrators set policy. The service cannot grant itself authority by changing a database row.
- Establish how a device recognizes stale membership, withheld updates or inconsistent histories. Authentic messages can still be delayed or omitted, as discussed in [RFC 9420](https://www.rfc-editor.org/rfc/rfc9420.html). If ownership is uncertain, preserve local work and pause exclusive starts.
- Assess platform key storage, including [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage). Never use a plaintext fallback for identity or project keys. If secure custody is unavailable, explain the limitation and leave local project work available.
- Before a pilot with real data, demonstrate enrollment, lost-device recovery, removal, key renewal and export without the service. Explain the consequences of losing all recovery material. Assess local files, backups, logs and providers separately. An MCP setting cannot contain a process with unrestricted file and network access.

Use reviewed implementations. Protocol selection, first-device trust, administrator recovery powers and the guarantees possible if a coordinator misbehaves need independent security review before making assurances. The [IETF group messaging architecture](https://www.rfc-editor.org/rfc/rfc9750.html) is a reference for this review.

### What the service costs

Keep search and indexing local. Batch edits, limit artifact retention and let authorized clients consolidate encrypted history into snapshots. Keep backups independent of sync. Measure monthly cost per active project under idle, typical and heavy use, including connections, requests, storage, transfer, backups and support. Track agent token costs separately.

Compare a small custom server with existing frameworks under the same load, recovery and self-hosting requirements. Agree on a cost ceiling before committing to hosted pricing. The self-hostable sync server ships first (Docker, Tailscale or VPS). Managed Cloud infrastructure sizing and pricing are deferred until real self-host telemetry is gathered.

## 8. Delivery and acceptance

| Stage | Evidence needed to proceed |
| --- | --- |
| 1. One desktop | Repeat the opening scenario in two worktrees with two providers and sync disabled. Test a session that makes no MCP call. Compare missed decisions, repeated explanations, interruptions, tokens and time to acknowledgement with today’s workflow. No automatic conversations or background inference for awareness. |
| 2. Local storage | Import and restore a copy. Preserve IDs, links, claims, evidence and edits across renames and restart. Test stale writes, external Markdown changes and chat cleanup. Measure responsiveness during import and backup. |
| 3. Two personal machines | Upload a change and close the laptop before the desktop connects. Race two claims, reclaim one and reconnect the old owner. Retry an answer after restart. Show pending edits, recover after a long disconnect and prevent duplicate starts. |
| 4. Teammates | Test cross-platform repository mappings, conflicting answers, departure and device revocation. Confirm what the service sees. Verify that answering a project question cannot approve an owner-only action. |
| 5. Worker handoff | Interrupt a transfer and retry it. Show one confirmed owner, a recoverable patch and checks tied to the tested revision. Test two squads observing one card and a paused host receiving a remote request. Assess unattended execution separately. |

For connected desktops, trial a target of 95% of small board changes visible to the other desktop within one second on a healthy connection. Measure agent acknowledgement separately. If the local trial fails to reduce repeated explanation or missed changes, revise the workflow before investing in hosting.

## 9. Governance and further exploration

Golden Rule 3 remains in effect. Keep the experiment optional and isolated. Before moving local coordination into the core, review this proposed replacement alongside [[spec-kanban-v2]]. Both the Golden Rule 3 replacement and permanent Experience Mode tiers are ratified alongside [[spec-kanban-v2]] only after Stage 1 passes.

> Kleron works independently on one machine. People and agents coordinate through the same local project tools whether connected or offline. Network services are optional, isolated and replaceable. Losing a service leaves local work accessible and makes pending shared actions visible.

**Experience modes.** `sync.enabled` starts off-by-default in **Advanced** for the Stage 1–2 pilot. Lite and Nimble are out of pilot scope. Tentative target tiers, to ratify after Stage 1: Lite (personal sync and basic sharing), Nimble (live activity and coordination), and Advanced (Familiar Squad runners, self-hosting and server administration). Local coordination is evaluated independently of sync.

### Locked design decisions (23 December 2026)

| Area | Locked decision |
| --- | --- |
| Provider support | Persist pending decisions and updates in `project.db` first, so closed, detached and restarted sessions never lose them (closing the in-memory-only gap in `KleronMcpInteractionBroker`). Deliver in three tiers: (1) verified mid-turn steer where supported (Codex App Server `turn/steer` with a `turnId` receipt; HTTP agentic `steer()`), (2) compact text notice on the next tool result (MCP and in-process tools), and (3) next-turn system preamble plus a chat UI banner for non-MCP providers (e.g., Muse). Never mark `Acknowledged` without an explicit receipt or tool acknowledgement. |
| Cloud and Remote | Keep Kleron Remote strictly paired to one live desktop first. Later, allow opt-in standalone phone Cloud enrollment scoped strictly to viewing and answering project questions while the host desktop sleeps. The phone gets zero desktop or tool control until the paired host wakes. Requests are deduplicated by canonical request ID. Cloud enrollment and host pairing revoke independently. |
| Cloud and Squads | The machine owner alone controls runner opt-in, local routing, and allowance and spend. Teammates and project admins may request a pause, or unclaim and reclaim a card via the monotonic claim revision. They never enable someone else’s squad or raise spend. Recurring schedules stay local by default. Sharing a schedule names one designated runner. Offline windows queue or skip with a notice rather than silently failing over. |
| Remote and Squads | One canonical request ID spans the Hub, the Remote phone and chat connectors (Discord, Telegram). Fan-out is tiered: the active surface receives the request first, and secondary surfaces alert only after a short unread or idle delay. All surfaces auto-clear on resolution. Dismissal (local hide), project resolution (attributed decision) and machine-local permission grants stay strictly separate. |
| Accounts, roles & surfaces | Local Desktop needs no account. Cloud introduces **User and Organization accounts** from v1: per-user login plus per-device cryptographic keys, and an Org container for shared billing, member directory and seats. **Org Admin** (billing, seats, directory) is strictly separate from **Project Admin** (cryptographic membership authority inside an E2EE project). Org Admins cannot decrypt projects they are not members of, and cannot bypass signed membership logs. Per-project roles are **Admin / Member / Viewer**. Daily membership, roles, device pairing and sync controls live in **Kleron Desktop** (Space settings and Account settings). Managed Cloud adds a thin web portal for account, org, seats and billing only, with zero plaintext project content. |
| Project ownership & exit | Members retain their synced local copy up to departure. Voluntary exit offers a guided export or fork under a new project ID, preserving attribution and dropping claims, keys and automation. Forced removal revokes sync and keys immediately, and unsent edits stay local drafts. Voluntary exit of the last Project Admin is blocked until another admin is promoted or the project is archived. If a sole admin vanishes, remaining members fork their local copy into a new project ID with fresh ownership. |
| Trust, enrollment & recovery | Zero server key escrow. Solo recovery uses a printable or password-manager **Recovery Key** generated at setup, plus offline SQLite and Markdown backups that work without the service. Shared projects recover through re-invite by a teammate Project Admin. **Model B enrollment:** personal second devices pair by QR code or short code (or the Recovery Key). Teammates are invited by account or email and countersigned with one click by an online Project Admin’s desktop. That signature covers the membership log and wraps the project key, so a compromised server cannot inject a ghost member. Optional safety-code comparison is available. |
| Storage & kill criteria | Stage 2 trials enforce explicit kill criteria. Rule out **Yjs** if state bloat exceeds about 2× plain text, merges corrupt Markdown structure, or offline conflict UX is worse than revision-checked 3-way merge. Rule out a **single `project.db`** if p95 interactive UI reads exceed about 10 ms at 1,000 docs or cards, crash or restore tests fail, or Markdown export loses git-clean fidelity. |
| Server & economics | Ship the open, self-hostable sync server first (Docker, Tailscale or VPS) on the shared protocol. Defer managed Cloud infrastructure sizing and pricing until real self-host telemetry is gathered. |

### Empirical verification gates before expanding

| Area | Test and pass condition |
| --- | --- |
| Provider support | Record live behavior across active, hidden, detached, closed and restarted sessions for Codex App Server, HTTP loop, Claude CLI, ACP agents and Muse (non-MCP). Verify persisted pending-inbox delivery and honest receipt and acknowledgement states. |
| Cloud and Remote | Prototype a paired phone and a standalone Cloud-enrolled phone viewing the same project question. Verify canonical-ID deduplication, host sleep, stale prompts, and independent revocation of pairing versus Cloud enrollment. |
| Cloud and Squads | Race two desktops with different routing settings. Verify owner-only spend enforcement, teammate pause and unclaim via claim revision, designated-runner schedule queue or skip during sleep or outage, and no duplicate jobs. |
| Remote and Squads | Verify tiered fan-out across the Hub, a Remote phone and a chat connector under one canonical request ID. Confirm auto-clear on resolution and strict separation of dismiss, resolution and permission grant. |
| Project ownership | Test voluntary exit and fork (new project ID, preserved attribution, stripped claims, keys and automation), the last-admin exit block, and forced removal with unsent local edits. |
| Trust and recovery | Independently review the protocol, Model B enrollment and signed membership history. Test QR or short-code pairing, lost last device recovery with the Recovery Key, teammate re-invite, conflicting histories, and offline recovery without the service. |
| Storage and economics | Run Stage 2 benchmarks at realistic scale (1,000+ docs and cards) against the Yjs and `project.db` kill criteria. Collect self-host server telemetry (disk, operation rate, blob bandwidth, latency) before sizing managed Cloud. |

**Source drafts** · [[charter-kleron-cloud-codex]] and [[charter-kleron-cloud-live-sync]]. This revision incorporates the eight points from Gemini’s review. The proposed mechanisms above remain subject to the stated tests.

**Related work** · [[spec-hub]], [[spec-workspaces]], [[delegator-design]] and [[spec-familiar-polish-2]]
