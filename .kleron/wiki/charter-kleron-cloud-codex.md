---
title: Kleron Cloud — Local-first coordination (Codex charter)
created: '2026-12-23T02:14:56.646Z'
updated: '2026-12-23T02:14:56.646Z'
---
# Kleron Cloud — Local-first coordination

**Codex proposal for comparison with Gemini · 22 December 2026 · Draft for discussion**

**Decision requested.** Should Kleron make live coordination a standard part of working locally, then let people extend that same experience to their other machines, teammates and workers? I recommend yes. This charter proposes a direction and a first experiment. It makes no release, hosting or storage commitment.

## Why this matters

A developer changes a requirement at 10:00. Two agents are already implementing the previous version. At 10:20 a reviewer spots the mismatch in a PR. The team loses twenty minutes even if Git merges every line cleanly. Moving the wiki to another repository leaves that delay intact.

Kleron should shorten the time between **someone learning something that changes the work** and **the people and agents affected acting on it**. People should be able to do that from the card, spec or running session without repeating the conversation in Slack, Discord and a PR.

## The experience to build

Imagine two agents working in separate worktrees. One is changing how Kleron stores card relationships. The other is building a dependency view.

1. **Discover each other.** Both can see the related cards, their owners and the files each agent expects to change. They share a dependency even if they never edit the same file.
2. **Check intent.** The UI agent sees that the storage agent plans to group all relationships together. It asks how to tell a blocker from an informational link.
3. **Agree on a proposal.** The agents exchange examples and propose a relationship type and an implementation order. They attach the unresolved choice to the spec. The developer gets one question with the consequences of each option.
4. **Apply the decision.** The developer answers once. Both sessions receive the approved revision. The card shows which agent has acknowledged it and which still needs attention.
5. **Review before the PR.** The UI agent checks the proposed interface against a sample response. A reviewer sees the relevant patch, screenshot and checks together. Feedback returns to the working session.

Run this first on one laptop. Then put the storage agent on a teammate's machine and answer from a second device. The same cards, questions and review actions should work in both cases.

## What parity means

A standalone installation needs no Kleron account, subscription, background server or network connection to manage a project. Agents still depend on whichever model providers the user selects. Developers can work entirely by hand and invite agents into individual tasks.

| Capability | Available on one machine | What connecting adds |
| --- | --- | --- |
| Live project state | One board and wiki across worktrees, with revisions, recovery and immediate local reads through the UI and MCP | Edits reach authorized peers continuously and reconcile after a disconnect |
| Activity | See the person, agent, task, intended scope, observed edits, blockers and check results when available | See the same information for participating remote sessions, with freshness and source |
| Coordination | Ask another session, propose an interface, route a question, approve a decision and review work | Route across devices and people, or transfer responsibility to a worker |
| Project memory | Find decisions, failed attempts and their reasons from linked evidence | Share selected records with the project and trace who changed a decision |

**Privacy is part of parity.** A local chat stays private when a machine connects. Sharing a decision shares the chosen text and permitted references. It never implicitly shares the conversation, credentials or an entire worktree. A teammate can offer an answer without gaining authority to approve a tool call on someone else's machine.

## How it could work

Give a project a stable identity. Each machine explicitly links its local checkout or workspace to that project. Branches, worktrees and local paths describe where work happens. They do not determine who shares a board. Keep the Hub and Spaces as familiar ways to open and monitor work.

Keep one set of project operations behind the UI and MCP tools. Start with the existing wiki and kanban services, card checkout, task bindings, agent sessions and checks. An optional service distributes permitted changes and routes messages. A self-hosted instance and a managed one should use the same protocol. Disconnecting leaves local operations available and makes the last successful sync visible.

### Choose the guarantee for each action

| Action | Proposed behavior |
| --- | --- |
| Edit a spec or card description | Save locally first. Trial a CRDT, a data structure that lets independent copies merge edits after reconnecting. Preserve revision history and let readers inspect competing requirements. A clean text merge cannot establish agreement. |
| Comment, answer or decide | Give each entry an author, stable ID and link to the relevant revision. Retrying delivery must not duplicate an answer or resume a session twice. A later decision can explicitly replace an earlier one. |
| Claim exclusive work | On one machine, the local project grants the claim. In a shared project, one designated coordinator confirms it before automatic dispatch. Offline users can still edit and record intent. A pending claim cannot promise exclusivity. |
| Show live activity | Publish scoped updates that expire. Distinguish declared intent from observed edits. Warn about possible overlap without locking files. Silence means status unknown. |
| Hand off a task | Offer the card, spec revision, approved summary, base commit, patch and check results. The recipient verifies the environment and accepts before ownership transfers. Keep the original work recoverable if transfer fails. |

