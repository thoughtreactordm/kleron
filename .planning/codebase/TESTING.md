# Testing

## Framework

**No test suite is currently set up in this project.**

There are no test files in `src/` and no test runner configured in `package.json`. The only spec files present are in `node_modules/` (third-party packages).

## Current State

- No unit tests
- No integration tests
- No e2e tests
- No test script in `package.json` (beyond the default electron-vite scaffold)
- No test runner (Vitest, Jest, Playwright) installed as a project dependency

## Implications

- **All validation is manual** — features are tested by running the app via `npm run dev`
- **No regression protection** — refactors have no automated safety net
- **Phase 2.9 UAT criteria** are verified manually through the app

## Recommended Setup (when adding tests)

Given the stack (Electron + Vue 3 + Pinia + TypeScript), the natural choice would be:

- **Unit/composable tests**: [Vitest](https://vitest.dev/) — native ESM, fast, compatible with Vite-based projects
- **Component tests**: Vitest + `@vue/test-utils`
- **E2E / Electron integration**: [Playwright](https://playwright.dev/docs/api/class-electronapplication) with `@playwright/test` (has Electron support)

## If Tests Are Added

Suggested structure:

```
src/
  renderer/src/
    composables/
      __tests__/
        useCommandRegistry.spec.ts
    stores/
      __tests__/
        app.spec.ts
  main/
    __tests__/
      gitService.spec.ts
```

Naming convention: `{module}.spec.ts` colocated with source, or in `__tests__/` subdirectory.
