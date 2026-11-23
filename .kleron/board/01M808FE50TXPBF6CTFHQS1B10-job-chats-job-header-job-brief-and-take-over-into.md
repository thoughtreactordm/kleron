---
taskId: 01M808FE50TXPBF6CTFHQS1B10
title: 'Job chats: job header, job brief and Take over into your own chat'
status: in-review
priority: medium
labels:
  - familiar
  - squad
  - p1
  - chat
  - ui
workstream: WS37
workstreamId: WS37-13
dependsOn:
  - 01M808D7KKKS2MZSVYCGGMFRN5
effort: medium
order: 11
created: '2026-11-21T23:53:44.350Z'
updated: '2026-11-22T07:51:09.252Z'
---
[[spec-familiar-squad]] §4 (U14, U15, U16, U17). Mock: `scripts/mocks/squad2` tab C, `JobChat.vue` (first draft).

## Do
- **Job header:** a squad job's chat (an ordinary space chat) shows:
  - the Familiar's avatar, the card title and the running time;
  - "<Familiar>'s job in <space>", the branch, and "worktree · unattended";
  - **Take over**, Stop and Open card.
- **Job brief (U16):** the collapsed block from the squad host card, carrying the playbook, the card and memory entries.
- **Inline notices:**
  - hand-offs ("Filed WS9-8 … · Routed to Cid");
  - hand-backs (the refused command, then "waits for you", with a link into Needs you);
  - steering acknowledgements ("<Familiar> read this at its next step").
- **Steering (U15):** typing into a running job's composer steers it.
- **Take over (U14):**
  - stops the Familiar;
  - moves the card to In Progress under you;
  - keeps the worktree and branch;
  - turns the chat into **your ordinary chat**: the job header is replaced by a "You took over from Vivi" note, and the composer is a normal one with your agent.
- **Stuck ending (U17):** a stuck job ends with its explanation and the three ways out.

## Done when
- A running job chat shows its header and job brief.
- Take over leaves a normal chat you can keep working in on the same branch.
- The stuck job's buttons work.