**Why a coordinator?** If two disconnected agents start the same card, picking a winner on reconnect cannot recover the time they spent. Requiring confirmation for a new exclusive start costs availability during an outage. It also gives users a clear choice to wait or deliberately work independently. A lost connection alone must never trigger a second automatic start.

**What “live” means for an agent.** A fresh tool response helps only when the agent asks again. Track which revision a session read through Kleron and which cards link to it. Send relevant changes through supported session controls or queue them for the next turn. Show pending, delivered and acknowledged separately. For an important change, flag review until the agent or operator confirms the revision. Avoid interrupting everyone on every keystroke.

**What becomes project memory.** Keep proposals distinct from accepted decisions. Let people ask “Why did we choose this?” and follow the answer to a dated source, the affected work and any replacement decision. An agent can suggest a record. Only an authorized participant can accept it.

### Git, existing projects and ownership

Keep Git for code review and for anything users choose to commit. Live coordination should never require a push, PR, branch switch or second repository. Keep Markdown readable and exportable. Leave physical file placement open.

Existing projects continue to work unchanged until an owner opts in. Test conversion on a copy, preserve IDs and wiki links, compare the result and verify restore before switching. If a tracked Markdown file diverges from newer shared work, offer a preview before importing the change. Checking out an old branch must never silently roll back the team's board.

## What would change in Kleron's rules

Golden Rule 3 and [[spec-kanban-v2]] currently keep multiplayer infrastructure outside the core. I propose the following revision for discussion.

> Kleron works independently on one machine. People and agents can coordinate locally through the same project tools they use when connected. Network services are optional, isolated and replaceable. Losing a service never removes access to local work.

This would make local coordination a core capability. Keep pairing, hosting and remote transport optional. Preserve manual control over dispatch, access and approval. See [[spec-hub]] for Spaces, [[spec-kleron-remote]] for access to one desktop and [[spec-familiar-squad]] for unattended work.

## First experiment and decision points

**Start with one changed requirement, two agents and one answer.** Use a real Kleron change in two worktrees. Record how long it takes today to reach both agents and how often the developer relays context. Repeat with a linked question, one approved answer and visible acknowledgements. Use two agent providers so unsupported session controls surface early.

| Stage | Evidence needed before expanding |
| --- | --- |
| 1. Local state and coordination | With network sync disabled, both sessions see the approved revision or visibly show a pending update. The answer survives restart and each session acts on it once. The developer can trace it from either card. |
| 2. Two personal machines | Repeat the same workflow across devices. Disconnect mid-edit, restart and reconnect. Preserve independent edits, expose conflicting decisions, grant at most one exclusive claim and expire stale activity. |
| 3. Teammates | Route a blocker to an authorized teammate. Verify private chat stays private, a revoked device receives no new project updates and an answer cannot grant execution rights. |
| 4. Workers and handoff | Transfer unfinished work, interrupt the transfer and retry. Demonstrate one confirmed owner, a recoverable patch and a review tied to the exact revision tested. |

Measure time from decision to acknowledgement, manual relays, duplicate starts, lost edits and unnecessary interruptions. Compare local responsiveness with today's Kleron. If the local experiment adds noise without reducing missed decisions or repeated explanation, revise it before building a hosting service.

## Questions for the charter comparison

- Can a single developer benefit immediately without setting up a service?
- Which edits need automatic merging? Where would ordinary records and revision checks be simpler? Test simultaneous human edits and an agent replacing a whole document from an older revision.
- Who can confirm a shared claim, and what can continue when that machine or service disappears?
- How can a user tell that a running agent actually received a changed requirement?
- What crosses a project boundary by default, and how can someone leave with a usable copy?
- Which part of the first experiment would justify moving to a second machine?

Compare the proposals against the same two-agent example. Defer the choice of library and hosting model. Building a chat replacement, live cursors or a general remote execution platform falls outside this first experiment.
