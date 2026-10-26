---
taskId: 01M5T1CPN3CNFFW7PB849F46YD
title: 'Approvals: async deny-and-queue, one-shot grants, gh preflight and audit log'
status: in-progress
priority: high
labels:
  - familiar
  - security
workstream: WS31
workstreamId: WS31-11
dependsOn:
  - 01M5T1CBQDHVB2P31ZD71T3R23
  - 01M5T1BYAB9Y4Q9JN5TCFDMR09
effort: high
order: 124
created: '2026-10-25T17:23:04.481Z'
updated: '2026-10-26T15:36:05.599Z'
---
**Goal:** Turn an `ask` into an approval you decide later, then let the agent perform exactly the approved action once. This replaces the draft's host verbs. Spec: [[spec-familiar]] D13 (revised), D14, D21, §5.7, §5.8, §9, §13 Q3.

### Scope
- **Deny and queue (D14):**
  - An `ask` never blocks. The gate denies the call with "queued as approval #id" plus a hint about what to do meanwhile (save a draft, carry on).
  - It writes an `approvals` row holding the action class, the exact payload and its hash.
  - The run carries on, or ends in `waiting-approval`.
  - `kleron_familiar_request` creates the same kind of row.
- **Decide:** handle `familiar:approve` and `familiar:deny` over IPC. Approvals expire after a timeout you can configure.
- **Grant and resume:**
  - Approving resumes the run, or starts a short `resume` run, holding a one-shot grant matched by the PolicyGate core. A git grant covers action, branch or PR number, and remote, with force, delete and admin flags always denied. A connector grant covers tool plus payload hash.
  - The agent runs `git push`, `gh pr create` or `gh pr merge` itself, with your ambient `git` and `gh` auth.
  - The grant is consumed on first use.
- **Preflight (Q3):** before a run that may push, check `gh auth status`. If it fails, the run ends `blocked` with a notice.
  - The host's own token resolver is `gh auth token`, falling back to `SecretsService`. It's never put in the agent's environment.
- **Audit:** append every outward action to `audit.jsonl`: action, payload hash, approval id and result, with no message bodies.
- **Notifications (D21):** approvals and `blocked` runs raise an OS notification and a tray badge while the window is hidden, and a toast while it's visible. `auto + report` notices only update the badge.
  - If the P2 tray isn't there yet, the OS notification alone is enough.

### Verify
- End to end with the fake executor: a push request denies and queues. Approving resumes the run, and the agent's `git push origin familiar/x` passes once. A second push is denied.
- Deny and expiry: the run ends `waiting-approval` and the inbox item resolves.
- A failed `gh auth status` blocks the run with a notice.
- `audit.jsonl` has one line per outward action and contains no message bodies.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into `0-27-0/integration`. Push, then In Review.
