// ESLint flat config (added 2026-12-08). Recommended JS + TypeScript rules plus React hooks.
// Legacy files carry debt; `npm run lint` reports it, `npm run lint:changed` is the CI gate for new work.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
    { ignores: ['dist/**', 'node_modules/**', '.vite/**', 'src/auth/permissions.ts'] },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ['src/**/*.{ts,tsx}'],
        plugins: { 'react-hooks': reactHooks },
        languageOptions: { globals: { ...globals.browser, ...globals.es2022 } },
        rules: {
            ...reactHooks.configs.recommended.rules,
            '@typescript-eslint/no-explicit-any': 'warn',
            '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
        },
    },
);
