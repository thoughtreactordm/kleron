---
taskId: 01M8Q53ZV99SYCQNKA8AP1MXXR
title: 'Wellbeing: one Timers list for built-in and custom timers'
status: backlog
priority: medium
labels:
  - settings
  - wellbeing
workstream: WS45
workstreamId: WS45-4
dependsOn:
  - 01M8Q53CQE36KESQF8BSK5XE02
  - 01M8Q53MYA7VTBZC8TDF8VHZSC
order: 63
created: '2026-11-30T21:17:35.464Z'
updated: '2026-11-30T21:17:35.464Z'
---
Spec: [[spec-settings-small-collections]] WB1–WB8, plus SC1–SC6.

`SettingsWellbeing.vue` today has four preset sections separated by dividers, plus up to 5 custom timers as always-open bordered cards. Deleting a custom timer has no confirmation and no Undo.

- **One `InventoryList` "Timers"** (WB1): the 4 built-in timers (hydration, posture, getUp, extremeUsage), then the custom ones. **Storage doesn't change** (WB8): presets keep `wellbeing.<preset>.*` and custom timers keep `wellbeing.dynamicTimers`. The list is a view over both.
- **Row** (WB2): the on/off switch leading, with `@click.stop`; a colour dot for custom timers only; the name, muted when off; a `Built-in` badge on presets; a lock icon with a tooltip when the timer locks the app; and a summary on the right ("every 45 min" or "after 8 h today").
- **Built-in panel** (WB3): a one-line description of what the timer does, then Every (or After, for extreme usage) and Lock the app. You can't rename or delete a built-in timer.
- **Custom panel** (WB4): Name, Message (stacked), Colour (`USelect` with dot leading slots), Every, Lock the app. Footer: Preview reminder, then Delete. **No Duplicate.**
- **Intervals use `UInputNumber`** (WB5) with each timer's existing min, max and step, and the range in the description. No sliders.
- **Preview reminder** (WB6) fires the real reminder surface with the timer's colour and message.
- **Master switch** (WB7): stays on top. When it's off, the list stays editable under a neutral `UAlert` ("Reminders are off…"). Drop the opacity and blocked-clicks wrapper.
- **Add timer** (SC5) appends the timer and expands it. At `MAX_DYNAMIC_TIMERS` the button is disabled with a tooltip, replacing the hard-coded `5`.
- **Delete** (SC4) happens straight away, with an Undo toast that restores the timer at the same position.
- **Search and deep links:** register the timer keys with the item-navigation card, so a match on a preset key opens that row.

Done when: every wellbeing setting is reachable and saves as before (existing settings untouched), a custom timer can be added, edited, previewed, deleted and undone, and searching for a preset's setting opens its row.
