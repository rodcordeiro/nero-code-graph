import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // The first TypeScript program of a file takes seconds on a loaded machine: 5 s gave false failures.
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
