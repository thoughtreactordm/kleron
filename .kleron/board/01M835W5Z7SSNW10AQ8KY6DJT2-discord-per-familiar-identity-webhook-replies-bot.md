---
taskId: 01M835W5Z7SSNW10AQ8KY6DJT2
title: >-
  Discord per-Familiar identity: webhook replies, bot asks with buttons for
  every ask kind
status: todo
priority: high
labels:
  - familiar
  - squad
  - p2
  - discord
  - connectors
workstream: WS37
workstreamId: WS37-21
effort: high
order: 104
created: '2026-11-23T03:05:59.524Z'
updated: '2026-11-23T03:05:59.524Z'
---
[[spec-familiar-squad]] §8 (R14, R20, U30, U31).

## Do
- **Identity (U30):** reuse `connectors/discord/gateway.ts` and `rest.ts`, with no second transport.
  - Familiar chat posts go through a channel webhook, using the Familiar's name and avatar. Create the webhook on pairing and reuse it after that.
  - Asks post from the bot, with the Familiar's name and avatar as the embed author, because plain webhooks can't carry interactive buttons.
  - Pairing asks for Manage Webhooks. If the permission is missing, fall back to bot posts with an embed author and say why once.
  - Avatars need a URL Discord can fetch. Pick the lightest way to serve the avatar kit's renders and record it in the spec.
- **Asks (U31):** with `connector.allowApprove` on, every `SquadAsk` kind posts with buttons, merges included, and with no extra confirm step.
  - A button press answers the same ask as the Hub's Needs you. Reuse its answer path.
  - The Discord message updates to show who answered and where, including when the answer came from the Hub.

## Done when
- In a paired test channel, Vivi's message shows as "Vivi" with the frog avatar.
- A routing ask and a merge ask can both be answered by button, and the Hub's Needs you clears.
