import js from '@eslint/js'
import hooks from 'eslint-plugin-react-hooks'
import ts from 'typescript-eslint'

export default [
  { ignores: ['**/dist/**', '**/coverage/**', '**/.vite/**', 'api/_app.mjs'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  { ...hooks.configs.flat.recommended, files: ['apps/web/src/**/*.{ts,tsx}'] },
]
