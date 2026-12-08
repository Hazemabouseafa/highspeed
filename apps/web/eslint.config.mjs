import nextPlugin from '@next/eslint-plugin-next';
import baseConfig from '@smart-fleet/config/eslint/base.mjs';
import reactHooksPlugin from 'eslint-plugin-react-hooks';

export default [
  {
    ignores: ['next-env.d.ts', '**/.next/**', '**/dist/**', '**/node_modules/**', '**/coverage/**'],
  },
  ...baseConfig,
  nextPlugin.flatConfig.recommended,
  nextPlugin.flatConfig.coreWebVitals,
  reactHooksPlugin.configs.flat.recommended,
  {
    files: ['e2e/**/*.mjs'],
    languageOptions: {
      globals: {
        console: 'readonly',
        document: 'readonly',
        fetch: 'readonly',
        getComputedStyle: 'readonly',
        process: 'readonly',
        setTimeout: 'readonly',
      },
    },
    rules: {
      'no-console': 'off',
    },
  },
];
