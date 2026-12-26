import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './', // 하위 경로에 올려도 동작하게
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: { include: ['tests/**/*.test.ts'] },
});
