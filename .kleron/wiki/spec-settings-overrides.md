---
title: 'Spec: Settings override rows'
created: '2026-11-30T21:07:55.000Z'
updated: '2026-11-30T21:07:55.000Z'
---
# Spec: Settings override rows

**Status:** locked, 2026-11-30. Not carded yet.
Mock: `scripts/mocks/settings-overrides/` (kept local, not committed), built with `npm run mock -- settings-overrides [kanban]`.
Related: [[spec-settings-collections]] (kind 6: global default + per-X override), [[spec-settings-providers]] (PR9 moves the local loop settings to the Ollama tab), and the theme token editor's revert, which is the reference pattern.

## Decisions

| # | Decision |
|---|----------|
| OV1 | **`OverrideField` is the one override row** (`scripts/mocks/settings-overrides/OverrideField.vue`). It is a `UFormField` with the control plus a fixed-width slot after it. **Inherited:** the control shows the inherited value muted (a select shows it as its value in `text-muted`; a text input shows it as the placeholder), and the slot shows the source ("Default", "Global") with a tooltip ("Inherited from global settings. Change it to set your own."). **Yours:** the value renders normally, and the slot shows a ↺ button ("Reset to global (Workstream)"). There are no extra switches. |
| OV2 | **An override equal to what it inherits is dropped, not stored.** Picking the inherited value in a select, clearing a text field, or typing the inherited text all reset the row. That way "yours" always means "different", and a later change to the global value still flows through. |
| OV3 | **Inherited hints are live.** Changing the global value (starring another Ollama model, editing the global type name) updates every inherited row at once. Examples that come from inherited values (the tag preview "WS1, WS2") use the **effective** value. |
| OV4 | **Ollama, "Model per feature":** one `OverrideField` per feature (Tab naming, Commit drafts), source "Default", inheriting the starred model. Stored as today (`ollama.models` record; an absent key inherits). The blank "Uses default model" item goes away. It sits on the Ollama tab below the inventory, next to the **Local agent loop** rows moved there by PR9 (temperature, context window, keep loaded). |
| OV5 | **Workstreams, "This project" group:** it sits under the global Workstreams rows in the Kanban tab, headed "This project" with a project badge. It is shown only when Workstreams and Allow project overrides are on. The description says either "Uses the values above. Change one to set it for this project only." or "N changed for this project · saved to .kleron/workstreams.json". **Reset all** (header, only when something changed) **asks for confirmation first** ("Reset this project to the global values?", naming the file and the number of values), then clears every field. A single row's ↺ doesn't ask. |
| OV6 | **Each field overrides on its own and saves instantly.** Type name, tag initial, numbering and require-a-workstream are each an `OverrideField` with source "Global". Text saves with a short debounce. **The on/off switch, the Save button, the clear modal and the draft/dirty state go away.** That also removes today's silent loss of unsaved edits when you switch projects or navigate away. |
| OV7 | **Validation runs on each field.** The initial is trimmed on input; an empty value resets. The type name must be non-empty after trimming, or it resets. Errors show through `UFormField` `error`. |

## Storage change (needed by OV6)

- `.kleron/workstreams.json` stores a **partial** config: only the fields that are overridden. `workstreamSetProjectConfig` takes a `Partial<WorkstreamConfig> | null`. Main merges the partial over the global values for the effective config, and `projectOverrideActive` becomes "at least one field set".
- **Migration:** an existing full override is reduced by dropping the fields equal to the current global values. Note that a value pinned on purpose to match the global would then start following global changes; it is an acceptable edge case, but call it out in the changelog.
- Reset all writes `null`, which removes the file's override (after the confirmation).

## Other kind-6 cases (audit)

- **Theme tokens** already use this pattern (revert per row, per group, all). Leave them, and make `OverrideField` look like `TokenEditorRow`'s revert so the two match.
- **Panel spacing** (Appearance) writes the same token as the token editor. Render it as an `OverrideField` (source "Theme") whose ↺ clears that token override, so both editors visibly control one value.

## Settled at lock

- **Keep naming the source:** "Default" (inherits a default, like the starred Ollama model) and "Global" (inherits the global value). Both say where to change the inherited value. No generic "Inherited".
- **Reset all confirms, without Undo.** It's a bulk action that rewrites the project's whole override file. This refines SC4/IN6 (see below).
