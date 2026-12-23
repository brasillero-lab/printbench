import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['.next', 'out', 'out-*', 'next-env.d.ts', 'messages/**/*.d.json.ts', 'references', 'src/components/ui/carousel.tsx']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.next,
    ],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      'react-refresh/only-export-components': 'off',
      // The kernel constructor does not check embedding; rawManifold records the proof.
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Manifold'], NewExpression[callee.property.name='Manifold']",
          message: 'Construa Manifold a partir de triângulos só por rawManifold (src/shared/geometry/raw.ts).',
        },
      ],
      // drei's Line disposes its material on every new points array, recompiling the shader (~100 ms a step under SwiftShader).
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: '@react-three/drei', importNames: ['Line'], message: 'Use OverlayLine (src/shared/ui/OverlayLine.tsx), que mantém o array de pontos.' }],
        },
      ],
    },
  },
  {
    files: ['src/shared/ui/OverlayLine.tsx'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    files: ['src/shared/geometry/raw.ts'],
    rules: { 'no-restricted-syntax': 'off' },
  },
])
