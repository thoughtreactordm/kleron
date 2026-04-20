# M1 WS-A — Docking Library Spike: Research & Recommendation

**Card:** [M1-1 Research and evaluate docking library candidates](https://www.notion.so/344735a359b281fdafadf1b12e1e02fd)
**Branch:** `m1/wsa-spike-research`
**Status:** Research complete — PoC pending
**Date:** 2026-04-18

---

## Goal

Pick the docking library that powers the M1 panel system (`PanelHost` / `PanelSlot` / `PanelTab`) so WS-B can start against a committed substrate. Must support a single, always-visible center panel (Chat), docked siblings (Explorer / Terminal / Timeline / Git / Markdown) in left/right/bottom slots with tab stacking, drag-between-slots, and layout serialization for presets + per-project persistence.

## Evaluation Criteria

From the card:

1. **Vue 3 + TypeScript** — first-party binding preferred over hand-rolled glue
2. **Drag-and-dock between slots** — left / center / right / bottom
3. **Tab stacking** within a slot
4. **Layout serialization / deserialization** — for presets and persistence
5. **Bundle size** — we are an Electron desktop app, so a ~50 KB gz budget for this layer is fine; <10 KB is cheap, >100 KB gz starts to matter
6. **Electron / WebContentsView compat** — no iframe-only designs; must coexist with our builder preview `WebContentsView`
7. **Active maintenance** — commits in the last 6 months, addressed issues, recent release

## Candidates Evaluated

### 1. Dockview (`dockview-vue` + `dockview-core`)

- **Repo:** [mathuo/dockview](https://github.com/mathuo/dockview) · **Site:** [dockview.dev](https://dockview.dev/)
- **Version:** `5.2.0` (released 2026-03-26) · **License:** MIT
- **Vue package:** `dockview-vue`, peer `vue ≥ 3.4` (we are on `^3.5.25` ✅)
- **TypeScript:** native, types ship with the package
- **Stars / releases:** 3.1k stars, 103 releases, consistent monthly releases
- **Bundle size (Bundlephobia):**
  - `dockview-core@5.2.0` — 248 KB min / **51 KB gz**
  - `dockview-vue@5.0.0` — 251 KB min / **52 KB gz** (Vue binding wraps core)
- **Features:**
  - Panels, groups, grid + splitview + panelview + tabview
  - Drag-and-drop between groups, split groups to create new slots
  - Tab stacking inside a group
  - **Floating groups** and **popout windows** (opens future Electron multi-window story)
  - `api.toJSON()` / `api.fromJSON()` — full layout round-trip, exactly what WS-B presets + per-project persistence need
  - CSS-variable based theming → we can skin it with our Nuxt UI / Tailwind palette without forking

**Pros**

- Purpose-built for IDE-style layouts — this is the use case, not a general-purpose splitter adapted
- Only candidate with first-party Vue 3 bindings _and_ active development
- Zero runtime deps in `dockview-core`; the Vue wrapper adds only Vue as a peer
- Serialization is first-class, not something we bolt on
- Popout windows align with a plausible "detach panel into its own Electron window" feature later
- MIT, healthy release cadence (v5.x line is recent), no evidence of Electron-specific bugs in the issue tracker

**Cons**

- Biggest bundle of the candidates (~52 KB gz). Acceptable for Electron; not acceptable if this were a web app on mobile
- Theming pass required — the default `dockview-theme-dark` does not match our Nuxt UI palette; we need CSS-var overrides (straightforward, low risk)
- Chat-is-always-center-and-non-closeable is a constraint we enforce at our layer; Dockview will not stop the user from dragging Chat away unless we gate it via the API (per-panel `disableDnd` / deny `onWillDragPanel`). Doable but deliberate

**Fit score:** ✅ every criterion met out of the box.

---

### 2. Golden Layout v2 (vanilla) + ad-hoc Vue 3 glue

- **Repo:** [golden-layout/golden-layout](https://github.com/golden-layout/golden-layout) · **Site:** [golden-layout.github.io](https://golden-layout.github.io/golden-layout/)
- **Version:** `2.6.0` (v2 line is the TypeScript rewrite) · **License:** MIT
- **Vue package:** ❌ none first-party. [`vue-golden-layout` (emedware)](https://github.com/emedware/vue-golden-layout) is **Vue 2 only and unmaintained**; a Vue 3 successor [`v3-gl-ext`](https://github.com/emedware/v3-gl-ext) exists but is early/abandoned. Recommended integration is the "virtual component via events" pattern, demoed in [`vue3-golden-layout-virtualcomponent`](https://github.com/chyj4747/vue3-golden-layout-virtualcomponent) — a sample repo, not a library.
- **TypeScript:** yes, v2 is a full TS rewrite
- **Bundle size:** `golden-layout@2.6.0` — 128 KB min / **30 KB gz**
- **Features:** tabs, rows, columns, stacks, drag-and-dock, layout serialization (`toConfig()` / `loadLayout()`), popouts. Mature.

**Pros**

- Smaller than Dockview (~30 KB gz vs ~52 KB gz)
- Long pedigree, proven in trading / dashboard apps
- Feature parity on the core docking requirements

**Cons**

- **No maintained Vue 3 binding** — we own the integration glue. Virtual-component pattern means every panel is a Vue app mounted into a Golden-Layout-controlled DOM node, with size/position events wired manually. This is 200–500 lines of load-bearing code we would maintain forever, for no gain over Dockview
- Activity is slower than Dockview — v2 release cadence is quieter; maintenance risk is noticeably higher
- "vue-golden-layout" is a lexical trap — it shows up first on npm and is a dead end; a future contributor will step on that rake

**Fit score:** 🟡 functionally meets every criterion, but Vue 3 integration cost is a tax we pay forever with no offsetting benefit.

---

### 3. Splitpanes

- **Repo:** [antoniandre/splitpanes](https://github.com/antoniandre/splitpanes) · **Site:** [antoniandre.github.io/splitpanes](https://antoniandre.github.io/splitpanes/)
- **Version:** `3.1.x` · **License:** MIT
- **Vue 3:** ✅ native Vue 3 + Vue 2 compat
- **TypeScript:** partial — no first-party types (types via `@types` or hand-rolled)
- **Bundle size:** `splitpanes@3.1.5` — **11.7 KB min / 3.6 KB gz** (tiny)
- **Features:** nested resizable panes, touch support, min/max sizes, double-click maximize. **No tabs. No drag-between-slots. No docking. No serialization.**

**Pros**

- Tiny, simple, battle-tested as a resizer primitive
- Vue 3 native, no framework glue

**Cons**

- Misses the brief — Splitpanes is a _splitter_, not a _dock_. To reach M1's target we would build tab stacking, drag-between-slots, slot concept, and layout serialization on top. At that point we have rebuilt 70% of Dockview against a thinner substrate.

**Fit score:** ❌ covers criterion (1) only. Useful as a resizer inside a custom implementation; not a solution on its own.

---

### 4. Custom CSS Grid + drag handlers

- **Dependencies:** zero
- **Bundle cost:** zero (our code)
- **TypeScript / Vue 3:** by construction

**Pros**

- Total control; no styling battles against a third-party theme
- Zero supply-chain risk
- We can shape APIs exactly around `PanelDef` + layout store without any adapter layer

**Cons**

- Every capability we currently get for free (drag-between-slots, tab drag, floating groups, serialization, keyboard nav, accessibility) becomes a work item. Realistic estimate: 2–3 weeks of focused work to match Dockview's WS-B-relevant surface, and that's before polish
- Ongoing maintenance burden lives inside this repo forever
- Violates the project principle in `CLAUDE.md`: "Do not over-engineer. Only build what the current phase requires." — panel docking is infrastructure M2/M3/M4 all depend on; reinventing it is scope creep disguised as simplicity

**Fit score:** 🟡 achievable, but the opportunity cost is the rest of M1.

---

### Also considered (briefly)

- **`imengyu/vue-dock-layout`** — Vue 3, Visual-Studio-style dock. Active but smaller community, fewer stars, less documentation than Dockview. Would take a backseat only if Dockview proved unworkable.
- **`dock-spawn-ts`** — TypeScript port of Dock Spawn. No first-party Vue binding, smaller ecosystem, less active than Dockview.
- **PrimeVue `Splitter` / `Dock`** — `Splitter` is a resizer (like Splitpanes); `Dock` is a macOS-style icon dock, not a docking layout manager. Misread of the name; not relevant.
- **`vue-dock-menu`** — menu bar, not a layout manager. Not relevant.
- **Commercial (JQWidgets, Smart UI)** — work, but licensing is a non-starter for an open stack.

---

## Comparison Matrix

| Criterion                           | Dockview           | Golden Layout v2 | Splitpanes | Custom CSS Grid |
| ----------------------------------- | ------------------ | ---------------- | ---------- | --------------- |
| Vue 3 first-party binding           | ✅                 | ❌ (sample only) | ✅         | n/a             |
| TypeScript native                   | ✅                 | ✅               | 🟡         | ✅              |
| Drag-and-dock between slots         | ✅                 | ✅               | ❌         | ❌ (DIY)        |
| Tab stacking                        | ✅                 | ✅               | ❌         | ❌ (DIY)        |
| Layout serialize / deserialize      | ✅ toJSON          | ✅ toConfig      | ❌         | ❌ (DIY)        |
| Bundle size (min+gz)                | ~52 KB             | ~30 KB           | ~4 KB      | 0 KB            |
| Electron compat                     | ✅                 | ✅               | ✅         | ✅              |
| Popout windows                      | ✅                 | ✅               | ❌         | ❌              |
| Active maintenance (last 6 mo)      | ✅ v5.2.0 Mar 2026 | 🟡 quieter       | ✅         | n/a             |
| Integration cost to reach M1 target | **low**            | medium–high      | high       | **high**        |

## Recommendation

**Adopt `dockview-vue` for the M1 panel system.**

### Why

Dockview is the only candidate that (a) ships a maintained first-party Vue 3 binding, (b) covers every functional criterion out of the box, and (c) explicitly models the IDE-style use case we are building. Serialization via `api.toJSON()` / `fromJSON()` maps one-to-one to the layout store's preset + per-project persistence behavior spelled out in the M1 orchestration doc. Popout windows give us a free path to "detach panel into its own Electron window" later in M3/M4 without changing substrate.

Golden Layout v2 is technically competitive on features and smaller on the wire, but its Vue 3 story is a sample repo plus a recommended integration pattern — we would own and maintain that glue permanently, to reach parity with a library that already did it. That's a bad trade. The ~22 KB gzipped delta between Dockview and Golden Layout does not move the needle for an Electron app.

Splitpanes is a splitter, not a dock — the wrong tool. Custom CSS Grid is achievable but spends the milestone's timeline on rebuilding infrastructure Dockview already solved.

### Risks & Mitigations

| Risk                                                                 | Mitigation                                                                                                                                                              |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dockview theme doesn't match our Nuxt UI dark palette out of the box | Override CSS custom properties (`--dv-*`) inside a scoped theme class; Dockview's theming surface is CSS-variable driven, not CSS-in-JS, so this is safe                |
| Chat panel needs to be always-present and non-movable                | Gate drag / close via Dockview API on panel init (`disableDnd: true`, no `closeable`); wrap in a "locked center panel" helper in `PanelHost.vue`                        |
| Library churn / breaking changes between major versions              | v5 is current; monthly release cadence is stable. Pin minor + monitor changelog during WS-B. Integration is behind our `PanelHost` component, so swap cost is contained |
| Bundle size (52 KB gz) is larger than alternatives                   | Acceptable for Electron desktop. Not on a hot load path — layout mounts once                                                                                            |

### Next Step (WS-A PoC)

Build a minimal spike in this branch proving:

1. Three panels (Explorer-stub / Chat-stub / Terminal-stub) mounted in left / center / bottom slots
2. Drag Explorer tab into the right slot; verify tab moves across slots
3. `api.toJSON()` serializes layout → `localStorage` → `api.fromJSON()` restores it after reload
4. CSS-variable theme override lands us in the ballpark of our dark palette

This proves the integration surface we'll standardize on in WS-B. Keep the spike in a single route (`/welcome-panels-poc`) behind a settings flag or scratch view — do not touch `App.vue` yet; that's WS-B's job.

---

## Sources

- [mathuo/dockview](https://github.com/mathuo/dockview) — repository, releases, issue tracker
- [Dockview docs — core overview](https://dockview.dev/docs/core/overview)
- [`dockview-vue` README](https://github.com/mathuo/dockview/blob/master/packages/dockview-vue/README.md)
- [golden-layout v2](https://github.com/golden-layout/golden-layout) · [site](https://golden-layout.github.io/golden-layout/)
- [emedware/vue-golden-layout](https://github.com/emedware/vue-golden-layout) — Vue 2-only, unmaintained
- [chyj4747/vue3-golden-layout-virtualcomponent](https://github.com/chyj4747/vue3-golden-layout-virtualcomponent) — Vue 3 sample repo for Golden Layout
- [antoniandre/splitpanes](https://github.com/antoniandre/splitpanes)
- Bundle sizes via Bundlephobia (`dockview-core@5.2.0`, `dockview-vue@5.0.0`, `golden-layout@2.6.0`, `splitpanes@3.1.5`)
