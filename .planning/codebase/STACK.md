# Tech Stack

## Languages

- **TypeScript** 5.9.3 — Primary language for main, preload, and renderer
- **HTML5** — DOM structure
- **CSS4** — Styling (via Tailwind)

## Runtime

- **Electron** 39.2.6 — Desktop application runtime
- **Node.js** — Main process execution (version managed by Electron)

## Frameworks & Libraries

### Core Application

- **Vue 3** 3.5.25 — Renderer UI framework (SPA, not Nuxt meta-framework)
- **Vite** 7.2.6 — Build tool and dev server
- **electron-vite** 5.0.0 — Electron + Vite integration
- **electron-builder** 26.0.12 — Application packaging and distribution (Windows, macOS, Linux)

### UI & Styling

- **Nuxt UI** 4.5.1 — Vue 3 component library (used standalone, not as meta-framework)
- **Tailwind CSS** 4.2.1 — Utility-first CSS framework (primary color: amber, neutral: stone)
- **Iconify Vue** — Icon system
- **@iconify-json/lucide** 1.2.96 — Lucide icon set

### Routing & State Management

- **Vue Router** 4.6.4 — Client-side routing
- **Pinia** 3.0.4 — Vue state management (replaces Vuex)

### Code Editor & Terminal

- **Monaco Editor** 0.55.1 — Code editor component
- **@guolao/vue-monaco-editor** 1.6.0 — Vue wrapper for Monaco
- **monaco-themes** 0.4.8 — Additional editor themes
- **xterm** 5.3.0 — Terminal emulation library
- **@xterm/addon-fit** 0.11.0 — xterm.js fitting addon
- **node-pty** 1.1.0 — PTY (pseudo-terminal) for spawning shells

### Git Integration

- **simple-git** 3.33.0 — Programmatic Git repository access

### Fonts

- **@fontsource-variable/noto-sans** 5.2.10 — Default sans-serif font
- **@fontsource/space-mono** 5.2.9 — Monospace font for code

### Data & Storage

- **electron-store** 11.0.2 — Persistent key-value store for app data
- **@electron-toolkit/preload** 3.0.2 — Electron preload utilities

### Development Tools

- **ESLint** 9.39.1 — Code linting
- **Prettier** 3.7.4 — Code formatter
- **vue-tsc** 3.1.6 — Vue TypeScript type checking
- **@electron-toolkit/eslint-config-ts** 3.1.0 — TypeScript ESLint preset
- **@electron-toolkit/eslint-config-prettier** 3.0.0 — Prettier ESLint preset
- **eslint-plugin-vue** 10.6.2 — Vue-specific ESLint rules
- **vue-eslint-parser** 10.2.0 — Vue template parser for ESLint
- **@vitejs/plugin-vue** 6.0.2 — Vite plugin for Vue SFCs

### Type Support

- **@types/node** 22.19.1 — Node.js type definitions
- **typescript** 5.9.3 — TypeScript compiler
- **@electron/rebuild** 4.0.3 — Rebuild native modules for Electron

## Configuration

### Build Configuration

- **electron.vite.config.ts** — Electron + Vite build configuration
  - Main process: TypeScript compilation with `node-pty` as external
  - Preload: Minimal build configuration
  - Renderer: Vue SPA with Nuxt UI plugin, Tailwind CSS, optimized deps for Nuxt UI ProseMirror components
  - Path aliases: `@renderer` (renderer src), `@shared` (shared folder), `#build/ui` (Nuxt UI)

### TypeScript Configuration

- **tsconfig.json** — Root configuration with references to node and web configs
- **tsconfig.node.json** — Main process and preload configuration
- **tsconfig.web.json** — Renderer configuration (includes Preload types)
- **Project references** — Composite TypeScript build for monolithic src structure

### Linting & Formatting

- **eslint.config.mjs** — Flat ESLint configuration
  - TypeScript support via `@electron-toolkit/eslint-config-ts`
  - Vue 3 support via `eslint-plugin-vue` and `vue-eslint-parser`
  - Prettier integration via `@electron-toolkit/eslint-config-prettier`
  - Rules: Vue multi-word component names disabled, block lang enforcement for scripts

### CSS Framework

- **main.css** — Global styles
  - Tailwind CSS imports
  - Nuxt UI imports
  - Custom CSS for Electron frameless window drag region
  - Font overrides (Space Mono for monospace)
  - CSS variables for UI component heights (e.g., `--ui-header-height`)

### Project Structure

```
src/
  main/           # Electron main process (Node APIs, file system, git, terminals, IPC)
  preload/        # Preload scripts (contextBridge to expose safe APIs to renderer)
  renderer/       # Vue 3 SPA (UI, stores, components, router)
  shared/         # Shared types and utilities (settings schema, menu schema, shortcuts)
```

### Package Management

- **npm** 10+ (primary; pnpm-lock.yaml exists from historical use)
- **electron-builder** — Configured in package.json via build scripts
- **semver** override — ^7.7.4 (locked for consistency)

### Entry Points

- **Main process**: `src/main/index.ts` (builds to `out/main/index.js`)
- **Preload**: `src/preload/index.ts`
- **Renderer**: `src/renderer/src/main.ts` → mounts to `#app` in `src/renderer/index.html`

### Distribution

- **Build targets**: Windows, macOS, Linux (via electron-builder)
- **Output**: `out/` (Vite build output), `dist/` (final packages)
- **Assets**: Icon generation via `scripts/generate-icons.mjs`
