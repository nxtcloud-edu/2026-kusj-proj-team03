import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores([
    'dist',
    'backend/.aws-sam',
    'backend/node_modules',
    'backend/build',
  ]),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    files: ['backend/**/*.{ts,tsx}'],
    ignores: ['backend/shared/**'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ['backend/**/*.{ts,tsx}'],
    ignores: ['backend/src/log/logger.ts'],
    rules: {
      'no-console': 'error',
    },
  },
])
