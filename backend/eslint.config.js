// ESLint flat config (added 2026-12-08): recommended rules for the Node ESM backend and its tests.
import js from '@eslint/js';
import globals from 'globals';

export default [
    { ignores: ['node_modules/**', '.pgdata/**', 'dist/**'] },
    js.configs.recommended,
    {
        files: ['src/**/*.js', 'scripts/**/*.js', 'tests/**/*.js'],
        languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node, ...globals.es2022 } },
        rules: {
            'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
            'no-empty': ['error', { allowEmptyCatch: true }],
        },
    },
];
