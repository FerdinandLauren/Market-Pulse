import { defineConfig } from "vitest/config";
import path from "node:path";

/**
 * Live integration tests. These hit real feeds and the real AI provider.
 * Run explicitly: npm run test:live
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/live/**/*.live.test.ts"],
    testTimeout: 300_000,
    hookTimeout: 300_000,
    fileParallelism: false,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
});
