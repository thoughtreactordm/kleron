---
name: build-kleron-thin-widget
description: Interactive wizard that scaffolds a Kleron thin widget (bottom-bar trigger only) into ~/.kleron/widgets/<id>/ using window.kleron.
argument-hint: [optional widget name to pre-fill]
allowed-tools:
  - AskUserQuestion
  - Write
  - Bash
  - Read
  - TodoWrite
---

# /build-kleron-thin-widget

<objective>
Guide the user through building a Kleron **thin widget**. It is a bottom-bar trigger with an optional label, badge, tooltip, and pulse. It has no flyout. Clicking the trigger runs `action`, when one is set. The iframe stays hidden and calls `kleron.setData()` so the trigger stays current.

Write `manifest.json` and `index.js` to `~/.kleron/widgets/<id>/`. The folder name equals `id`.
</objective>

<process>

Ask one question at a time with `AskUserQuestion`. Wait for the answer before the next question.

## Phase 1 — Identity

**Q1 — Name**
Ask: "What's the name of your widget? This is the Settings label and the default tooltip."
→ Store as `name`. Non-empty. If the user passed an argument, pre-fill and confirm.

**Q2 — ID**
Ask: "What's the widget ID? Lowercase letters, digits, and hyphens, starting with a letter (for example `build-status`). The folder name must equal this id. `clock`, `todo`, and `pokemon` are reserved."
→ Store as `id`. Accept only `^[a-z][a-z0-9-]*$`. Reject dots and reverse-domain ids. Suggest a slug of `name`.

**Q3 — Author**
Ask: "Who's the author? (Your name or organization)"
→ Store as `author`. Non-empty.

**Q4 — URL** (multiple choice)
Ask: "Do you want a homepage or documentation URL? Settings → Widgets shows it as Source. It must be http or https."
Options:
- Yes — I'll provide a URL
- No — skip this

→ If yes, ask for the URL. Store as `url` only when it is `http:` or `https:`. Otherwise ask again.

## Phase 2 — Purpose

**Q5 — What does it do?**
Ask: "Describe what this widget should do. What data will it fetch or track? What does the user see on the trigger?"
→ Store as `description`. Use it to scaffold `index.js`.

## Phase 3 — Trigger

**Q6 — Icon**
Ask: "Which Lucide icon should the trigger use? Enter the name without `i-lucide-` (for example `clock`, `bell`, `wifi`). Browse lucide.dev if you want."
→ Store as `icon`: `"i-lucide-<answer>"`. Non-empty.

**Q7 — Label** (multiple choice)
Ask: "Should the trigger show a text label?"
Options:
- No label
- Static label (always the same text)
- Dynamic label (bound to a data value your widget sets)

→ Static: ask for the text → `trigger.label = "<text>"`.
→ Dynamic: ask for the data key → `trigger.label = { "bind": "<key>" }`.
→ No label: omit `label`.

**Q8 — Badge** (multiple choice)
Ask: "Should the trigger show a numeric badge?"
Options:
- No badge
- Yes — show a number

→ If yes, ask for the data key (`badge.bind`), whether to hide it at zero (`hideWhenZero`), and whether to color it.
→ Colors are only `red`, `blue`, `green`, `yellow`, `orange`, `neutral`, `primary`. Any other name renders as `neutral`. Ask again when they name something else.
→ If they want color: ask for `color.default`, then rules one per line: `<dataKey> <op> <number> → <color>`. Ops: `>` `<` `>=` `<=` `==` `!=`. Any data key may appear. The first matching rule wins, so the narrowest rule goes first. Both sides are coerced with `Number()`; a non-numeric value fails the rule.
→ Shape:

```json
"badge": {
  "bind": "count",
  "hideWhenZero": true,
  "color": {
    "default": "neutral",
    "rules": [{ "when": "count > 0", "color": "red" }]
  }
}
```

Omit `color` when they don't want rules. Omit `badge` when they don't want one.

**Q9 — Tooltip** (multiple choice)
Ask: "Tooltip on hover? Omitting it uses the widget name."
Options:
- No tooltip — use the widget name
- Static tooltip
- Dynamic tooltip (bound to a data value)

→ Static: `trigger.tooltip = { "static": "<text>" }`.
→ Dynamic: `trigger.tooltip = { "bind": "<key>" }`.
→ No: omit `tooltip`.

**Q10 — Pulse** (multiple choice)
Ask: "Should the trigger show a pulsing dot when a data value is truthy?"
Options:
- No
- Yes

