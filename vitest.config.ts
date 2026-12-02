import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // tests/live hits real Indonesian RSS feeds and the real (paid) LLM provider, so it
    // must never run from `npm test`. It has its own config: `npm run test:live`.
    // Declaring `exclude` replaces Vitest's defaults, so node_modules is listed again.
    exclude: ["tests/live/**", "node_modules/**"],
    // node:sqlite and the pipeline both touch process-global state; run files serially.
    fileParallelism: false,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
});
