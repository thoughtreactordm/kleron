---
taskId: 01M3VYVBGE4ZMM9GWAWFHEYBA6
title: 'Prose open routing: loose tabs, Save to…, prose.openIn'
status: in-review
priority: medium
labels:
  - renderer
  - prose
  - settings
  - chat
workstream: WS27
workstreamId: WS27-8
dependsOn:
  - 01M3VYTQZVQD95J9J2B5E3S5Q0
effort: medium
order: 5
created: '2026-10-01T14:45:44.075Z'
updated: '2026-10-01T19:32:28.041Z'
---
**Agent:** _tbd_ (effort: medium) · Decide where markdown opens, and give chat plans a home. Spec: [[spec-prose-panel]] (D13, D14).

**Goal:** Predictable `.md` routing, and chat plans that open as loose Prose tabs which can be saved into a writing project.

### Scope
- New setting `prose.openIn`: `'prose' | 'editor'`, default `'prose'`, tier lite. Add it to `schema.ts` and `metadata.ts`, and wire it into the settings tab.
- `useFileOpen` routing: wiki vault → Wiki; under any pin → Prose (always); otherwise → `prose.openIn`. Chat file pills follow the same rules.
- Loose tabs: plan parts (`Chat.vue`) and permission prompts (`ChatPermissionPrompt.vue`) open as loose tabs (no filepath, or an outside-pin path). They appear in the navigator's Loose section.
- **Save to…** action on loose and untitled tabs: a `UModal` folder picker over the pins, filename from the title. Replaces the old `{project}/docs/` default.
- A "New doc" with no pin selected creates a loose untitled tab.

### Acceptance
- Approving a plan from chat opens it in Prose under Loose; Save to… moves it into a pin, and it appears in the tree.
- With `prose.openIn = editor`, Explorer `.md` outside pins opens in the Editor panel.
