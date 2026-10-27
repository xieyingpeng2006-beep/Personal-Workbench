import { defineConfig } from "vitest/config";

// Convenience entry point. The repaired cases also run in the normal suite.
export default defineConfig({
  test: { environment: "jsdom", include: ["tests/audit*.test.{ts,tsx}"], restoreMocks: true, maxWorkers: 1, pool: "threads" },
});
