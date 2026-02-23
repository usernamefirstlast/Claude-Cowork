import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov"],
      include: ["src/**/*.ts", "src/**/*.tsx"],
      exclude: [
        "src/**/*.test.ts",
        "src/**/*.test.tsx",
        "src/ui/main.tsx",
        "src/ui/vite-env.d.ts",
        "src/electron/preload.cts",
      ],
    },
    environmentMatchGlobs: [
      // React/UI tests require jsdom
      ["src/ui/**/*.test.tsx", "jsdom"],
      ["src/ui/**/*.test.ts", "jsdom"],
    ],
    setupFiles: ["src/test-setup.ts"],
  },
});
