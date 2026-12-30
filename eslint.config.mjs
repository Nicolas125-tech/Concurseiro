import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactPlugin from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import boundaries from 'eslint-plugin-boundaries';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '.turbo/**',
      'scripts/validate-tokens.cjs',
      '.dependency-cruiser.cjs',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx,js,jsx,mjs}'],
    plugins: {
      react: reactPlugin,
      'react-hooks': reactHooks,
      boundaries,
    },
    languageOptions: {
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    settings: {
      react: {
        version: 'detect',
      },
      'boundaries/include': ['apps/**/*', 'packages/**/*'],
      'boundaries/elements': [
        { type: 'core', pattern: 'packages/core/src/**/*' },
        { type: 'shared-schemas', pattern: 'packages/shared-schemas/src/**/*' },
        { type: 'design-system', pattern: 'packages/design-system/src/**/*' },
        { type: 'web', pattern: 'apps/web/src/**/*' },
      ],
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react/no-danger': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "AssignmentExpression[left.type='MemberExpression'][left.property.name='innerHTML']",
          message: 'Atribuição direta a innerHTML é bloqueada por segurança.',
        },
        {
          selector:
            "AssignmentExpression[left.type='MemberExpression'][left.property.name='outerHTML']",
          message: 'Atribuição direta a outerHTML é bloqueada por segurança.',
        },
        {
          selector:
            "CallExpression[callee.type='MemberExpression'][callee.object.name='document'][callee.property.name='write']",
          message: 'document.write é bloqueado por segurança.',
        },
      ],
      'boundaries/dependencies': [
        'error',
        {
          default: 'allow',
          rules: [
            {
              from: { type: 'core' },
              disallow: { to: { type: ['design-system', 'shared-schemas', 'web'] } },
              message: 'packages/core não pode importar UI, schemas ou apps.',
            },
            {
              from: { type: 'design-system' },
              disallow: { to: { type: ['web'] } },
              message: 'packages/design-system não pode importar apps/web.',
            },
            {
              from: { type: 'shared-schemas' },
              disallow: { to: { type: ['design-system', 'web'] } },
              message: 'packages/shared-schemas não pode importar UI ou apps/web.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['scripts/**/*.{js,mjs}', 'apps/web/vite.config.ts', 'vitest.config.ts'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
      },
    },
  },
);
