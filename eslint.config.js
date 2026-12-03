import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    ignores: ['data/**', 'node_modules/**'],
  },
  js.configs.recommended,
  {
    files: ['server.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      globals: globals.node,
      sourceType: 'module',
    },
    rules: {
      'no-console': 'off',
      'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['public/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      globals: {
        ...globals.browser,
        OT: 'readonly',
        createOTVideoDiagnostics: 'readonly',
      },
      sourceType: 'module',
    },
    rules: {
      'no-alert': 'off',
      'no-console': 'off',
    },
  },
  {
    files: ['test/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      globals: globals.node,
      sourceType: 'module',
    },
  },
];
