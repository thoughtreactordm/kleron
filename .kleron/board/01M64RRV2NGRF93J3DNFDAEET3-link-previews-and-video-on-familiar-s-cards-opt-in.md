---
taskId: 01M64RRV2NGRF93J3DNFDAEET3
title: Link previews and video on Familiar's cards (opt-in)
status: in-review
priority: low
labels:
  - familiar
  - ui
  - p2.7
workstream: WS31
workstreamId: WS31-57
dependsOn:
  - 01M64RR0J1G1X48ASN16KW1KQJ
effort: medium
order: 21
created: '2026-10-29T21:24:03.794Z'
updated: '2026-10-29T23:45:57.097Z'
---
Spec: [[spec-familiar-sidekick]] SK9, §4.7. Open question 2 (link out vs sandboxed embed for web video) should be settled before starting. The default is link out only.

## Change
- **Link previews.** A host-side fetch of the title and `og:image` for `link` attachments, behind `familiar.linkPreviews.enabled` (default off, `tier: 'ungated' // sub-setting of familiar.enabled`, wired into the matching settings tab). Results are cached per URL, with the thumbnail saved into `userData/familiar/media/`. Fetched text is untrusted data and never reaches a prompt (D19).
- **Video.**
  - A local video file attachment opens in `MediaPanel`.
  - A web video (YouTube, Vimeo and the like) renders as a link row with its thumbnail and opens in Preview or the external browser. No iframe embed.
- **Failures.** A failed preview fetch is a transient poll per `src/shared/errorStrategy.ts` and stays quiet. The row falls back to the plain link.

## Acceptance
- With the setting off, no network fetch happens for links.
- With it on, a reported link shows its title and thumbnail. A YouTube link shows a thumbnail row that opens externally. A local `.mp4` opens in MediaPanel.
- Lint, typecheck and tests pass.
