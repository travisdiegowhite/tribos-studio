import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{js,jsx,ts,tsx}', 'api/**/*.{test,spec}.{js,ts}', 'scripts/seo/**/*.test.js'],
    exclude: ['node_modules', 'OLD'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules',
        'OLD',
        'src/test',
        '**/*.d.ts',
        '**/*.config.*',
      ],
    },
    // Mock environment variables for tests
    env: {
      VITE_SUPABASE_URL: 'https://test.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'test-anon-key',
      VITE_MAPBOX_TOKEN: 'test-mapbox-token',
      // Server-side singleton (api/utils/supabaseAdmin.js) reads these without
      // the VITE_ prefix; needed when api/* tests load util modules that
      // instantiate the admin client at module load (e.g. activityDedup.js).
      SUPABASE_URL: 'https://test.supabase.co',
      SUPABASE_SERVICE_KEY: 'test-service-key',
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
