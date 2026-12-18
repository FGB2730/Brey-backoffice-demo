import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    setupFiles: ["./src/__tests__/setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
    fileParallelism: false,
    sequence: { concurrent: false },
    // Redirect tests to a dedicated test database so truncateAll() in
    // beforeEach never touches the demo database. The test DB is heliumdb_test,
    // schema is kept in sync via:
    //   DATABASE_URL=<test_url> pnpm --filter @workspace/db run push
    env: {
      DATABASE_URL:
        "postgresql://postgres:password@helium/heliumdb_test?sslmode=disable",
    },
  },
  resolve: {
    conditions: ["workspace"],
  },
});
