import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const rawDatabaseClient = {
  paths: [
    { name: 'pg', message: 'Only packages/db may open database connections. Use withTenant().' },
    { name: 'drizzle-orm/node-postgres', message: 'Only packages/db may create a client.' },
  ],
  patterns: [
    {
      group: ['pg/*', 'drizzle-orm/pg-proxy', 'drizzle-orm/postgres-js'],
      message: 'Only packages/db may open database connections.',
    },
  ],
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/',
      '**/dist/',
      '**/build/',
      '**/coverage/',
      '**/playwright-report/',
      '**/test-results/',
      '**/*.min.js',
      '.claude/',
      '.specify/',
      'specs/',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: globals.node },
    rules: {
      'no-restricted-imports': ['error', rawDatabaseClient],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
  { files: ['packages/db/**'], rules: { 'no-restricted-imports': 'off' } },
  {
    files: ['apps/web/**'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
);
