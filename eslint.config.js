import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'test-results']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    rules: {
      'no-unused-vars': ['error', {
        varsIgnorePattern: '^[A-Z_]',
        argsIgnorePattern: '^_',
        // catch (err) { show generic message } is a deliberate pattern
        // across the dashboards; the binding itself is not a bug.
        caughtErrors: 'none',
      }],
      // Vite template default is warn; error blocks CI on a dev-only
      // fast-refresh nicety (AuthContext exports hook + provider).
      'react-refresh/only-export-components': 'warn',
    },
  },
  {
    // Backend and scripts are CommonJS Node, not browser ESM. Without
    // this block every require/process/module trips no-undef (3770 of
    // the 3808 lint problems measured 2026-12-25) and lint is useless.
    files: ['backend/**/*.js', 'scripts/**/*.js'],
    languageOptions: {
      globals: globals.node,
      parserOptions: { sourceType: 'commonjs' },
    },
    rules: {
      'react-hooks/rules-of-hooks': 'off',
      'react-hooks/exhaustive-deps': 'off',
      'react-refresh/only-export-components': 'off',
    },
  },
  {
    files: ['backend/tests/**/*.js'],
    languageOptions: {
      globals: { ...globals.node, ...globals.jest },
    },
  },
  {
    // Playwright specs run in Node and drive a browser page object.
    files: ['tests/**/*.js'],
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      'react-hooks/rules-of-hooks': 'off',
      'react-hooks/exhaustive-deps': 'off',
      'react-refresh/only-export-components': 'off',
    },
  },
])
