---
taskId: 01M5T1DGMV02W65MX2RYH0GHZ7
title: 'P1 acceptance: a card goes from Familiar to an approved PR'
status: in-review
priority: medium
labels:
  - familiar
  - verification
workstream: WS31
workstreamId: WS31-14
dependsOn:
  - 01M5T1AJE9KYH7TFBN8ERD89GJ
  - 01M5T1B0EWN5312YS46ZGTWF1J
  - 01M5T1BBW99CJYJ547XQG0TFP3
  - 01M5T1BMR6VQ56WPW38HA81K4D
  - 01M5T1BYAB9Y4Q9JN5TCFDMR09
  - 01M5T1CBQDHVB2P31ZD71T3R23
  - 01M5T1CPN3CNFFW7PB849F46YD
  - 01M5T1CXFM7FTZZ8MCJGB0XX52
  - 01M5T1D6VJ0CTZXPKF05BC634Z
effort: medium
order: 4
created: '2026-10-25T17:23:31.097Z'
updated: '2026-10-26T21:22:36.065Z'
---
**Goal:** Prove P1 in the real app, then sign it off. Spec: [[spec-familiar]] §12 P1 acceptance.

### Scenario
Use a sandbox repo with a GitHub remote you don't mind PRs on. Run it once with Claude and once with one other launch brand (Codex, Cursor, Kiro or an HTTP brand).
1. Enable Familiar (Advanced mode), name it, and approve a project mandate for the sandbox.
2. **Open a different project in the window.**
3. Assign a sandbox card to Familiar from the board. The chip shows queued, then running.
4. Familiar works in its own worktree. The main checkout and your worktrees stay untouched.
5. It asks to push and open a PR. Both calls are denied and queued, and the run keeps going or ends `waiting-approval`. An OS notification fires while the window is hidden.
6. Approve in the inbox. The agent pushes its branch and opens the PR under the one-shot grant. A second push attempt is denied.
7. The card is left for you to mark Done. Familiar never marks it Done.

### Also check
- The card's moves, wiki notes and bindings land in the **sandbox's** `.kleron/` and `chat.db`, not the open project's, and the open project's board and bindings don't change.
- `audit.jsonl` has the push and PR entries, with no bodies.
- Quitting mid-run and relaunching produces `interrupted` and an inbox item with Resume, Discard and Open. Nothing resumes on its own.
- A force-push attempt is denied even with a grant.

### Output
Record the results and any follow-ups in a "P1 acceptance" note in [[spec-familiar]] §14. Cut cards for any gaps.

### Lifecycle / sign-off
Findings written and reviewed, then In Review. The `0-27-0/integration` release PR waits for this.
