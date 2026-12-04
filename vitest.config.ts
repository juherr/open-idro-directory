import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "packages/**/*.test.ts"],
    exclude: [
      "**/node_modules/**",
      "tests/integration/**/*.live.test.ts",
      "packages/api-client/**",
    ],
  },
});
