---
taskId: 01M835X8W8Y3QJ804C8XZHEJ0C
title: 'P2 acceptance: a week with memory, Discord and the morning brief'
status: in-progress
priority: medium
labels:
  - familiar
  - squad
  - p2
  - acceptance
workstream: WS37
workstreamId: WS37-27
dependsOn:
  - 01M835VWEFFJMBCAMNZK0B7HYP
  - 01M835W07WMP3849RQNVT9JQ1B
  - 01M835W5Z7SSNW10AQ8KY6DJT2
  - 01M835WCH8FAQVG2SACJDT1Y15
  - 01M835WH78P5RD2MN9WX3TV337
  - 01M835WNYT8X97ZEFN3NPQGWZS
  - 01M835WT0EP922BC3PSTMA86XQ
  - 01M835WZDG575368K52DX5M2VN
effort: medium
order: 2
created: '2026-11-23T03:06:35.270Z'
updated: '2026-11-29T04:17:11.517Z'
---
[[spec-familiar-squad]] §12 P2 (U22 to U39). Run this on `ws37/p2-integration` after every P2 card lands.

## Check
- **Memory:** Vivi remembers a convention from one job and uses it in the next. An "about you" entry arrives as a Needs you ask. A stale entry gets retired without asking you. You can edit an entry from the Squad tab.
- **Routing:** after two routing answers, a similar card routes to the same Familiar without asking.
- **Discord:** Familiars post under their own names. Every ask kind, merge included, answers by button. A message to `@vivi` gets its reply in Discord.
- **ntfy:** only "needs you" pings by default.
- **Brief:** one morning brief covers every space, open or cold. It's pinned in the Hub and posted to Discord.
- Run `npm run lint && npm run typecheck` and the tests clean on the branch.
