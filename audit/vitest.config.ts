import { defineConfig } from "vitest/config";

// Explicit audit-only red tests: excluded from the normal regression suite.
export default defineConfig({
  test: { environment: "jsdom", include: ["audit/*.repro.test.{ts,tsx}"], restoreMocks: true, maxWorkers: 1 },
});