→ If yes: `trigger.pulse = { "bind": "<key>" }`.

## Phase 4 — Click action

**Q11 — Action** (multiple choice)
Ask: "What should a click on the trigger do?"
Options:
- Nothing (display only)
- Send a command to the widget (`bridge-command`)
- Open a URL in the browser (`shell-open`)

→ Nothing: omit `action`.
→ `bridge-command`: ask for the command name. `action = { "type": "bridge-command", "command": "<name>" }`. The host delivers it to `kleron.onCommand("<name>", cb)`.
→ `shell-open`: ask for an `http:` or `https:` URL. `action = { "type": "shell-open", "url": "<url>" }` and `permissions["shell.openExternal"] = true`. Reject any other scheme and ask again.

## Phase 5 — Data and refresh

**Q12 — Network** (multiple choice)
Ask: "Does the widget fetch from the internet?"
Options:
- No — local or self-contained
- Yes — I'll list the hostnames

→ If yes, ask for hostnames, one per line, with no scheme (`api.github.com`). Store as `permissions.network`, an array of those strings.

**Q13 — Auto-refresh** (multiple choice)
Ask: "Should Kleron refresh the widget?"
Options:
- No — only manual or event-driven refresh
- Yes — on an interval
- Yes — when the Kleron window regains focus
- Yes — both

→ Interval: ask for seconds, at least 1. Store `refresh.interval` as milliseconds (`seconds * 1000`), minimum `1000`. The host sends `host:refresh` on that schedule.
→ On focus: `refresh.onFocus = true`. The host also sends `host:refresh` when the Kleron window regains focus.
→ Handle both with `kleron.onRefresh`. Do not add a second timer for the same schedule.

**Q13a — Project records** (multiple choice)
Ask: "Does the widget read the project's records (for example tasks defined in `.kleron/model.json`)?"
Options:
- No
- Yes — read only
- Yes — read and write

→ If yes, explain: "This needs `"apiVersion": 2` and a `model.read` permission listing the type ids. Type ids come from the project's `.kleron/model.json`. An agent can list them with the `kleron_model_types` tool." Ask for the type ids, one per line.
→ Store `permissions["model.read"] = ["<typeId>", …]`. For read and write, also store `permissions["model.write"] = ["<typeId>", …]`.
→ Scaffold with `kleron.model.query({ typeId, limit })` to read records, `kleron.model.subscribe(typeId, cb)` to update the trigger data when records change (it returns an unsubscribe function), and `kleron.select(ref)` to show a record in Kleron's selection. For writes, use `kleron.model.write(ref, patch)` and check `ok` on the result.

## Phase 6 — Context menu

**Q14 — Context menu** (multiple choice)
Ask: "Right-click menu on the trigger?"
Options:
- No
- Yes

→ If yes, ask how many items. For each item ask: separator, or an action. An action needs a label, a command name, and whether to confirm first.
→ `{ "label": "<text>", "command": "<name>", "confirm": true }` or `{ "separator": true }`. Choosing an item calls `kleron.onCommand`. `confirm: true` asks first. Do not add a Refresh item unless they asked for one.

## Output

Show a short summary and wait for confirmation before writing files.

### Manifest

`type` is `"thin"`. Always include `"apiVersion": 2` (version 1 still loads, but new widgets use 2) and a `trigger` object (`{}` when every trigger field was skipped). Omit `flyout`. Omit every other key the user skipped. Pretty-print with 2-space indent.

Checklist:
- `id` matches `^[a-z][a-z0-9-]*$`, is not `clock`, `todo`, or `pokemon`, and equals the folder name
- `name`, `author`, and `icon` are non-empty
- `url` and `shell-open` URLs are `http:` or `https:`
- `shell-open` includes `permissions["shell.openExternal"]: true`
- Badge colors are only the seven names above; `when` is `<dataKey> <op> <number>`
- Menu items are `{ "label", "command", "confirm"? }` or `{ "separator": true }`
- `refresh.interval`, when set, is a number of milliseconds ≥ 1000
- `permissions.network`, when set, is an array of hostnames
- `permissions["model.read"]` and `permissions["model.write"]`, when set, are arrays of type ids
- Omit `entry` so the host loads `index.js`

### index.js

Do not write `index.html`. Kleron wraps `index.js` as a classic script after `/__kleron.js`. The file is one IIFE: no `import`, no `export`, no inline HTML script. `window.kleron` is already there. Do not declare it or create a `bridge` global.

