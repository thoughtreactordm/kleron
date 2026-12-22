import { fileURLToPath } from 'node:url'
import { includeIgnoreFile } from '@eslint/compat'
import { defineConfig } from 'eslint/config'
import tseslint from '@electron-toolkit/eslint-config-ts'
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'
import eslintPluginVue from 'eslint-plugin-vue'
import vueParser from 'vue-eslint-parser'
import pluginVueA11y from 'eslint-plugin-vuejs-accessibility'
import kleronA11y from './scripts/eslint/kleron-a11y.mjs'

export default defineConfig(
  // Whatever git ignores, lint ignores: local-only files (docs/plans/*,
  // build output, scratch) must never fail a clean checkout's lint.
  includeIgnoreFile(fileURLToPath(new URL('.gitignore', import.meta.url))),
  {
    ignores: [
      '**/node_modules',
      '**/dist',
      '**/out',
      // Gitignored local Claude Code config and scratch files (worktrees included).
      '**/.claude',
      // Throwaway spike/verification scripts — experimental, not shipped or built.
      '**/spike/**',
      'scripts/spike-*'
    ]
  },
  tseslint.configs.recommended,
  eslintPluginVue.configs['flat/recommended'],
  pluginVueA11y.configs['flat/recommended'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parser: vueParser,
      parserOptions: {
        ecmaFeatures: {
          jsx: true
        },
        extraFileExtensions: ['.vue'],
        parser: tseslint.parser
      }
    }
  },
  {
    files: ['**/*.{ts,mts,tsx,vue}'],
    rules: {
      'no-undef': 'off',
      'vue/require-default-prop': 'off',
      'vue/multi-word-component-names': 'off',
      'vue/block-lang': [
        'error',
        {
          script: {
            lang: 'ts'
          }
        }
      ],
      'vue/block-order': [
        'error',
        {
          order: ['template', 'script', 'style']
        }
      ]
    }
  },
  {
    // Accessibility (WS49-6, spec-codebase-hardening D8). Everything from the
    // plugin's recommended set is an error. Three rules are tuned, not dropped:
    files: ['**/*.vue'],
    plugins: { 'kleron-a11y': kleronA11y },
    rules: {
      // `role` on a component is a prop (UChatMessage role="assistant"), not ARIA.
      'vuejs-accessibility/aria-role': ['error', { ignoreNonDOM: true }],
      // Same for `autofocus`: on UInput/UTextarea it is Nuxt UI's prop. Moving focus
      // into the input of a popover, dialog or inline rename the user just opened
      // is the expected focus management, so it is only checked on raw elements.
      'vuejs-accessibility/no-autofocus': ['error', { ignoreNonDOM: true }],
      // Upstream treats drop zones, context-menu hosts and keydown delegation as
      // controls; the local variant reports only click/dblclick on a role-less
      // element (see scripts/eslint/kleron-a11y.mjs).
      'vuejs-accessibility/no-static-element-interactions': 'off',
      'kleron-a11y/no-static-element-interactions': 'error',
      // Icon-only UButtons must be IconButtons (or carry their own name).
      'kleron-a11y/icon-button-name': 'error'
    }
  },
  {
    // Production main-process code must spawn through src/main/platform/process,
    // which applies windowsHide: true by default on Windows. Tests and the live
    // harness may import child_process directly.
    files: ['src/main/**/*.ts'],
    ignores: [
      'src/main/platform/process.ts',
      'src/main/**/__tests__/**',
      'src/main/**/__live__/**',
      'src/main/**/*.test.ts',
      'src/main/**/*.spec.ts'
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'child_process',
              message:
                'Import spawn/execFile/execFileSync from src/main/platform/process so windowsHide: true is applied by default on Windows.'
            },
            {
              name: 'node:child_process',
              message:
                'Import spawn/execFile/execFileSync from src/main/platform/process so windowsHide: true is applied by default on Windows.'
            }
          ]
        }
      ]
    }
  },
  {
    // Edge rails hold only what a preset seeds there plus what the user places
    // there deliberately (a rail's own `+` picker, or a drag). Programmatic
    // panel opens must go through the layout store instead, so they always
    // land in the main grid — see the rule on resolvePosition in
    // stores/layout.ts. These three files are the sanctioned direct callers.
    files: ['src/renderer/**/*.{ts,vue}'],
    ignores: [
      'src/renderer/src/stores/layout.ts',
      'src/renderer/src/components/layout/PanelHost.vue',
      'src/renderer/src/composables/usePanelCatalog.ts'
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'CallExpression[callee.type="MemberExpression"][callee.property.name="addPanel"]',
          message:
            'Place panels through the layout store (ensurePanel / togglePanel / revealPanel / addInstancePanel / openWidgetPanel / openTimerPanel / openConversationPanel). Programmatic opens must land in the main grid, never in an edge rail. See the rule on resolvePosition in stores/layout.ts.'
        }
      ]
    }
  },
  {
    // Layout's module-level globals are written only by the layout store and
    // its pure helpers. Everything else reads them through the store's getters
    // (`storeToRefs(useLayoutStore())`) and drags through `setPanelDragging`.
    // Store tests may still import them to seed those helpers (WS47-6).
    files: ['src/renderer/**/*.{ts,vue}'],
    ignores: ['src/renderer/src/stores/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@renderer/stores/layout',
              importNames: [
                'isPanelDragging',
                'autoHideEdges',
                'workspaceMode',
                'layoutFlipInProgress'
              ],
              message:
                'Read it from the layout store (storeToRefs(useLayoutStore())); set drags with setPanelDragging.'
            }
          ]
        }
      ]
    }
  },
  eslintConfigPrettier,
  {
    // Unformatted code is an error, not a warning: as a warning it landed in
    // feature commits and came back as churn on the next format-on-save.
    rules: { 'prettier/prettier': 'error' }
  },
  {
    // Sample external widgets: plain browser JS run in a widget iframe, where
    // the injected SDK provides the `kleron` global. No types to annotate.
    files: ['docs/widgets/examples/**/*.js'],
    languageOptions: {
      globals: {
        kleron: 'readonly',
        document: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        ResizeObserver: 'readonly'
      }
    },
    rules: { '@typescript-eslint/explicit-function-return-type': 'off' }
  },
  {
    // Sample external widget companion backends: plain CommonJS Node scripts.
    files: ['docs/widgets/examples/**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: {
        require: 'readonly',
        module: 'readonly',
        exports: 'readonly',
        process: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        Buffer: 'readonly'
      }
    },
    rules: {
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/no-require-imports': 'off'
    }
  }
)
