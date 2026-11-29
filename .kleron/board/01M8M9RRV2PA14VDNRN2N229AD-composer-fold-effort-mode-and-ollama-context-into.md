---
taskId: 01M8M9RRV2PA14VDNRN2N229AD
title: 'Composer: fold effort, mode and Ollama context into the model picker (Mock A)'
status: in-progress
priority: medium
labels:
  - chat
  - composer
  - ux
  - renderer
workstream: WS10
workstreamId: WS10-19
effort: high
order: 3
created: '2026-11-29T18:41:07.424Z'
updated: '2026-11-29T18:43:06.101Z'
---
## Why

The composer footer is busy. The model, effort, mode, working directory, Ollama context, FAFO, Fresh and Clear are each their own control, and at medium widths the row wraps. Below 400 px everything except the model folds into the sliders popover, so effort and mode take two clicks.

## What

Build **Mock A · Tuning strip**. The mock source is in `scripts/mocks/composer-picker/` (`FlowA.vue`, `TuneStrip.vue`, `UnifiedTrigger.vue`). Build it with `npm run mock -- composer-picker` and pick the **A** tab. Use the **Qwen3 Coder · local** tab to see the context slider.

1. **One trigger.** The composer's model button shows the brand icon and model label. It also shows `UBadge`s for:
   - the effort, when it isn't Default
   - the Ollama context size, for Ollama models
   - the mode, when it isn't Default, in the mode's colour (Plan is warning, Auto is primary)

   In compact mode (below the 400 px `COMPACT_WIDTH`), the trigger drops the effort and context badges. The mode badge stays as an icon only.
2. **A tuning strip pinned under the model list.** It sits below the `UCommandPalette` in `AgentSelector`'s popover and above the footer.
   - **Effort**: a pill `UTabs` (`:content="false"`) over `chatStore.effortOptionsFor(agent)`.
   - **Context**, for Ollama models: it replaces the Effort row. It's a `USlider` over `OLLAMA_CTX_STEPS` with 2k–128k stop labels and a one-line note that Ollama reloads the model when the size changes.
   - **Mode**: a pill `UTabs` over all three modes, coloured by the active mode. Modes the agent doesn't support stay in the row but are disabled, so it's clear why they're off. The active mode's hint goes underneath.
3. **Tab join.** The open trigger joins the sheet like `PanelTabAdd` does. Use `useTabJoin` (`side: 'top'`, `sideOffset: TAB_JOIN_GAP`) and render `TabJoinSeam` inside the content. Give the content `relative` and drop its `overflow-hidden`, and wrap the body in `overflow-hidden rounded-[inherit]`.
4. **The bar loses the effort and mode dropdowns and the Ollama slider.** `ComposerControlsCluster` keeps the working directory, FAFO and Fresh, and compact still folds those into the sliders popover.

## Rules to keep

- **While a turn streams**, the model list and the effort and context controls are disabled, but mode stays live, as it is today. The trigger itself must stay clickable: today `AgentSelector` gets `:disabled="streaming"`, which would lock mode out.
- **Keep the existing gating:**
  - `chat.showEffortPicker === false` hides the Effort row.
  - Effort is capped by `chat.effortCeiling` through `effectiveEffortFor`.
  - Auto is dropped when `chat.allowAutoPermission === false`.
  - Mode only shows when `usesStreamSession`, with the modes coming from `adapterOf(agent).capabilities.permissionModes`. That includes the `plan` rule for HTTP-agentic brands that support tools.
- **Storage doesn't change.** Effort stays per conversation (`setComposerEffort`) and context stays the global `ollama.numCtx`. The mock's "remembered per model" line is out of scope, so drop it from the footer.
- **Don't fork `AgentSelector`.** Its other users (Settings Chat and Artifacts, ArtifactRefineDialog, KanbanCardPopover) must look and behave exactly as before. Add the strip through a slot or prop that only the composer passes.
- **The opener still works.** The `agentPickerRequest` opener (keyboard and palette) opens the combined popover.

## Out of scope

- Effort or context memory per model.
- Mocks B, C and D.
- A shortcut that cycles the mode. That's a possible follow-up, and would get a palette entry under the standing policy.

## Done when

- The bar matches the mock at 340, 480 and 720 px for Claude, Codex and an Ollama model. Check it in the running app.
- No other `AgentSelector` user changes.
- The streaming lock behaves as described above.
- `npm run lint && npm run typecheck` pass.
