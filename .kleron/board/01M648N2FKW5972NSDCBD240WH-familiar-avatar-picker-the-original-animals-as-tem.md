---
taskId: 01M648N2FKW5972NSDCBD240WH
title: >-
  Familiar avatar picker: the original animals as templates, chosen look stored
  and shown everywhere
status: in-progress
priority: medium
labels:
  - familiar
  - ui
  - avatar
workstream: WS31
workstreamId: WS31-50
effort: high
order: 0
created: '2026-10-29T16:42:23.088Z'
updated: '2026-10-29T17:03:14.669Z'
---
**Goal:** You pick what your Familiar looks like (animal, fur, tone and eyes), and that look shows everywhere it appears. The templates are the **original animals** (cat, fox, rabbit, bear, owl, frog), not the fantasy lineup. Spec: [[spec-familiar-avatar]] §9, §10.

### Context
- The renderer is already built under `src/renderer/src/components/panels/familiar/avatar/`: `kit.ts`, `renderAvatar.ts`, `avatar.css`, `FamiliarAvatar.vue` and `expression.ts` (`useFamiliarExpression`, `cardExpression`). It shows in the FamiliarPanel header and the Summary feed.
- Its species were ported from the **familiars** prototype (cat, owl, toad, wyrmling, raven, bat, hedgehog, wisp). The look is fixed to `DEFAULT_LOOK` (midnight cat, amber eyes).
- `__tests__/renderAvatar.test.ts` checks the port against the familiars prototype.
- The original animals are in artifact `01m5yx506ms36e6ecm3kg3q7mw-familiar-avatar-prototype` **v7**. It uses the same kit shape (`eyeDX`, `eyeY`, `mouthY`, `blushDX`, `crop`, `miniEye`). It has no per-species default `colors` and no `faceOnLight`.

### Scope
- **Lineup swap (decision, update spec A2):**
  - Replace `SPECIES` in `kit.ts` with v7's **cat, fox, rabbit, bear, owl, frog**: their `base` and `detail` art and anchors, verbatim.
  - Keep the familiars **expression kit**: `EYES`, `MOUTHS`, `BROWS`, `EXPR` (the refined working face, A9), `PAL`, `TONES` and `IRIS`.
  - Give each animal sensible default `colors` (fur, eye, tone).
  - Update `FamiliarSpeciesId` to the six animals.
  - Compare v7's cat and owl with the familiars versions. Keep whichever reads better at 16–32px, and note the call in the spec.
  - Repoint the parity test at v7's species, plus the familiars kit. If a straight comparison no longer fits, replace it with snapshot tests per species × expression × size (96, 32, 16).
- **Store and types:**
  - Add the `FamiliarAvatar` type `{ species, color, eye, tone }` to `src/shared/familiar/types.ts`. Move the `FamiliarSpeciesId`, fur, eye and tone unions there, so main and renderer share them.
  - Add an `avatar` JSON column to the `familiar` table in a new migration (`src/main/familiar/sql/`). It is nullable; null means the default look.
  - Extend `FamiliarIdentity`, `store.ts` (`identity()` / `saveIdentity`) and the status payload, so `familiar.status` carries the avatar.
  - Validate in main and fall back to the default for an unknown species or colour.
- **Renderer:**
  - Make `FamiliarAvatar.vue` default its `look` from the store (`familiar.status.avatar ?? DEFAULT_LOOK`), not the constant.
  - Make `lookAccent` (the name colour in the feed) follow it the same way.
- **Picker (`FamiliarAvatarPicker.vue`, Nuxt UI only):**
  - A live 96px preview that cycles or lets you pick the expression, so you see idle, working, needs you, done and failed.
  - A row of the six animals as 40px badges. Picking one applies its default colours.
  - Fur swatches from `PAL`, tone segmented as `pastel` / `soft` / `rich`, and eye swatches from `IRIS`.
  - Save and Reset to the animal's defaults.
  - Use `UButton` / `URadioGroup` / `UTooltip`. No scoped CSS beyond `avatar.css`.
- **Where you pick it:**
  - In `SettingsFamiliar.vue`, as an "Avatar" group beside the name and role.
  - In the first-run name-and-role step, if there is one (spec §9).
  - Any `familiar.avatar.*` settings key is `tier: 'ungated' // sub-setting of familiar.enabled`. Prefer the store column over settings keys, since this is identity.
- **Palette:** **Familiar: Change avatar…** opens Settings at the avatar group (`openSettingsAt({ section: 'familiar' })` plus the anchor).
- **Surfaces:** check that the header, the feed and the typing line pick up the saved look. If cheap, also do the kanban Familiar assignee chip (`KanbanCard.vue`, spec §10). Otherwise card it separately.
- **Docs:** update [[spec-familiar-avatar]]:
  - A2 becomes the original animals.
  - Record that the lineup came from v7 with the familiars expression kit.
  - Update the §8 species notes for fox, rabbit, bear and frog.
  - Mark §9 done.

### Verify
- Each animal renders in all seven expressions at 96, 36, 32, 22 and 16px. The badge crop and the dark-fur rim work. Reduced motion stops all animation.
- Picking and saving persists across restart. The header, the feed avatar and the name colour all change at once.
- An old store with no `avatar` shows the default look. A bad value falls back without throwing.
- `npm run lint && npm run typecheck`, and the avatar tests pass. GUI check in your dev instance, in light and dark.

### Lifecycle / sign-off
PR into the current release's integration branch. Push, then In Review.
