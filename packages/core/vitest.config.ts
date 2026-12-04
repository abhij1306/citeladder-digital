import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/money.ts", "src/time.ts", "src/action.ts"],
      reporter: ["text"],
      thresholds: { lines: 95 },
    },
  },
});
