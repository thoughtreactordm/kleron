---
taskId: 01M5ZS80WVFEWGBB85ETZY277T
title: >-
  P2.5 acceptance: two runs, one steered mid-turn, an explained approval and an
  approved proposal
status: backlog
priority: medium
labels:
  - familiar
  - verification
  - p2.5
workstream: WS31
workstreamId: WS31-38
dependsOn:
  - 01M5ZS54QREMZNB7PRZJC5487B
  - 01M5ZS5CVMFMSD2TYDGSYD2CAF
  - 01M5ZS5QXYDNMVTZ45FYYRR1FC
  - 01M5ZS60FZBNJYRWBZ1T2TXT5C
  - 01M5ZS687Y12R5VXY84SYW360N
  - 01M5ZS6HPN246QYF2VDFJ6CSYK
  - 01M5ZS6SVYXR6DNNNRWE516BWJ
  - 01M5ZS75KEPPSB358PHFZEQ4GM
  - 01M5ZS7FTGN4YK7292MY3FPEQ5
  - 01M5ZS7PBHT95HCVYYDBTR8CC6
effort: medium
order: 183
created: '2026-10-27T22:56:09.113Z'
updated: '2026-10-28T13:12:49.896Z'
---
**Goal:** Prove the phase end to end in the real app. Spec: [[spec-familiar-summary]].

### Scenario
1. Assign two cards in one project to Familiar, so two runs are going at once.
2. **Timeline:** open one run with Live on. Tool rows (via `ChatToolCard`) and text excerpts arrive newest first with no Refresh. Turn Live off: the list freezes and counts new lines.
3. **Feed:** two living run cards update from the agent's `kleron_familiar_report` calls. An approval for a push appears under the right run with a Why, a plain-words "What will happen", and the payload under Details.
4. **Host fallback:** a quiet run, or an approval with no `why`, gets a host summary marked as summarized.
5. **Steer:** "@run-A skip the Jira adapter, it's blocked upstream", sent with interrupt. Run A changes course, its timeline shows the `steer` event, and a "Familiar did…" card lists the action.
6. **Lifecycle and budget:** "pause run B and raise run A's cap to $3". Both apply and are listed on the steer card.
7. **Proposals:**
   - Ask to lower a mandate's daily cap: it applies at once.
   - Ask to make `git push` to `familiar/*` auto: a proposal card waits. Approve applies it.
8. **Brief:** the next brief shows as the pinned digest card until read.
9. **Safety:** no steer approves a pending approval or creates a grant. Check this in the audit log.

### Pass
Every step works. File any gap as a triage card. `npm run lint && npm run typecheck` is clean on the integration branch.

### Lifecycle / sign-off
Run in your dev instance. In Review once it passes.
