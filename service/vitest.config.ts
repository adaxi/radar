import { defineConfig } from "vitest/config";

// Unit tests run anywhere; integration tests (*.int.test.ts) need Docker for MySQL.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["test/**/*.test.ts"],
          exclude: ["test/**/*.int.test.ts"],
        },
      },
      {
        test: {
          name: "int",
          include: ["test/**/*.int.test.ts"],
          globalSetup: ["test/build-web.ts"],
          testTimeout: 120_000,
          // On CI, Docker creating networks for parallel MySQL containers can make Chromium
          // abort a page load with ERR_NETWORK_CHANGED; one retry absorbs that.
          retry: process.env.CI ? 1 : 0,
          hookTimeout: 180_000,
        },
      },
    ],
  },
});
