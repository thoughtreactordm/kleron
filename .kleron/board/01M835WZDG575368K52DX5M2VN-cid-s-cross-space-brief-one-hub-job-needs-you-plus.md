---
taskId: 01M835WZDG575368K52DX5M2VN
title: >-
  Cid's cross-space brief: one Hub job, needs-you plus overnight results, pinned
  and posted
status: in-progress
priority: high
labels:
  - familiar
  - squad
  - p2
  - hub
  - brief
workstream: WS37
workstreamId: WS37-26
dependsOn:
  - 01M835W5Z7SSNW10AQ8KY6DJT2
effort: high
order: 125
created: '2026-11-23T03:06:25.581Z'
updated: '2026-11-23T17:15:58.711Z'
---
[[spec-familiar-squad]] §4, §7 (R22, U34, U35, U36).

## Do
- **Run (U34):** Cid's morning `schedule:` slot starts one job in a Hub chat, not tied to a space and with no worktree.
  - The job reads every space's board, PRs and the last day of job chats through the Hub tools (the WS35-21 space arg), without waking cold spaces.
  - It replaces the P1 per-space morning passes (WS37-18), so remove the per-space fan-out for this slot.
  - Note that this is the first space-less squad job. Write down the seam in the spec's As-built notes.
- **Body (U35):** two parts only.
  - First, Needs you across all spaces, ranked with the oldest or blocking asks first.
  - Second, overnight results (PRs opened, cards done, jobs stuck), one line each with a link.
  - No suggested picks and no spend line.
- **Delivery (U36):** today's brief posts to Cid's thread and is pinned in the Hub. Reuse the WS37-12 pin.
  - If Discord is paired, Cid also posts the brief there as a webhook message, using the identity card's webhook path.
  - The ntfy "brief" event fires only when it's switched on.

## Done when
- With two spaces open and one cold, one morning run produces one brief covering all three spaces.
- The brief is pinned in the Hub and appears in Discord.
