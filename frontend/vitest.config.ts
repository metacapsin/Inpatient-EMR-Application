import path from 'path';
import { defineConfig } from 'vitest/config';

// Unit tests only (pure modules). Component/browser testing is not set up in this repo.
// The `@` alias mirrors vite.config.ts so modules such as services/api.ts (which import
// `@/lib/toast`) resolve when a pure helper test pulls them in transitively.
export default defineConfig({
    resolve: {
        alias: {
            '@': path.resolve(__dirname, './src'),
        },
    },
    test: {
        include: ['src/**/*.test.ts'],
        environment: 'node',
    },
});
