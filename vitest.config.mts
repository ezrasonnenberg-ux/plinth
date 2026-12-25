import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Unit tests for the BIM model, geometry and code-check libraries.
 *
 * The suite runs in Node (no jsdom): the only DOM-dependent module, `textures.ts`,
 * is exercised through the recording canvas stub in `tests/helpers/canvas-stub.ts`.
 * The `@/` alias mirrors the `paths` entry in tsconfig.json.
 */
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    restoreMocks: true,
    clearMocks: true,
  },
});