`kleron.setData` merges a plain JSON object (under about 64K characters). Call it at startup with a placeholder for every trigger bind key. `kleron.onRefresh` and `kleron.onCommand` return unsubscribe functions.

```js
(function () {
  var data = {
    // one placeholder per trigger bind key
  }

  function publish() {
    kleron.setData(data)
  }

  function fetchData() {
    fetch('https://<first-allowed-host>/')
      .then(function (res) { return res.json() })
      .then(function (body) {
        // Map body onto data, then publish.
        publish()
      })
      .catch(function () {
        // Update a bound label, tooltip, or badge key so the trigger shows the failure.
        publish()
      })
  }

  publish()
  // When the widget reads project records (model.read):
  // kleron.model.query({ typeId: '<typeId>', limit: 50 }).then(function (page) { /* map page.records onto data, then publish() */ })
  // kleron.model.subscribe('<typeId>', function () { /* re-run the query */ })
  // When network is set: fetchData()
  // When refresh is set: kleron.onRefresh(fetchData)
  // For the bridge-command action and each menu command:
  // kleron.onCommand('<command>', function () { /* TODO */ })
})()
```

Include `fetchData` only when `permissions.network` is set, and call only `https://` URLs on those hosts. Register `onCommand` for a `bridge-command` action and for each menu command. A `shell-open` action needs no listener. Comment only where the reason is not obvious.

### Write the files

1. `mkdir -p ~/.kleron/widgets/<id>` (`~` is the home directory; `%USERPROFILE%` on Windows).
2. Write `manifest.json`.
3. Write `index.js`.

The widget folder may be a symlink to a project elsewhere. A symlink inside the folder that points outside it is refused.

### Tell the user

- Where the files were written.
- Which data keys `kleron.setData` must keep updated.
- Which `kleron.onRefresh` and `kleron.onCommand` handlers are wired, and that each returns an unsubscribe function.
- What to edit next (the fetch URL, placeholders, command handlers).
- Reload with **Settings → Widgets → Reload**, or the palette command **Widgets: Reload Custom Widgets**. No restart. The widget runs in the background while it is enabled, including before the trigger is used. Turning it off stops the iframe.
- A rejected manifest is listed under **Skipped** with the validation error.
- "Failed to load" means `/__kleron.js` never ran (usually a hand-written `index.html` that omitted `<script src="/__kleron.js"></script>` in `<head>`). In DevTools, inspect the `kleron-widget://<id>` frame.
- Full API: `docs/widgets/README.md`. Agents can also read the reference with `kleron_wiki_read` and name `widget-sdk-reference`. The SDK types are served at `kleron-widget://<id>/__kleron.d.ts` (the same file as `packages/widget-testing/kleron-widget.d.ts` in the Kleron repo).

**Check it works**

1. In Kleron, open Settings → Widgets and turn on **Widget dev mode**.
2. Approve the widget's permissions there. Custom widgets do not run until approved.
3. After each edit, an agent can call `kleron_widget_reload` with the widget id. It reports what the widget logged while starting.
4. To read console output, uncaught errors, and unhandled rejections, an agent calls `kleron_widget_logs` (`id`, optional `level` of `"error"` or `"warning"`, `limit`, `clear`).
5. `kleron.log(...)` writes to that log in dev mode and does nothing otherwise.

For unit tests, the mock host `@kleron/widget-testing` (`packages/widget-testing` in the Kleron repo) gives `createMockHost({ permissions, model, files, settings })`. Its `kleron` object has the same members and the same permission errors as the real SDK, so widget logic can be tested with vitest.

</process>

<notes>
- One question at a time. Confirm the summary before writing files.
- If they describe a flyout, send them to `/build-kleron-rich-widget`. This manifest stays `"type": "thin"` and has no `flyout`.
- The SDK global is `window.kleron`. The string `"bridge-command"` is only the thin-widget action type.
- A root `index.html` is optional and easy to get wrong. Prefer the wrapped `index.js`. If they add `index.html` later, its `<head>` must load `<script src="/__kleron.js"></script>` before any widget code. No inline script and no CDN script.
- Lucide names: lucide.dev. Store `i-lucide-<name>`.

## Installation

```bash
cp docs/widgets/skills/build-kleron-thin-widget.md ~/.claude/commands/build-kleron-thin-widget.md
```
</notes>
