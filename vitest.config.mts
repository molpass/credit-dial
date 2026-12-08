import { defineConfig } from 'vitest/config';

// Reset-date tests cover the local clock, so the time zone is fixed for every test worker.
process.env.TZ = 'Asia/Seoul';

export default defineConfig({
  test: { include: ['tests/**/*.test.ts'] },
});
