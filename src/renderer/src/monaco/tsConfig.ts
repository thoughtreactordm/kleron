/**
 * Monaco TypeScript language service configuration.
 *
 * Configures `typescriptDefaults` (and mirrors settings to `javascriptDefaults`)
 * so Monaco's built-in TS worker provides:
 *   - Accurate autocomplete with type inference
 *   - Inlay hints (inferred types + parameter names)
 *   - Semantic tokenization (richer, context-aware highlighting)
 *   - Hover info (type signatures + JSDoc)
 *   - Go to definition / find references across open files
 *
 * NOTE: semantic (type-error) diagnostics are currently disabled — see the
 * comment on DIAGNOSTIC_OPTIONS below for why (the file://-URI resolution storm
 * that froze the editor). Syntax diagnostics remain on.
 *
 * Call `configureTypeScriptDefaults()` once during Monaco initialization
 * (from monaco.ts). Cross-file resolution works because every open file is a
 * real `file://`-URI model (see monaco/modelRegistry.ts) and eager model sync
 * feeds those models straight to the TS worker — no extra-lib mirror needed.
 *
 * Import note: `monaco.languages.typescript` is deprecated in modern monaco-editor.
 * The TypeScript language service is now exposed as the named `typescript` export
 * at the package root, identical to how `json` is imported in monaco.ts.
 */

import { typescript as monacoTs } from 'monaco-editor'

// InlayHintsOptions is not re-exported from the typescript namespace — define
// the shape locally so we get type safety without referencing a private type.
type InlayHintsOptions = Parameters<monacoTs.LanguageServiceDefaults['setInlayHintsOptions']>[0]

// ── Compiler options ───────────────────────────────────────────────────────────

/**
 * Compiler options that mirror the project tsconfig:
 *   - tsconfig.web.json extends @electron-toolkit/tsconfig/tsconfig.web.json
 *   - strict is enabled in the electron-toolkit base
 *   - baseUrl + paths aliases are handled separately via extra libs
 *
 * We hard-code the effective options here because the tsconfig lives in the
 * Node process and is not trivially available to the renderer at runtime
 * without an IPC round-trip. This set matches the project's effective config
 * and can be extended via IPC-loaded options in a later pass.
 */
const COMPILER_OPTIONS: monacoTs.CompilerOptions = {
  // Language target — ScriptTarget enum tops out at ES2020/ESNext in this
  // version of monaco-editor; ESNext gives the most complete type coverage.
  target: monacoTs.ScriptTarget.ESNext,
  module: monacoTs.ModuleKind.ESNext,
  moduleResolution: monacoTs.ModuleResolutionKind.NodeJs,

  // Strict mode — matches tsconfig strict: true
  strict: true,
  strictNullChecks: true,
  strictFunctionTypes: true,
  strictPropertyInitialization: true,
  noImplicitAny: true,
  noImplicitThis: true,
  alwaysStrict: true,

  // Quality — kept off to avoid noise in an editor context
  noUnusedLocals: false,
  noUnusedParameters: false,
  exactOptionalPropertyTypes: false,

  // Emit — not relevant for in-editor language service, but some options affect
  // type checking behaviour
  allowSyntheticDefaultImports: true,
  esModuleInterop: true,
  resolveJsonModule: true,
  isolatedModules: true,

  // JSX — Vue uses volar for templates; plain .ts/.tsx files may use jsx
  jsx: monacoTs.JsxEmit.Preserve,

  // Lib — include DOM + ES2022 types so renderer code gets browser globals
  lib: ['ES2022', 'DOM', 'DOM.Iterable'],

  // Allow JS files to be syntax-checked too (type checking disabled below)
  allowJs: true,
  checkJs: false
}

// ── Diagnostic options ─────────────────────────────────────────────────────────

const DIAGNOSTIC_OPTIONS: monacoTs.DiagnosticsOptions = {
  // Semantic validation is DISABLED as a stability measure. With open files now
  // backed by real `file://`-URI models (see modelRegistry.ts) + NodeJs module
  // resolution + eager model sync, the TS worker's semantic pass tries to fully
  // resolve every import against the real filesystem on open and on every edit —
  // walking node_modules and parent dirs for every candidate extension. That
  // resolution storm pegs the worker and freezes the renderer (open + save lock
  // up). Syntax-only diagnostics keep highlighting and parse errors without the
  // whole-program resolution. Re-enable only once resolution is properly bounded
  // (out-of-process LSP, or a capped/Classic resolver) — see the editor plan.
  noSemanticValidation: true,
  // Show syntactic errors
  noSyntaxValidation: false,
  // Show suggestion diagnostics (e.g. unused import hints)
  noSuggestionDiagnostics: false,
  // Suppress specific diagnostic codes that are noisy in an editor context
  diagnosticCodesToIgnore: [
    // "File is a CommonJS module; it may be converted to an ES module."
    // Noisy for .js files from node_modules stubs
    80001
  ]
}

// ── Inlay hints ────────────────────────────────────────────────────────────────

const INLAY_HINTS_OPTIONS: InlayHintsOptions = {
  includeInlayParameterNameHints: 'literals',
  includeInlayParameterNameHintsWhenArgumentMatchesName: false,
  includeInlayFunctionParameterTypeHints: false,
  includeInlayVariableTypeHints: true,
  includeInlayPropertyDeclarationTypeHints: true,
  includeInlayFunctionLikeReturnTypeHints: true,
  includeInlayEnumMemberValueHints: true
}

// ── Public init ───────────────────────────────────────────────────────────────

/**
 * Apply TypeScript language service configuration to both `typescriptDefaults`
 * and `javascriptDefaults`. Must be called once during Monaco initialization,
 * after `loader.config({ monaco })` and before any editor is created.
 */
export function configureTypeScriptDefaults(): void {
  const ts = monacoTs.typescriptDefaults
  const js = monacoTs.javascriptDefaults

  ts.setCompilerOptions(COMPILER_OPTIONS)
  ts.setDiagnosticsOptions(DIAGNOSTIC_OPTIONS)
  ts.setInlayHintsOptions(INLAY_HINTS_OPTIONS)

  // Enable eager model sync so the worker gets model content immediately on
  // creation rather than waiting for the first keypress
  ts.setEagerModelSync(true)

  // Mirror to JS defaults (relaxed: syntax only, no strict type checks)
  js.setCompilerOptions({
    ...COMPILER_OPTIONS,
    strict: false,
    noImplicitAny: false,
    strictNullChecks: false,
    checkJs: false
  })
  js.setDiagnosticsOptions({
    noSemanticValidation: true, // only syntax for plain .js files
    noSuggestionDiagnostics: false,
    noSyntaxValidation: false
  })
  js.setInlayHintsOptions(INLAY_HINTS_OPTIONS)
  js.setEagerModelSync(true)
}
